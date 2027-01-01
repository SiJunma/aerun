// Presence keeps two deliberately different models side by side:
//
//   - Members are an in-process map. An authenticated heartbeat already carries
//     the account id, and a restart may legitimately forget a "who is online
//     right now" view that every open tab rebuilds within one heartbeat.
//   - Guests (unauthenticated visitors) live in the `guest_presence`
//     collection. They have no auth record to anchor a session to, so the row
//     *is* the identity: it survives a restart, it can be pruned on a schedule,
//     and it is bounded by a schema instead of by a map that only shrinks when
//     somebody happens to read it.
//
// The guest model restores the legacy contract that Sprint 6 dropped together
// with the RTDB (`database.rules.json`: public read on
// `guest_presence/{guest_id} = { guest_id, last_seen }`), and it keeps the two
// properties that contract was chosen for:
//
//   - No PII. A row holds a client-generated opaque visitor id and two
//     timestamps. No IP, no user-agent, no visited path: the anonymous
//     browsing trail of guests is not something this forum starts collecting.
//   - One validated writer. The legacy node was written straight from the
//     browser (`.write: true`). Here the collection is server-only and the
//     presence routes are its only ingress, so every write is shape-checked and
//     rate limited instead of trusted.
//
// Guests beat once a minute. A closed tab ages out from its last click.
// The explicit leave endpoint is reserved for identity transitions.
package pocketbase

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

type userPresence struct {
	UserID    string    `json:"id"`
	Nickname  string    `json:"nickname"`
	AvatarURL string    `json:"avatar_url"`
	Role      string    `json:"role"`
	LastSeen  time.Time `json:"last_seen"`
	// LastActiveAt is the moment of the member's last active click/keypress,
	// as reported by the client in last_active_at. It — not LastSeen (the
	// last heartbeat transport tick) — decides when the member drops out of
	// "online now": presenceTTL after the last click, exactly like a closed
	// tab (AUDIT_PRESENCE_AND_ACTIVITY_TRACKING.md §1 п.1). It is also the
	// value written to users.last_seen when the member is evicted, so the
	// profile shows when they last DID something, not when the server
	// noticed they had gone quiet (§1 п.3).
	LastActiveAt time.Time `json:"last_active_at"`
	// LastFocusedAt is the moment of the last heartbeat that reported a
	// visible (focused) tab. It drives the "push when not in focus" setting
	// only — the members-list "online" definition still reads the click
	// clock above. An unfocused beat never moves it, and a beat from an old
	// client that sends no focused flag counts as focused. Zero means the
	// member never reported a focused tab. Not serialized: the presence
	// snapshot never shows focus state.
	LastFocusedAt   time.Time      `json:"-"`
	ActiveCharacter map[string]any `json:"active_character,omitempty"`
}

var (
	presenceMu    sync.RWMutex
	onlineMembers = make(map[string]userPresence)
	// presenceTTL is how long a member stays in the "online now" map after
	// their last click. 15 minutes is the online window the spec, the
	// stats panel and the guest model all use, so a member who merely goes
	// idle, switches tabs or closes the tab without a leave beacon remains
	// present for a full 15 minutes of inactivity — not one heartbeat — before
	// being cleared from "active now".
	presenceTTL = 15 * time.Minute
)

// memberLastSeenWriteInterval throttles how often a heartbeat is allowed to
// persist users.last_seen.
//
// The browser beats every 30 seconds, so an unthrottled write would be 120 row
// updates per member per hour — each one also moving the `updated` autodate and
// firing a PocketBase realtime event to that member's own open ProfilePage / DM
// subscription. Presence is best-effort telemetry; it does not deserve to be the
// noisiest writer in the system.
//
// The throttle still gives a hard accuracy guarantee, which is what the members
// table actually needs:
//
//   - The FIRST beat after any idle period always writes, because the stored
//     value is older than the interval. So a session's arrival is always
//     recorded exactly, and "last seen" can never predate the visit that
//     produced it.
//   - After that, writes land every interval for as long as the member stays.
//     When the member finally drops off, the stored value is at most one
//     interval behind their true departure.
//
// Five minutes is well inside the resolution a "last seen" column is read at,
// and it cuts the write rate by 10x.
const memberLastSeenWriteInterval = 5 * time.Minute

// verifyPresenceSchema asserts at boot that the durable last-seen column
// actually exists.
//
// It exists because of how this failure presents. touchMemberLastSeen is
// deliberately best-effort, so a write against a schema without the column
// fails, is logged at WARN and dropped -- and the heartbeat still answers 200.
// Every symptom is then downstream of that: the members table shows the
// registration date for everyone, the column never moves, and nothing in the UI
// or the API says a word about it. That is exactly the state this feature was
// built to eliminate, reintroduced by an old binary pointed at a database that
// had not been migrated yet.
//
// apis.Serve applies every migration before OnServe runs, so reaching this
// hook with the column missing is not a race and not a first-boot condition --
// it means the binary and the data directory disagree, and continuing would
// serve a forum whose activity column is quietly wrong. Refusing to start is
// the honest outcome: the fix is to run the migrations, which any restart of a
// current binary does automatically.
func verifyPresenceSchema(app core.App) error {
	users, err := app.FindCachedCollectionByNameOrId(usersCollectionName)
	if err != nil {
		return fmt.Errorf("users collection unavailable: %w", err)
	}
	if users.Fields.GetByName(userLastSeenField) == nil {
		return fmt.Errorf(
			"users.%s is missing: this binary and the data directory are out of sync "+
				"(migrations run automatically on start -- if you are seeing this, the "+
				"process is running a build from before migration 1767300000, and every "+
				"member's last-seen timestamp will silently stay empty)",
			userLastSeenField)
	}
	return nil
}

