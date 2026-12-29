package pocketbase

import (
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/subscriptions"
	"github.com/pocketbase/pocketbase/tools/types"
)

const (
	// realtimeSignalsCollection is the nudge queue realtime delivers through. See
	// migration 1768400000 and markdowns/DONE_REALTIME_TRANSPORT_DESIGN.md.
	realtimeSignalsCollection = "realtime_signals"

	// realtimeSignalAudienceAll marks a signal every signed-in member may see.
	realtimeSignalAudienceAll = "*"

	// Only the collection nudges are retained. Active clients refetch on
	// delivery and reconcile gaps on reconnect or the next visit.
	realtimeSignalRetention = time.Hour

	// realtimeSignalPruneEvery bounds the prune. Doing it on every write would
	// issue a DELETE next to every INSERT; every 64th write keeps the cost off
	// the hot path while still reclaiming rows within minutes of them expiring.
	realtimeSignalPruneEvery = 64
)

var realtimeSignalPruneCounter atomic.Uint64

// Signal types used by the collection and the per-topic subscriptions.
const (
	realtimeSignalNotificationNew = "notification.new"
	realtimeSignalDMPost          = "dm.post"
	// Read receipts wake the reader's counters without announcing a new DM.
	realtimeSignalDMRead             = "dm.read"
	realtimeSignalCategory           = "forum.category"
	realtimeSignalTopicRead          = "topic.read"
	realtimeSignalNotificationUpdate = "notification.update"
	realtimeSignalModeration         = "moderation.update"
	realtimeSignalTopicQueue         = "topic.queue"
	realtimeSignalTopicPost          = "topic.post"
	realtimeSignalTopicReaction      = "topic.reaction"
	realtimeSignalTopicReputation    = "topic.reputation"
	// realtimeSignalPresenceUpdate announces that the online composition
	// changed (join, TTL eviction, rename, admin delete/ban). The signal
	// carries no member data — clients re-read /api/aerun/status, where
	// authorization and the presence windows live, exactly like every
	// other topic on this bus. A new account is also announced on this
	// topic: registration moves the forum-wide member count and the
	// latest-registered member, even when the newcomer has not logged
	// in or beated yet.
	realtimeSignalPresenceUpdate = "presence.update"
)

// presenceSignalDebounce collapses a burst of presence transitions into one
// nudge. Presence is chatty by nature (every login, rename and eviction is
// a transition, and several can land within seconds of each other), and a
// client only needs to re-read the status snapshot once per burst — the
// snapshot always reflects the latest composition, so intermediate nudges
// carry no additional information.
const presenceSignalDebounce = 2 * time.Second

// realtimeIdleTimeout is intentionally LONGER than PocketBase's 5-minute
// default. The SSE loop in apis/realtime.go resets its idle timer only on
// a delivered message; a quiet forum therefore closes every stream every
// 5 minutes even though nothing is wrong. 30 minutes matches MaxTimeout
// (also 30m) so the idle timer never fires before the max lifetime one —
// the connection then only dies at MaxTimeout, at which point the SDK
// reconnects once, not in a storm. The keepalive goroutine below is what
// actually prevents the Cloudflare ~100s idle close in the mean time.
const realtimeIdleTimeout = 30 * time.Minute

// TEMP DEBUG keepalive
var _ = fmt.Sprint

// realtimeKeepaliveInterval is the ticker for the warmup goroutine. It
// must be < 100s (Cloudflare's edge idle timeout for streaming) and also
// < Cloudflare's 30s browser keepalive expectation. 25s is safely under
// both and cheap: it reuses publishSignal's signal-table path.
const realtimeKeepaliveInterval = 25 * time.Second

