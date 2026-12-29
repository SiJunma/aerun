package pocketbase

import (
	"strings"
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

const (
	realtimeIdleTimeout       = 30 * time.Minute
	realtimeKeepaliveInterval = 25 * time.Second
)

// PocketBase owns the SSE writer. Send a transport-only frame through this
// connection's channel, using the event name already watched by the SDK.
// No collection write, record action, audience or broker fan-out.
func registerRealtimeKeepalive(app core.App, interval time.Duration) {
	app.OnRealtimeConnectRequest().BindFunc(func(e *core.RealtimeConnectRequestEvent) error {
		e.IdleTimeout = realtimeIdleTimeout
		done := make(chan struct{})
		defer close(done)
		go func(client subscriptions.Client) {
			ticker := time.NewTicker(interval)
			defer ticker.Stop()
			for {
				select {
				case <-done:
					return
				case <-ticker.C:
					client.Send(subscriptions.Message{
						Name: realtimeSignalsCollection + "/*",
						Data: []byte(`{"record":{"topic":"presence.heartbeat-keepalive"}}`),
					})
				}
			}
		}(e.Client)
		return e.Next()
	})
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