// userLastSeenField mirrors the column added by migration 1767300000. The
// durable "last visit" clock, as opposed to the onlineMembers map, which is the
// "online right now" clock and is deliberately disposable.
const userLastSeenField = "last_seen"

// touchMemberLastSeen advances the durable last-seen timestamp for a beating
// member, subject to memberLastSeenWriteInterval.
//
// It is deliberately best-effort and never propagates an error: presence is
// telemetry, and a failed write must not turn a 200 heartbeat into a 500 and
// make the client retry harder. The cost of losing one is that the column lags
// by up to one interval, which is the same bound the throttle already accepts.
//
// authRecord is the record PocketBase resolved for this request, so the
// staleness test costs nothing: it is current as of this beat. Only when the
// write is actually due is a fresh copy loaded, which keeps the common path —
// four out of five beats — free of any extra query.
func touchMemberLastSeen(app core.App, authRecord *core.Record, now time.Time) {
	stored := authRecord.GetDateTime(userLastSeenField)
	if !stored.IsZero() {
		storedTime := stored.Time()
		// The durable column records the last CLICK. A value that does not
		// advance it must never be written: it is either transport-only or a
		// stale beat, and writing it would rewind "last seen".
		if !now.After(storedTime) {
			return
		}
		if now.Sub(storedTime) < memberLastSeenWriteInterval {
			return
		}
	}
	writeMemberLastSeen(app, authRecord, now)
}

// writeMemberLastSeen persists users.last_seen with no throttle at all.
//
// The throttle exists to damp a signal that arrives 120 times per member per
// hour. An explicit departure arrives ONCE per session, and it is the one write
// whose exact moment the column is read against: the members table shows "last
// seen" for somebody who just signed out, and a value throttled up to five
// minutes stale is the difference between "left a moment ago" and "left five
// minutes ago" on the row everybody looks at after a member goes.
func writeMemberLastSeen(app core.App, authRecord *core.Record, now time.Time) {
	writeMemberLastSeenAt(app, authRecord.Id, now)
}

// writeMemberLastSeenAt persists users.last_seen for userID at the given
// moment. It exists for callers that hold no auth record — evicting an
// expired member from the in-process map, where only the id survives. Like
// writeMemberLastSeen it never rewinds the column: the value is the moment
// of the last click, and a later write must not move it backwards.
func writeMemberLastSeenAt(app core.App, userID string, at time.Time) {
	record, err := app.FindRecordById(usersCollectionName, userID)
	if err != nil {
		app.Logger().Warn("member last seen could not be read", "user", userID, "error", err)
		return
	}
	if stored := record.GetDateTime(userLastSeenField); !stored.IsZero() && !at.After(stored.Time()) {
		return
	}
	record.Set(userLastSeenField, at)
	if err := app.Save(record); err != nil {
		app.Logger().Warn("member last seen could not be persisted", "user", userID, "error", err)
	}
}

// isMemberRecentlyActive reports whether the member was active on the forum
// within presenceTTL, based on the durable users.last_seen clock.
//
// This is the backstop for isMemberOnline: the live onlineMembers map drops a
// member after 15 quiet minutes, which happens when a tab sits in the
// background and the browser throttles its heartbeat. The durable column is
// written on every heartbeat (first beat after any idle period always writes,
// then at most every memberLastSeenWriteInterval), so it lags the real moment
// by at most one interval — well inside the 15-minute window.
func isMemberRecentlyActive(app core.App, userID string, now time.Time) bool {
	user, err := app.FindRecordById(usersCollectionName, userID)
	if err != nil || user == nil {
		return false
	}
	stored := user.GetDateTime(userLastSeenField)
	if stored.IsZero() {
		return false
	}
	return !stored.Time().Before(now.Add(-presenceTTL))
}

// focusWindow is how long after the last focused heartbeat a member still
// counts as "focused" for the "push when not in focus" setting. Beats land
// every 60s, so 3 minutes tolerates two missed beats (a slow response, a
// dropped tick) while a visible tab keeps refreshing it; a tab that goes
// into the background goes stale ~2-3 minutes after the switch. It is
// deliberately far shorter than presenceTTL: focus is a transport signal
// that arrives every minute, not a 15-minute activity window.
const focusWindow = 3 * time.Minute

// isMemberRecentlyFocused reports whether the member's tab was in focus
// recently — i.e. a heartbeat reporting a visible tab landed within
// focusWindow. It reads the focus clock only: a member whose forum sits in
// a background tab keeps beating (LastSeen stays fresh) while this goes
// stale, which is exactly the split the unfocused-push setting needs. A
// member with no map entry, or who never reported a focused tab, is not
// recently focused.
func isMemberRecentlyFocused(userID string, now time.Time) bool {
	presenceMu.RLock()
	defer presenceMu.RUnlock()
	m, ok := onlineMembers[userID]
	if !ok {
		return false
	}
	return !m.LastFocusedAt.Before(now.Add(-focusWindow))
}

// ---------------------------------------------------------------------------
// Guests: the guest_presence collection
// ---------------------------------------------------------------------------

// guestPresenceCollectionTable is the collection that stores anonymous visitor
// presence (created by 1766800000_guest_presence.go).
const guestPresenceCollectionTable = "guest_presence"