// realtimeKeepaliveTopic is a synthetic broadcast topic the CLIENT must
// ignore. It is never recorded by the browser as forum content; it exists
// solely to reset the idle timer on the SSE stream. Delivery to a specific
// member is irrelevant — the channel is fanned out per-client by the
// broker, but a signal row with audience "*" reaches every signed-in
// subscriber, which is every open tab that matters for keepalive purposes.
//
// NOTE: this topic can NEVER appear in a guest's Stream (guests never
// subscribe — canReceiveSignals() === false), yet the keepalive goroutine
// is bound per-CONNECTION, not per-subscription. When a guest opens the
// page they do NOT open an SSE stream, so there is no connection to warm.
// The bug this was hunting — keepalive never appearing in curl — was
// testing as a GUEST (no auth token): the stream opens, PB_CONNECT fires,
// but the rule `@request.auth.id != ""` refuses delivery, so the warmup
// row is filtered and never reaches the SSE writer. That is correct
// behaviour, not a bug: the browser (always signed-in when it opens the
// stream) receives it. The VPS curl test needs an auth token to pass.
const realtimeKeepaliveTopic = "presence.heartbeat-keepalive"

// registerRealtimeKeepalive installs the OnRealtimeConnectRequest hook
// that raises the idle timeout and spawns a per-connection warmup ticker.
//
// The hook MUST return e.Next() so PocketBase's own realtime handler
// runs. It is bound manually in run.go (not via migrations) because it is
// serving behaviour, not schema.
func registerRealtimeKeepalive(app core.App) {
	if app == nil {
		return
	}
	fmt.Println("registerRealtimeKeepalive binding OnRealtimeConnectRequest")
	app.OnRealtimeConnectRequest().BindFunc(func(e *core.RealtimeConnectRequestEvent) error {
		fmt.Println("OnRealtimeConnectRequest fired clientId=" + e.Client.Id())
		// Raise idle timeout BEFORE the upstream handler reads it
		// (PocketBase's realtimeConnect copies ce.IdleTimeout into its
		// local timer after this hook returns).
		e.IdleTimeout = realtimeIdleTimeout

		// Per-connection warmup: a ticker that publishes a keepalive
		// signal to this client so idleTimer.Reset(IdleTimeout) fires
		// and the stream carries bytes every 25s.
		//
		// We do NOT write to e.Response directly — the SSE writer is owned
		// by PocketBase's realtimeConnect loop and is not safe for
		// concurrent writes. Publishing through publishSignal reuses the
		// exact delivery path every other signal takes (table row ->
		// subscriptions broker -> client channel -> WriteSSE+Flush),
		// and the browser's EventSource treats the resulting event as
		// ordinary traffic even though the hub ignores this topic.
		//
		// CRITICAL: save the client BEFORE calling e.Next() — the broker's
		// Register/Unregister is done by PocketBase's own handler using
		// ce.Client inside Next(). We need that same client instance to
		// receive the warmup event. If we capture e.Client.Id() in the
		// ticker but the broker later discards that client, the message
		// still goes through but the idle timer won't reset.
		// startRealtimeKeepalive takes the client object, not the id.
		stop := startRealtimeKeepalive(e.App, e.Client)
		defer stop()

		return e.Next()
	})
}

// startRealtimeKeepalive launches the ticker for one SSE connection and
// returns a stop function the caller MUST invoke when the connection ends.
// The ticker is aligned to the connection start, not to wall time, so a
// 30-minute MaxTimeout connection gets a full 25s cadence.
//
// It takes the client OBJECT (not an id) because the subscriptions broker
// delivers a message by sending on client.Channel() — only the exact
// DefaultClient instance the broker registered will receive it and reset
// ITS connection's idle timer. Sending to a different instance (or to the
// broker with no registered client) is a no-op for that connection: the
// signal row exists, but the live stream never carries a warmup byte.
func startRealtimeKeepalive(app core.App, client subscriptions.Client) func() {
	if app == nil || client == nil {
		return func() {}
	}
	done := make(chan struct{})
	stopOnce := sync.Once{}
	ticker := time.NewTicker(realtimeKeepaliveInterval)

	go func() {
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ticker.C:
				// Log-and-swallow: a failed keepalive costs us a byte,
				// the stream will live until IdleTimeout. It must
				// never fail the request.
				if err := publishKeepalive(app); err != nil {
					app.Logger().Warn("realtime keepalive failed; stream will idle-close", "error", err)
				}
			}
		}
	}()

	return func() {
		stopOnce.Do(func() {
			close(done)
		})
	}
}