const (
	// guestPresenceWindow is how long a guest keeps counting as online after
	// their last click. 15 minutes is the window the stats panel and the
	// legacy RTDB subscription used, so a closed tab that never got its leave
	// beacon out still ages out of the counter instead of sticking forever.
	guestPresenceWindow = 15 * time.Minute

	// guestPresenceRetention is how long a row survives before the prune job
	// deletes it. Longer than the online window, so a row is already invisible
	// to the counter well before it is collected: the retention only has to
	// outlive a missed prune cycle.
	guestPresenceRetention = time.Hour

	// guestPresenceListLimit bounds the size of a GET /presence/guests answer.
	// One hour of visitors is a few dozen rows in practice; the limit is a
	// backstop against a pathological burst, not a pagination contract.
	guestPresenceListLimit = 500

	// guestHeartbeatsPerMinute is the per-IP write budget for the anonymous
	// heartbeat. PocketBase ships Settings().RateLimits disabled and this
	// deployment never enables it, so the one anonymous write path in the API
	// carries its own guard. A well-behaved browser sends one beat per minute
	// plus one whenever the tab regains focus, so the budget is roughly 30x
	// its traffic and cannot be reached by a client that behaves.
	guestHeartbeatsPerMinute = 30

	// guestIDMinLen and guestIDMaxLen bound the client-generated visitor id.
	// The legacy generator
	// (Math.random().toString(36).substring(2) + Date.now().toString(36))
	// produces 18-19 lowercase alphanumeric characters; the range leaves room
	// for a future generator without accepting free-form text.
	guestIDMinLen = 8
	guestIDMaxLen = 64
)

// guestThrottle is a fixed-window per-IP limiter for the guest write paths. It
// is process-local on purpose: the heartbeat is a single-instance, best-effort
// signal, and a shared counter would cost a database round trip per beat to
// protect data that is already disposable.
type guestThrottle struct {
	mu        sync.Mutex
	limit     int
	window    time.Duration
	lastSweep time.Time
	buckets   map[string]*guestBucket
}

type guestBucket struct {
	start time.Time
	count int
}

func newGuestThrottle(limit int, window time.Duration) *guestThrottle {
	return &guestThrottle{
		limit:   limit,
		window:  window,
		buckets: make(map[string]*guestBucket),
	}
}

// allow reports whether key may write right now, consuming one unit when it
// may. Expired buckets are swept at most once per window, so the map stays
// proportional to the distinct callers seen inside a single window instead of
// growing with every address that ever appeared.
func (t *guestThrottle) allow(key string, now time.Time) bool {
	t.mu.Lock()
	defer t.mu.Unlock()

	if t.lastSweep.IsZero() || now.Sub(t.lastSweep) >= t.window {
		for k, bucket := range t.buckets {
			if now.Sub(bucket.start) >= t.window {
				delete(t.buckets, k)
			}
		}
		t.lastSweep = now
	}

	bucket, ok := t.buckets[key]
	if !ok || now.Sub(bucket.start) >= t.window {
		t.buckets[key] = &guestBucket{start: now, count: 1}
		return true
	}
	if bucket.count >= t.limit {
		return false
	}
	bucket.count++
	return true
}

// reset drops every bucket so a test can start from a clean budget.
func (t *guestThrottle) reset() {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.buckets = make(map[string]*guestBucket)
	t.lastSweep = time.Time{}
}

// authRateLimitPerMinute caps unauthenticated auth writes from one client IP.
const authRateLimitPerMinute = 20

// --- SEC-05: token-bucket limiter for the auth write paths ---

// authRate limit is always evaluated against the REAL client IP (`e.RealIP()`).
// Caddy supplies it and a client cannot forge it over loopback-only listen.
func authRateLimit(e *core.RequestEvent, class string) bool {
	return globalAuthLimiter.allow(e.RealIP()+":"+class, time.Now())
}

// resetAuthLimiter drops every bucket; used by tests to start from a clean
// budget for every scenario.
func resetAuthLimiter() {
	globalAuthLimiter.reset()
}

type authThrottle struct {
	mu        sync.Mutex
	limit     int
	window    time.Duration
	lastSweep time.Time
	buckets   map[string]*authBucket
}

type authBucket struct {
	start time.Time
	count int
}

func newAuthThrottle(limit int, window time.Duration) *authThrottle {
	return &authThrottle{
		limit:   limit,
		window:  window,
		buckets: make(map[string]*authBucket),
	}
}

func (t *authThrottle) allow(key string, now time.Time) bool {
	t.mu.Lock()
	defer t.mu.Unlock()

	if t.lastSweep.IsZero() || now.Sub(t.lastSweep) >= t.window {
		for k, bucket := range t.buckets {
			if now.Sub(bucket.start) >= t.window {
				delete(t.buckets, k)
			}
		}
		t.lastSweep = now
	}

	bucket, ok := t.buckets[key]
	if !ok || now.Sub(bucket.start) >= t.window {
		t.buckets[key] = &authBucket{start: now, count: 1}
		return true
	}
	if bucket.count >= t.limit {
		return false
	}
	bucket.count++
	return true
}

func (t *authThrottle) reset() {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.buckets = make(map[string]*authBucket)
	t.lastSweep = time.Time{}
}

// guestLimiter guards the anonymous heartbeat path.
var guestLimiter = newGuestThrottle(guestHeartbeatsPerMinute, time.Minute)

// globalAuthLimiter guards the unauthenticated auth write paths (SEC-05).
var globalAuthLimiter = newAuthThrottle(authRateLimitPerMinute, time.Minute)

type heartbeatForm struct {
	GuestID string `json:"guest_id"`
	// ActiveCharacter is the mask the member is currently posting under
	// (a character id). Resolved server-side against the caller's own
	// characters, so a forged id cannot borrow somebody else's mask.
	ActiveCharacter string `json:"active_character"`
	// LastActiveAt is the client's moment of the last active click/keypress
	// (unix millis, unix seconds, or an RFC3339 string). Zero or missing means no click.
	LastActiveAt json.RawMessage `json:"last_active_at"`
	// Focused reports whether the tab was visible when this beat was sent
	// (document.visibilityState === 'visible'). A pointer so an absent
	// field — old clients — is distinguishable from an explicit false:
	// absent counts as focused, the pre-existing meaning of the beat.
	Focused *bool `json:"focused"`
}

// parseLastActiveAt resolves a heartbeat's last_active_at against now.
//
// A client timestamp is a claim, not a fact: a future value (clock skew, a
// forged field) is clamped to now so it cannot keep a member online
// forever. A stale value is kept AS IS — clamping it up to the window edge
// (now - presenceTTL) looked honest but resurrected it on every beat: each
// transport tick rewrote last_seen to the moving edge, so an idle open tab
// counted as online forever (the stuck guest). Kept stale, it simply ages
// out of the window. Without a valid click there is no activity.
// Return the zero value so transport alone cannot create presence.
func parseLastActiveAt(raw json.RawMessage, now time.Time) time.Time {
	clamp := func(t time.Time) time.Time {
		if t.After(now) {
			return now
		}
		return t
	}
	if len(raw) == 0 {
		return time.Time{}
	}
	var millis int64
	if err := json.Unmarshal(raw, &millis); err == nil && millis > 0 {
		return clamp(time.UnixMilli(millis).UTC())
	}
	var seconds float64
	if err := json.Unmarshal(raw, &seconds); err == nil && seconds > 0 {
		return clamp(time.Unix(int64(seconds), int64((seconds-float64(int64(seconds)))*float64(time.Second))).UTC())
	}
	var text string
	if err := json.Unmarshal(raw, &text); err == nil && text != "" {
		if t, err := time.Parse(time.RFC3339, text); err == nil {
			return clamp(t.UTC())
		}
	}
	return time.Time{}
}

func presenceActivityTime(member userPresence) time.Time {
	if !member.LastActiveAt.IsZero() {
		return member.LastActiveAt
	}
	return member.LastSeen
}

// heartbeatHandler records one presence beat. The route serves both identities
// on purpose: the browser sends exactly one beat per minute either way, and
// deciding between member and guest from the resolved auth record keeps the
// client from having to know whether it is signed in.
//
//   - Authenticated: refresh the in-process member map. The guest_id in the
//     body is ignored, so a visitor who logs in can never be counted twice.
//   - Anonymous: validate, rate limit and upsert the guest row.
func heartbeatHandler(e *core.RequestEvent) error {
	// Behind the wall there is no anonymous counter (plan, decision 3):
	// a caller the gate does not admit records nothing, member or guest.
	if !isAdmitted(AccessFrom(e), loadForumSettings(e.App)) {
		return gateClosedError()
	}
	var form heartbeatForm
	if e.Request.Body != nil {
		if err := json.NewDecoder(e.Request.Body).Decode(&form); err != nil {
			var field *json.UnmarshalTypeError
			if errors.As(err, &field) && field.Field == "active_character" {
				return validationError("active_character must be a string ID or null")
			}
			return validationError("invalid heartbeat body")
		}
	}

	now := time.Now()
	lastActiveAt := parseLastActiveAt(form.LastActiveAt, now)
	if e.Auth != nil {
		if lastActiveAt.IsZero() {
			// A visible tab still matters for push. Keep both activity clocks
			// untouched, including a click or a choice from another tab.
			if form.Focused == nil || *form.Focused {
				presenceMu.Lock()
				member := onlineMembers[e.Auth.Id]
				member.UserID = e.Auth.Id
				if now.After(member.LastFocusedAt) {
					member.LastFocusedAt = now
					onlineMembers[e.Auth.Id] = member
				}
				presenceMu.Unlock()
			}
			return heartbeatSnapshot(e, now)
		}
		activeCharacter := map[string]any{}
		if form.ActiveCharacter != "" {
			if display, err := findCharacter(e.App, form.ActiveCharacter); err == nil && display != nil && display.OwnerID == e.Auth.Id {
				activeCharacter = map[string]any{
					"id":         form.ActiveCharacter,
					"name":       display.Name,
					"avatar_url": display.AvatarURL,
				}
			}
		}
		presenceMu.Lock()
		// A delayed or out-of-order beat must not rewind the click clock: a
		// stale heartbeat arriving after a newer click would otherwise move
		// "online until" backwards and evict a member who just acted.
		lastFocusedAt := time.Time{}
		wasOnline := false
		if prev, ok := onlineMembers[e.Auth.Id]; ok {
			if prevLast := presenceActivityTime(prev); lastActiveAt.Before(prevLast) {
				lastActiveAt = prevLast
			}
			lastFocusedAt = prev.LastFocusedAt
			wasOnline = !presenceActivityTime(prev).Before(now.Add(-presenceTTL))
		}
		// Focus follows the same no-rewind rule, but only a beat that
		// reports a VISIBLE tab moves it: an unfocused beat leaves the
		// last focused moment alone (it is the absence of focused beats
		// that ages focus out, not the arrival of unfocused ones), and an
		// absent flag — old clients — counts as focused.
		if form.Focused == nil || *form.Focused {
			if now.After(lastFocusedAt) {
				lastFocusedAt = now
			}
		}
		onlineMembers[e.Auth.Id] = userPresence{
			UserID:          e.Auth.Id,
			Nickname:        e.Auth.GetString("nickname"),
			AvatarURL:       e.Auth.GetString("avatar_url"),
			Role:            e.Auth.GetString("role"),
			LastSeen:        now,
			LastActiveAt:    lastActiveAt,
			LastFocusedAt:   lastFocusedAt,
			ActiveCharacter: activeCharacter,
		}
		presenceMu.Unlock()

		// The in-process map above answers "online right now" and is thrown
		// away presenceTTL after the last click. This is the durable half: it
		// is what the members table renders once the member is gone from the
		// map, which is the entire reason that column could previously only
		// ever show "...". It records the last CLICK (§1 п.3), not this beat:
		// a beat proves the tab is alive, not that the member did anything.
		// A beat carrying only transport (no click newer than the stored
		// value) writes nothing — otherwise a background tab's 30-second
		// ticks would keep "last seen" fresh forever.
		touchMemberLastSeen(e.App, e.Auth, lastActiveAt)
		if !wasOnline && !lastActiveAt.Before(now.Add(-presenceTTL)) {
			publishPresenceSignal(e.App)
		}

		return heartbeatSnapshot(e, now)
	}

	if !validGuestID(form.GuestID) {
		return validationError("guest_id must be 8 to 64 lowercase alphanumeric characters")
	}
	if !guestLimiter.allow(e.RealIP(), now) {
		return rateLimitedError("too many guest heartbeats from this address")
	}
	// The guest row's last_seen is the last CLICK, exactly like the member
	// map: a closed tab therefore ages out guestPresenceWindow after its
	// last click, identically to a tab left open (§1 п.1). The explicit
	// leave endpoint remains for login/logout transitions only.
	if !lastActiveAt.IsZero() {
		if err := upsertGuestPresence(e.App, form.GuestID, lastActiveAt, now); err != nil {
			return internalError("guest presence could not be recorded", err)
		}
	}
	return heartbeatSnapshot(e, now)
}