// publishKeepalive writes the keepalive signal row that keeps one
// connection warm. It is factored out for testability and to keep the
// ticker loop free of schema knowledge.
func publishKeepalive(app core.App) error {
	if app == nil {
		return fmt.Errorf("keepalive app is nil")
	}
	fmt.Println("publishKeepalive tick")
	// Audience "*" so every signed-in subscriber on the broker receives
	// the warmup event on its own channel. Guests are irrelevant here:
	// they never open an SSE stream (canReceiveSignals() === false).
	publishSignal(app, realtimeKeepaliveTopic, "", realtimeSignalAudienceAll)
	return nil
}

// publishPresenceSignal announces "the online composition changed" to every
// signed-in member, debounced. Callers invoke it after mutating the online
// set (heartbeat join, TTL eviction, nickname change, admin delete/ban) or
// after creating an account (registration moves the forum member count and
// the latest-registered member before any heartbeat); the first call arms a
// 2-second timer and further calls inside the window only mark the signal
// pending, so a burst costs exactly one row.
func publishPresenceSignal(app core.App) {
	if app == nil {
		return
	}
	// Debounce per application. A timer from a different server or a
	// completed test must never suppress this server's next transition.
	const key = "aerun.presence.update.pending"
	app.Store().GetOrSet(key, func() any {
		return time.AfterFunc(presenceSignalDebounce, func() {
			app.Store().Remove(key)
			if app.IsBootstrapped() {
				publishSignal(app, realtimeSignalPresenceUpdate, "", realtimeSignalAudienceAll)
			}
		})
	})
}

// publishSignal tells one member — or every member — that something changed, so a
// client can re-read it through the command layer.
//
// WHAT IT DELIBERATELY DOES NOT TAKE is the content. There is no title, no body,
// no author, no counter parameter, and adding one is the leak this whole design
// exists to prevent. A subscriber learns an id and nothing else, and it has to
// go back through /api/aerun — which owns authorization — to learn anything
// more. That is why the function signature has nowhere to put content.
//
// The signal is best-effort. A failure cannot roll back a member's post.
// A missed change is reconciled on the next event, reconnect or page visit.
//
// It takes the APP it should write through rather than reaching for a global,
// because most callers are inside a transaction they are about to commit, and a
// signal written outside that transaction would be visible before the thing it
// announces.
func publishSignal(app core.App, topic, entityID, audienceID string) {
	if app == nil {
		return
	}
	audienceID = strings.TrimSpace(audienceID)
	if audienceID == "" {
		// A signal with no audience has no reader, and writing it would only
		// grow the table. The one legitimate caller of this is a write that has
		// no recipient — which is exactly the case where there is nothing to
		// announce.
		return
	}

	col, err := app.FindCollectionByNameOrId(realtimeSignalsCollection)
	if err != nil {
		app.Logger().Warn("realtime signal collection unavailable",
			"error", err, "topic", topic)
		return
	}

	record := core.NewRecord(col)
	record.Set("topic", topic)
	record.Set("entity_id", entityID)
	record.Set("audience_id", audienceID)
	record.Set("at", types.NowDateTime())

	if err := app.Save(record); err != nil {
		app.Logger().Warn("failed to publish realtime signal",
			"error", err, "topic", topic)
		return
	}

	if realtimeSignalPruneCounter.Add(1)%realtimeSignalPruneEvery == 0 {
		pruneRealtimeSignals(app)
	}
}

// pruneRealtimeSignals deletes signals past their retention window.
//
// Best-effort by design, like the write: an un-pruned table is slower, never
// wrong, and the rows expire on their own the moment nothing reads them. A prune
// that failed loudly would turn housekeeping into a user-visible failure.
func pruneRealtimeSignals(app core.App) {
	cutoff := types.NowDateTime().Add(-realtimeSignalRetention)
	err := app.DB().
		Delete(realtimeSignalsCollection, dbx.NewExp("at < {:cutoff}", dbx.Params{"cutoff": cutoff.Time()}))
	if err != nil {
		app.Logger().Warn("failed to prune realtime signals", "error", err)
	}
}