func heartbeatSnapshot(e *core.RequestEvent, now time.Time) error {
	// A visit counts for the daily streak even without a click. It never
	// advances the presence clock.
	if e.Auth != nil {
		recordVisitDay(e.App, e.Auth.Id)
	}
	snapshot, _ := buildStatusSnapshot(e.App, now)
	resp := map[string]any{
		"ok":         true,
		"request_id": requestIDFrom(e),
	}
	if snapshot != nil {
		resp["presence"] = snapshot["presence"]
	}
	return e.JSON(http.StatusOK, resp)
}

// guestLeaveHandler removes a guest row. It is the stand-in for RTDB's
// `onDisconnect().remove()`: the browser calls it from `pagehide` through
// navigator.sendBeacon (which can only POST) and directly on login. Leaving is
// idempotent and needs no proof of identity: the worst a forged call can do is
// drop a visitor out of a counter for the remainder of the online window.
func guestLeaveHandler(e *core.RequestEvent) error {
	var form heartbeatForm
	if e.Request.Body != nil {
		_ = json.NewDecoder(e.Request.Body).Decode(&form)
	}

	if !validGuestID(form.GuestID) {
		return validationError("guest_id must be 8 to 64 lowercase alphanumeric characters")
	}
	if err := deleteGuestPresence(e.App, form.GuestID); err != nil {
		return internalError("guest presence could not be cleared", err)
	}

	// The composition changed: other browsers re-read on presence.update
	// instead of waiting out the poll, exactly like a member departure.
	publishPresenceSignal(e.App)

	return e.JSON(http.StatusOK, map[string]any{
		"ok":         true,
		"request_id": requestIDFrom(e),
	})
}

// memberLeaveHandler removes a SIGNED-IN member from the online list.
//
// This route is the member counterpart of guestLeaveHandler, and it exists
// because guests were the only identity that could ever leave on purpose.
// A member had no such call: the heartbeat simply stopped, and the account
// stayed in the in-process map until presenceTTL (75s) pruned it. For a guest
// that window is invisible — they are anonymous. For a member it is a wrong
// answer with a name on it: the stats panel kept counting a signed-OUT person
// as "Online now", and every other browser polling /status agreed, because the
// panel was faithfully reporting what the server believed.
//
// So the fix is not a bigger client-side cache clear. It is the missing half of
// the contract: the browser must be able to say "I am leaving", exactly as it
// already does for guests on pagehide.
//
// The durable half rides along. users.last_seen is the persistent "last visit"
// clock and the heartbeat that maintains it stops the moment this returns, so
// without this write the column would be frozen wherever the previous 30s tick
// happened to land. It is written UNTHROTTLED (writeMemberLastSeen, not
// touchMemberLastSeen): a departure happens once per session, and it is exactly
// the value the members table is read at.
//
// Signing out is not the only way to arrive here — an idle timeout and a tab
// close also stop the beat — but it is the only one where the client knows, at
// this instant, that the account is gone. Idling stays a non-event (see
// setRtdbOffline on the client), and a tab that is merely closed still ages out
// through the TTL, which is the correct outcome for a tab nobody can ask.
func memberLeaveHandler(e *core.RequestEvent) error {
	// Presence identity comes from the resolved auth record, never from the
	// body: a forged call can only ever remove the CALLER, so it cannot be used
	// to drop an arbitrary member out of the online list.
	if e.Auth == nil {
		return forbiddenError("authentication is required to leave presence")
	}

	now := time.Now()

	presenceMu.Lock()
	delete(onlineMembers, e.Auth.Id)
	presenceMu.Unlock()

	writeMemberLastSeen(e.App, e.Auth, now)

	// Announce the departure: every other browser re-reads its online list
	// on presence.update, so the departed member vanishes there now, not
	// at the next poll tick.
	publishPresenceSignal(e.App)

	// The snapshot comes back with the response for the same reason the
	// heartbeat returns one: the caller just changed the presence view, and
	// handing back the corrected view means every panel in this tab agrees
	// immediately instead of at the next 20s poll.
	snapshot, _ := buildStatusSnapshot(e.App, now)
	resp := map[string]any{
		"ok":         true,
		"request_id": requestIDFrom(e),
	}
	if snapshot != nil {
		resp["presence"] = snapshot["presence"]
	}
	return e.JSON(http.StatusOK, resp)
}

// listGuestsHandler reports the visitors seen inside the online window.
//
// It is public, exactly like the legacy `guest_presence` node it replaces and
// like its sibling GET /presence/online-users, which already publishes member
// ids and nicknames to anyone. Hiding opaque visitor ids while publishing
// member identities would be incoherent, and the counter is a public product
// feature: the stats panel shows "guests online" to every visitor.
func listGuestsHandler(e *core.RequestEvent) error {
	records, err := activeGuestRecords(e.App, time.Now())
	if err != nil {
		return internalError("guest presence could not be read", err)
	}

	guests := make([]map[string]any, 0, len(records))
	for _, record := range records {
		guests = append(guests, map[string]any{
			"id":        record.GetString("guest_id"),
			"last_seen": record.GetDateTime("last_seen").String(),
		})
	}

	return e.JSON(http.StatusOK, map[string]any{
		"count":          len(guests),
		"guests":         guests,
		"window_seconds": int(guestPresenceWindow.Seconds()),
		"request_id":     requestIDFrom(e),
	})
}

// ---------------------------------------------------------------------------
// Guest presence storage
// ---------------------------------------------------------------------------

// validGuestID accepts exactly the shape the client generator produces:
// lowercase alphanumeric, 8 to 64 characters. Checking it before the write is
// what keeps a public endpoint from being a free row-insert primitive for
// arbitrary payloads (unicode, oversized ids, query-looking text).
func validGuestID(id string) bool {
	if len(id) < guestIDMinLen || len(id) > guestIDMaxLen {
		return false
	}
	for i := 0; i < len(id); i++ {
		c := id[i]
		if (c < 'a' || c > 'z') && (c < '0' || c > '9') {
			return false
		}
	}
	return true
}

// upsertGuestPresence records one beat, creating the row on first contact.
// `first_seen` is written once and never rewritten, so a later feature can ask
// "unique visitors in a window" without adding a column.
//
// The create path tolerates a lost race: two beats for the same new id (a dev
// double mount, two tabs sharing one storage id) both try to insert, the unique
// index rejects the slower one, and that writer updates the row its competitor
// created instead of surfacing a 500 for a successful beat.
func upsertGuestPresence(app core.App, guestID string, lastActiveAt time.Time, now time.Time) error {
	collection, err := app.FindCachedCollectionByNameOrId(guestPresenceCollectionTable)
	if err != nil {
		return err
	}

	record, err := app.FindFirstRecordByFilter(collection, "guest_id = {:guestID}", dbx.Params{"guestID": guestID})
	switch {
	case err == nil:
		// last_seen is the last click and never moves backwards, for the
		// same reason as the member column: a stale or transport-only beat
		// must not rewind when the guest was last seen doing something.
		// first_seen is the beat moment, i.e. when this row was first
		// created, and is kept for the unique-visitors question.
		if stored := record.GetDateTime("last_seen"); !stored.IsZero() && !lastActiveAt.After(stored.Time()) {
			return nil
		}
		joined := record.GetDateTime("last_seen").Time().Before(now.Add(-guestPresenceWindow)) && !lastActiveAt.Before(now.Add(-guestPresenceWindow))
		record.Set("last_seen", lastActiveAt)
		if err := app.Save(record); err != nil {
			return err
		}
		if joined {
			publishPresenceSignal(app)
		}
		return nil
	case !errors.Is(err, sql.ErrNoRows):
		return err
	}

	record = core.NewRecord(collection)
	record.Set("guest_id", guestID)
	record.Set("first_seen", now)
	record.Set("last_seen", lastActiveAt)
	if err := app.Save(record); err != nil {
		if existing, findErr := app.FindFirstRecordByFilter(collection, "guest_id = {:guestID}", dbx.Params{"guestID": guestID}); findErr == nil {
			if stored := existing.GetDateTime("last_seen"); !stored.IsZero() && !lastActiveAt.After(stored.Time()) {
				return nil
			}
			existing.Set("last_seen", lastActiveAt)
			return app.Save(existing)
		}
		return err
	}
	if !lastActiveAt.Before(now.Add(-guestPresenceWindow)) {
		publishPresenceSignal(app)
	}
	return nil
}

// deleteGuestPresence drops the row for guestID. A missing row is not an error:
// leaving is a best-effort notification (tab close, login) and an
// already-pruned or never-created row is a normal outcome.
func deleteGuestPresence(app core.App, guestID string) error {
	collection, err := app.FindCachedCollectionByNameOrId(guestPresenceCollectionTable)
	if err != nil {
		return err
	}

	record, err := app.FindFirstRecordByFilter(collection, "guest_id = {:guestID}", dbx.Params{"guestID": guestID})
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	return app.Delete(record)
}

// activeGuestRecords returns the rows seen inside the online window, newest
// first. The window is applied in Go rather than in the query on purpose: the
// table holds at most one hour of visitors, and comparing the typed value keeps
// the cut-off independent of SQLite's date storage format. Both the counter
// (/presence/online-users) and the list (/presence/guests) read through here,
// so the two endpoints cannot disagree about how many guests are online.
func activeGuestRecords(app core.App, now time.Time) ([]*core.Record, error) {
	collection, err := app.FindCachedCollectionByNameOrId(guestPresenceCollectionTable)
	if err != nil {
		return nil, err
	}

	records, err := app.FindRecordsByFilter(collection, "", "-last_seen", guestPresenceListLimit, 0)
	if err != nil {
		return nil, err
	}

	cutoff := now.Add(-guestPresenceWindow)
	active := make([]*core.Record, 0, len(records))
	for _, record := range records {
		if !record.GetDateTime("last_seen").Time().Before(cutoff) {
			active = append(active, record)
		}
	}
	return active, nil
}

// pruneGuestPresence deletes rows older than the retention window and reports
// how many went away. This is what keeps the table bounded without depending on
// a reader to trigger cleanup (the flaw of the in-memory map it replaced): the
// guest table grows with every distinct visitor, so something must collect it.
func pruneGuestPresence(app core.App, now time.Time) (int, error) {
	collection, err := app.FindCachedCollectionByNameOrId(guestPresenceCollectionTable)
	if err != nil {
		return 0, err
	}

	records, err := app.FindAllRecords(collection)
	if err != nil {
		return 0, err
	}

	cutoff := now.Add(-guestPresenceRetention)
	pruned := 0
	for _, record := range records {
		if record.GetDateTime("last_seen").Time().Before(cutoff) {
			if err := app.Delete(record); err != nil {
				return pruned, err
			}
			pruned++
		}
	}
	return pruned, nil
}

// guestPresencePruneJobID identifies the cleanup job in PocketBase's cron.
const guestPresencePruneJobID = "__aerunGuestPresencePrune__"

// registerGuestPresenceCron schedules the retention prune. PocketBase starts its
// scheduler from an OnServe hook registered at priority 999, so a job added
// while our own OnServe handler runs (default priority) is always in place
// before the first tick. Adding the same job id twice replaces it, which keeps
// this idempotent for the tests that bind OnServe more than once.
func registerGuestPresenceCron(app core.App) error {
	// A quiet forum may have only idle SSE readers left. Expire members
	// even without /status traffic and announce crossings of the guest
	// and daily windows without broadcasting an unconditional timer tick.
	if err := app.Cron().Add("aerun_presence_expiry", "* * * * *", func() {
		now := time.Now().UTC().Truncate(time.Minute)
		activeMembersAt(now, app)
		for table, window := range map[string]time.Duration{guestPresenceCollectionTable: guestPresenceWindow, usersCollectionName: dailyActiveWindow} {
			end := now.Add(-window)
			var changed int
			err := app.DB().NewQuery("SELECT EXISTS(SELECT 1 FROM " + table + " WHERE last_seen >= {:start} AND last_seen < {:end})").
				Bind(dbx.Params{"start": end.Add(-time.Minute).Format(types.DefaultDateLayout), "end": end.Format(types.DefaultDateLayout)}).Row(&changed)
			if err != nil {
				app.Logger().Warn("presence expiry check failed", "error", err)
				continue
			}
			if changed != 0 {
				publishPresenceSignal(app)
				break
			}
		}
	}); err != nil {
		return err
	}
	return app.Cron().Add(guestPresencePruneJobID, "*/10 * * * *", func() {
		pruned, err := pruneGuestPresence(app, time.Now())
		if err != nil {
			app.Logger().Warn("guest presence prune failed", "error", err)
			return
		}
		if pruned > 0 {
			app.Logger().Info("pruned guest presence rows", "rows", pruned)
		}
	})
}

// listOnlineUsersHandler returns the members currently online plus the guest
// counter. Members come from the in-process map (pruned here, because this is
// its only reader); guests come from the collection through the same helper
// that feeds /presence/guests.
//
// Both halves age out on the same 15-minute window: a member drops after
// presenceTTL (15 minutes from the last heartbeat) and a guest keeps counting
// for guestPresenceWindow (15 minutes). A closed tab that never sends its
// leave beacon therefore ages out of the counter instead of sticking forever.
// That mirrors the legacy setup, where the RTDB status node and the
// guest_presence node were collected on different schedules.
func listOnlineUsersHandler(e *core.RequestEvent) error {
	now := time.Now()

	activeMembers := activeMembersAt(now, e.App)

	guestsCount := 0
	if records, err := activeGuestRecords(e.App, now); err != nil {
		// The guest counter is decorative; the member list it shares a
		// response with is not. Degrade to 0 and leave a trail instead of
		// failing the whole stats panel.
		e.App.Logger().Warn("guest count unavailable", "error", err)
	} else {
		guestsCount = len(records)
	}

	return e.JSON(http.StatusOK, map[string]any{
		"users":        activeMembers,
		"guests_count": guestsCount,
		"total_online": len(activeMembers) + guestsCount,
		"request_id":   requestIDFrom(e),
	})
}

// activeMembersAt collects the members whose last CLICK is inside
// presenceTTL and drops the expired ones, which is the only cleanup this map
// ever gets. The criterion is the click clock (LastActiveAt), not the
// heartbeat transport (LastSeen): a member who stopped clicking 16 minutes
// ago is offline even if a background tab kept beating (§1 п.1).
//
// On eviction the exact click moment is written to users.last_seen (§1 п.3):
// "was here at 12:00" for a 12:00 click, not "was here at 12:15" for the
// moment the collector noticed. transitionApp carries the app for that
// write; it may be nil in tests that only exercise the map.
func activeMembersAt(now time.Time, app ...core.App) []map[string]any {
	presenceMu.Lock()
	cutoff := now.Add(-presenceTTL)
	activeMembers := []map[string]any{}
	type expiredMember struct {
		id           string
		lastActiveAt time.Time
	}
	expired := []expiredMember{}
	for id, member := range onlineMembers {
		lastActiveAt := presenceActivityTime(member)
		if lastActiveAt.IsZero() {
			// Focus alone never joins or leaves the public list. Discard it
			// silently when its own push window closes.
			if member.LastFocusedAt.Before(now.Add(-focusWindow)) {
				delete(onlineMembers, id)
			}
			continue
		}
		if lastActiveAt.Before(cutoff) {
			delete(onlineMembers, id)
			expired = append(expired, expiredMember{id: id, lastActiveAt: lastActiveAt})
			continue
		}
		activeMembers = append(activeMembers, map[string]any{
			"id":         member.UserID,
			"nickname":   member.Nickname,
			"avatar_url": member.AvatarURL,
			"role":       member.Role,
			// The actual time of the last click, not the time of this read.
			// The frontend used to receive no value here and substitute
			// Date.now() for the missing field, which made every connected
			// member read as "seen this exact second" — a value that is wrong
			// by up to a full beat interval and, more importantly, fabricated
			// rather than measured. RFC 3339 rather than DateTime.String(),
			// because the string form uses a space where ISO 8601 wants a "T"
			// and `new Date()` is not guaranteed to accept it everywhere.
			"last_seen": lastActiveAt.UTC().Format(time.RFC3339),
		})
	}
	presenceMu.Unlock()

	// The durable write happens outside presenceMu: it is a database call
	// and must not hold the presence lock while it runs.
	if len(expired) > 0 && len(app) > 0 && app[0] != nil {
		for _, member := range expired {
			writeMemberLastSeenAt(app[0], member.id, member.lastActiveAt)
		}
		// The online composition just changed — every other browser's
		// status poll must hear about it now, not at its next tick.
		publishPresenceSignal(app[0])
	}
	return activeMembers
}

// evictOnlineMember removes a member from the online map immediately. It is
// the immediate-removal counterpart of the TTL expiry in activeMembersAt:
// used when the account itself goes away (admin delete, ban), where "online
// for another 15 minutes" would be a wrong answer with a name on it. The
// durable users.last_seen is NOT touched here — deletion and banning already
// stamp it through their own paths, and for a deleted account the row is
// gone anyway.
func evictOnlineMember(userID string) {
	if userID == "" {
		return
	}
	presenceMu.Lock()
	delete(onlineMembers, userID)
	presenceMu.Unlock()
}

// evictOnlineMembersNotAdmitted removes every online member the CURRENT
// gate settings no longer admit — the server half of an emergency sign-out.
//
// Maintenance going on (or the white wall going up) closes the forum to the
// members already in the map: their clients learn it from the settings
// snapshot and sign out, but a client that never gets there — or whose
// leave the gate would refuse — left the account listed as "online now"
// for a full presenceTTL after being thrown out (the reported screenshot).
// The predicate is the one the gate itself uses (isAdmitted), evaluated
// per member through the same access resolution a request would get, so
// the online list and the gate cannot disagree about who is still here.
// The settings write calls this once the new flags are stored, and only
// when the composition actually changed does it publish presence.update.
func evictOnlineMembersNotAdmitted(app core.App) {
	settings := loadForumSettings(app)

	presenceMu.Lock()
	ids := make([]string, 0, len(onlineMembers))
	for id := range onlineMembers {
		ids = append(ids, id)
	}
	presenceMu.Unlock()

	evicted := false
	for _, id := range ids {
		record, err := app.FindRecordById(usersCollectionName, id)
		if err != nil || record == nil {
			evictOnlineMember(id)
			evicted = true
			continue
		}
		if !isAdmitted(accessForUser(app, record), settings) {
			evictOnlineMember(id)
			evicted = true
		}
	}
	if evicted {
		publishPresenceSignal(app)
	}
}

// updateOnlineMemberNickname renames a member in the online map in place, so
// the online list shows the new nickname without waiting for the next
// heartbeat (which may be up to a click-and-beat away).
func updateOnlineMemberNickname(userID, newNickname string) {
	if userID == "" || newNickname == "" {
		return
	}
	presenceMu.Lock()
	if member, ok := onlineMembers[userID]; ok {
		member.Nickname = newNickname
		onlineMembers[userID] = member
	}
	presenceMu.Unlock()
}
