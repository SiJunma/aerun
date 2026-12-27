package pocketbase

// Tests for the Web Push enqueue/dispatch contract (migration 1780100000,
// finished after the first commit).
//
// The first commit's maybeEnqueuePushNotification double-wrapped the payload
// and used a millisecond timestamp as the dedupe key, so the dispatcher
// always read empty title/body/url and deduping never triggered. These tests
// pin the flat shape and the event-identity dedupe, and the well-formed
// VAPID subject (the first commit built "mailto:https://…/admin").

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/SherClockHolmes/webpush-go"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

type pushTestTransport func(*http.Request) int

func (f pushTestTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	defer req.Body.Close()
	return &http.Response{StatusCode: f(req), Body: http.NoBody, Request: req}, nil
}

func mockPushService(t *testing.T, transport pushTestTransport) {
	t.Helper()
	original := pushHTTPClient
	t.Cleanup(func() { pushHTTPClient = original })
	pushHTTPClient = &http.Client{Transport: transport}
}

func TestPushDestinationPolicy(t *testing.T) {
	for _, host := range []string{"fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com", "wns2.notify.windows.com"} {
		if !validPushEndpoint("https://" + host + "/test") {
			t.Errorf("rejected provider %s", host)
		}
	}
	for _, addr := range []string{"127.0.0.1:443", "10.1.2.3:443", "169.254.1.2:443", "[::1]:443", "[fc00::1]:443", "[::ffff:192.168.0.1]:443", "100.64.0.1:443"} {
		if checkPushAddress("tcp", addr, nil) == nil {
			t.Errorf("allowed non-public address %s", addr)
		}
	}
	if checkPushAddress("tcp", "8.8.8.8:443", nil) != nil || pushHTTPClient.Timeout <= 0 ||
		pushHTTPClient.CheckRedirect == nil || pushHTTPClient.CheckRedirect(nil, nil) != http.ErrUseLastResponse {
		t.Error("push transport must allow public HTTPS, bound time and refuse redirects")
	}
}

func TestPushSubscriptionPolicy(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	token := seedIdentityFixtures(t, app)["player"]
	enablePushInSettings(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()
	seq := 0
	subscribe := func(endpoint string, want int) {
		t.Helper()
		seq++
		body := fmt.Sprintf(`{"endpoint":%q,"p256dhKey":"AAAA","authKey":"BBBB"}`, endpoint)
		status, _ := doJSON(t, ts.URL, http.MethodPost, "/api/aerun/me/push/subscribe", token, fmt.Sprint("push-subscribe-", seq), body)
		if status != want {
			t.Errorf("subscribe %q: got %d, want %d", endpoint, status, want)
		}
	}
	for _, endpoint := range []string{
		"https://example.org/push", "http://fcm.googleapis.com/send/1", "https://fcm.googleapis.com.example.org/send/1",
		"https://fcm.googleapis.com:8443/send/1", "https://user@fcm.googleapis.com/send/1",
	} {
		subscribe(endpoint, http.StatusBadRequest)
	}
	const base = "https://fcm.googleapis.com/fcm/send/"
	for i := 0; i < 10; i++ {
		subscribe(fmt.Sprint(base, i), http.StatusOK)
	}
	subscribe(base+"0", http.StatusOK)
	subscribe(base+"extra", http.StatusTooManyRequests)
}

func TestPushTestPerUserLimit(t *testing.T) {
	pushTestLimiter.reset()
	defer pushTestLimiter.reset()
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	enablePushInSettings(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()
	for i, user := range []string{"spectator", "spectator", "spectator", "spectator", "moderator"} {
		want := http.StatusOK
		if i == 3 {
			want = http.StatusTooManyRequests
		}
		if status, _ := doJSON(t, ts.URL, http.MethodPost, "/api/aerun/me/push/test", tokens[user], "", "{}"); status != want {
			t.Errorf("test %d: got %d, want %d", i, status, want)
		}
	}
}

// enablePushInSettings turns the forum-level push switch on for a fresh test
// app, mirroring what ensureVAPIDKeys does on first boot in production.
func enablePushInSettings(t testing.TB, app *tests.TestApp) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		t.Fatalf("forum_settings collection missing: %v", err)
	}
	rec, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || rec == nil {
		rec = core.NewRecord(col)
		rec.Set("id", forumSettingsID)
	}
	rec.Set("push_enabled", true)
	if err := app.Save(rec); err != nil {
		t.Fatalf("failed to enable push in settings: %v", err)
	}
}

func countOutboxRows(t testing.TB, app *tests.TestApp, dedupeKey string) int {
	t.Helper()
	rows, err := app.FindRecordsByFilter(
		outboxEventsCollectionName,
		"dedupe_key = {:k}",
		"created",
		10, 0,
		dbx.Params{"k": dedupeKey},
	)
	if err != nil {
		t.Fatalf("failed to read outbox rows: %v", err)
	}
	return len(rows)
}

func TestPushEnqueueStoresFlatPayloadAndDedupes(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	seedIdentityFixtures(t, app)
	enablePushInSettings(t, app)

	content := PushContent{
		Title: "New reply in: Test Topic",
		Body:  "PlayerOne",
		URL:   "/topic/topic00000001?post=post000000001",
	}
	if err := maybeEnqueuePushNotification(app, fixPlayerID, "push:notification", "push:test:1", content); err != nil {
		t.Fatalf("enqueue failed: %v", err)
	}

	rows, err := app.FindRecordsByFilter(
		outboxEventsCollectionName,
		"dedupe_key = {:k}",
		"created",
		10, 0,
		dbx.Params{"k": "push:test:1"},
	)
	if err != nil {
		t.Fatalf("failed to read outbox rows: %v", err)
	}
	if len(rows) != 1 {
		t.Fatalf("expected exactly 1 outbox row, got %d", len(rows))
	}

	// The stored payload is flat: title/body/url at the top level, and no
	// nested "payload" object — the double-wrap that made every dispatched
	// notification arrive empty.
	var stored map[string]any
	raw := rows[0].Get("payload")
	switch p := raw.(type) {
	case string:
		if err := json.Unmarshal([]byte(p), &stored); err != nil {
			t.Fatalf("stored payload is not JSON: %v", err)
		}
	default:
		data, _ := json.Marshal(p)
		if err := json.Unmarshal(data, &stored); err != nil {
			t.Fatalf("stored payload is not JSON: %v", err)
		}
	}
	if stored["title"] != content.Title {
		t.Fatalf("top-level title = %v, want %q", stored["title"], content.Title)
	}
	if stored["body"] != content.Body {
		t.Fatalf("top-level body = %v, want %q", stored["body"], content.Body)
	}
	if stored["url"] != content.URL {
		t.Fatalf("top-level url = %v, want %q", stored["url"], content.URL)
	}
	if _, nested := stored["payload"]; nested {
		t.Fatalf("stored payload must not contain a nested \"payload\" object")
	}

	// The dispatch-side parser reads the same row back unchanged.
	recipientID, title, body, url, _, err := parsePushPayload(rows[0].Get("payload"))
	if err != nil {
		t.Fatalf("parsePushPayload failed: %v", err)
	}
	if recipientID != fixPlayerID || title != content.Title || body != content.Body || url != content.URL {
		t.Fatalf("round-trip mismatch: got (%q, %q, %q, %q)", recipientID, title, body, url)
	}

	// The same triggering event enqueued twice is still one row: the dedupe
	// key is the event, not a timestamp.
	if err := maybeEnqueuePushNotification(app, fixPlayerID, "push:notification", "push:test:1", content); err != nil {
		t.Fatalf("second enqueue failed: %v", err)
	}
	if n := countOutboxRows(t, app, "push:test:1"); n != 1 {
		t.Fatalf("dedupe failed: expected 1 row after a repeat enqueue, got %d", n)
	}
}

// TestDynamicManifestServesSettings pins the admin-owned manifest
// (migration 1780100001): the endpoint serves the built-in defaults on an
// unconfigured forum, and the stored values once the admin sets them. The
// 192/512 icons fall back to the forum favicon until the admin uploads
// dedicated PWA icons.
func TestDynamicManifestServesSettings(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	ts := newTestServer(t, app)
	defer ts.Close()

	getManifest := func(query string) map[string]any {
		t.Helper()
		res, err := http.Get(ts.URL + "/api/aerun/manifest.webmanifest" + query)
		if err != nil {
			t.Fatalf("GET manifest failed: %v", err)
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			t.Fatalf("GET manifest = %d, want 200", res.StatusCode)
		}
		if ct := res.Header.Get("Content-Type"); ct != manifestContentType {
			t.Fatalf("manifest Content-Type = %q, want %q", ct, manifestContentType)
		}
		body, _ := io.ReadAll(res.Body)
		var m map[string]any
		if err := json.Unmarshal(body, &m); err != nil {
			t.Fatalf("manifest is not JSON: %v", err)
		}
		return m
	}

	// Unconfigured: the built-in defaults, and the favicon fallback for
	// icons — the 192 and 512 entries point at the built-in /favicon.jpg
	// (1024x1024), so an untouched forum is installable instead of
	// shipping "icons": []. The colours and the language follow the
	// viewer: no query means the forum default theme (dark) and the forum
	// default language (en).
	m := getManifest("")
	if m["name"] != defaultPWAName {
		t.Fatalf("manifest name = %v, want %q", m["name"], defaultPWAName)
	}
	if m["theme_color"] != "#080d1e" {
		t.Fatalf("manifest theme_color = %v, want the dark theme's --nav-bg", m["theme_color"])
	}
	if m["background_color"] != "#0f172a" {
		t.Fatalf("manifest background_color = %v, want the dark theme's --bg-color", m["background_color"])
	}
	if m["lang"] != "en" {
		t.Fatalf("manifest lang = %v, want %q", m["lang"], "en")
	}
	icons, _ := m["icons"].([]any)
	if len(icons) != 2 {
		t.Fatalf("manifest icons = %v, want the 192 + 512 favicon fallback on an unconfigured forum", icons)
	}
	for i, want := range []map[string]any{
		{"purpose": "any", "sizes": "192x192", "src": "/favicon.jpg", "type": "image/jpeg"},
		{"purpose": "any", "sizes": "512x512", "src": "/favicon.jpg", "type": "image/jpeg"},
	} {
		got, _ := icons[i].(map[string]any)
		for k, v := range want {
			if got[k] != v {
				t.Fatalf("manifest icons[%d][%q] = %v, want %v (icons = %v)", i, k, got[k], v, icons)
			}
		}
	}

	// The viewer's own theme and locale drive the colours and the language:
	// a light-theme Russian viewer gets the light palette in Russian.
	m = getManifest("?theme=light&lang=ru")
	if m["theme_color"] != "#212529" || m["background_color"] != "#f4f6f8" || m["lang"] != "ru" {
		t.Fatalf("manifest for ?theme=light&lang=ru = (%v, %v, %v), want (#212529, #f4f6f8, ru)",
			m["theme_color"], m["background_color"], m["lang"])
	}

	// An unknown theme falls back to the forum default instead of failing.
	m = getManifest("?theme=bogus&lang=xx")
	if m["theme_color"] != "#080d1e" || m["lang"] != "en" {
		t.Fatalf("manifest for unknown theme/lang = (%v, %v), want (#080d1e, en)",
			m["theme_color"], m["lang"])
	}

	// The admin renames the app: the next fetch serves the stored value.
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		t.Fatalf("forum_settings collection missing: %v", err)
	}
	rec, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || rec == nil {
		rec = core.NewRecord(col)
		rec.Set("id", forumSettingsID)
	}
	rec.Set("pwa_name", "Test Forum")
	if err := app.Save(rec); err != nil {
		t.Fatalf("failed to store pwa settings: %v", err)
	}

	m = getManifest("")
	if m["name"] != "Test Forum" {
		t.Fatalf("manifest name after admin edit = %v, want %q", m["name"], "Test Forum")
	}
}

func TestDeriveVAPIDSubjectIsWellFormed(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	settings := app.Settings()
	settings.Meta.AppURL = "https://aerun-world.com"
	if err := app.Save(settings); err != nil {
		t.Fatalf("failed to set AppURL: %v", err)
	}

	if got := deriveVAPIDSubject(app); got != "mailto:admin@aerun-world.com" {
		t.Fatalf("deriveVAPIDSubject = %q, want %q", got, "mailto:admin@aerun-world.com")
	}

	// A public URL with a port still yields a bare host: a port in the
	// mailbox would be a malformed subject.
	settings.Meta.AppURL = "https://aerun-world.com:8090"
	if err := app.Save(settings); err != nil {
		t.Fatalf("failed to set AppURL with port: %v", err)
	}
	if got := deriveVAPIDSubject(app); got != "mailto:admin@aerun-world.com" {
		t.Fatalf("deriveVAPIDSubject with port = %q, want %q", got, "mailto:admin@aerun-world.com")
	}
}

// TestPushEnqueueIdleOpenTabStillGetsPush pins what "online" means for the
// push (and DM email) gate: the last CLICK, not the last heartbeat tick.
//
// A tab left open beats every 60s, so LastSeen is always fresh — but the
// member behind it may not have touched the forum for hours. The old
// isMemberOnline read LastSeen and suppressed every push for anyone who ever
// leaves a tab open, which is also why the DM email never arrived for the
// same member. The stats panel (activeMembersAt) already reads the click
// clock; this gate now does too.
func TestPushEnqueueIdleOpenTabStillGetsPush(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	seedIdentityFixtures(t, app)
	enablePushInSettings(t, app)

	// The durable half must not block either: last_seen is the last click
	// too, so stamp it 20 minutes back as well.
	rec, err := app.FindRecordById(usersCollectionName, fixPlayerID)
	if err != nil || rec == nil {
		t.Fatalf("player missing: %v", err)
	}
	rec.Set(userLastSeenField, time.Now().UTC().Add(-20*time.Minute).Format(time.RFC3339))
	if err := app.Save(rec); err != nil {
		t.Fatalf("failed to age last_seen: %v", err)
	}

	content := PushContent{
		Title: "New reply in: Test Topic",
		Body:  "PlayerOne",
		URL:   "/topic/topic00000001?post=post000000001",
	}

	// Fresh beat, stale click: the tab is open but nobody touched the
	// forum for 20 minutes. The push must be enqueued.
	presenceMu.Lock()
	onlineMembers[fixPlayerID] = userPresence{
		UserID:       fixPlayerID,
		Nickname:     "t",
		LastSeen:     time.Now(),
		LastActiveAt: time.Now().Add(-20 * time.Minute),
	}
	presenceMu.Unlock()
	defer clearMemberOnlineForTest(fixPlayerID)

	if err := maybeEnqueuePushNotification(app, fixPlayerID, "push:notification", "push:test:idle-tab", content); err != nil {
		t.Fatalf("enqueue failed: %v", err)
	}
	if n := countOutboxRows(t, app, "push:test:idle-tab"); n != 1 {
		t.Fatalf("idle open tab: expected 1 outbox row, got %d", n)
	}

	// Control: a click a minute ago still suppresses, like before.
	presenceMu.Lock()
	onlineMembers[fixPlayerID] = userPresence{
		UserID:       fixPlayerID,
		Nickname:     "t",
		LastSeen:     time.Now(),
		LastActiveAt: time.Now().Add(-1 * time.Minute),
	}
	presenceMu.Unlock()

	if err := maybeEnqueuePushNotification(app, fixPlayerID, "push:notification", "push:test:fresh-click", content); err != nil {
		t.Fatalf("enqueue failed: %v", err)
	}
	if n := countOutboxRows(t, app, "push:test:fresh-click"); n != 0 {
		t.Fatalf("fresh click: expected 0 outbox rows, got %d", n)
	}
}

// setPushUnfocusedPref stores settings.push_notifications.unfocused for a
// user, mirroring setDMEmailPref's email_notifications shape.
func setPushUnfocusedPref(t testing.TB, app *tests.TestApp, userID string, enabled bool) {
	t.Helper()
	rec, err := app.FindRecordById(usersCollectionName, userID)
	if err != nil || rec == nil {
		t.Fatalf("user missing: %v", err)
	}
	raw, _ := json.Marshal(map[string]any{"push_notifications": map[string]any{"unfocused": enabled}})
	rec.Set("settings", string(raw))
	if err := app.Save(rec); err != nil {
		t.Fatalf("failed to set unfocused pref: %v", err)
	}
}

// TestPushEnqueueUnfocusedSetting pins the per-user "push when not in
// focus" setting (settings.push_notifications.unfocused, default OFF):
// with it ON, a recent click suppresses only while a tab is also focused
// recently; with it OFF, the click clock alone decides, exactly as before.
func TestPushEnqueueUnfocusedSetting(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	seedIdentityFixtures(t, app)
	enablePushInSettings(t, app)
	setPushUnfocusedPref(t, app, fixPlayerID, true)

	// The durable half must not block: last_seen is the last click too,
	// so stamp it 20 minutes back.
	rec, err := app.FindRecordById(usersCollectionName, fixPlayerID)
	if err != nil || rec == nil {
		t.Fatalf("player missing: %v", err)
	}
	rec.Set(userLastSeenField, time.Now().UTC().Add(-20*time.Minute).Format(time.RFC3339))
	if err := app.Save(rec); err != nil {
		t.Fatalf("failed to age last_seen: %v", err)
	}

	content := PushContent{
		Title: "New reply in: Test Topic",
		Body:  "PlayerOne",
		URL:   "/topic/topic00000001?post=post000000001",
	}

	setPresence := func(clickAgo, focusAgo time.Duration) {
		presenceMu.Lock()
		onlineMembers[fixPlayerID] = userPresence{
			UserID:        fixPlayerID,
			Nickname:      "t",
			LastSeen:      time.Now(),
			LastActiveAt:  time.Now().Add(-clickAgo),
			LastFocusedAt: time.Now().Add(-focusAgo),
		}
		presenceMu.Unlock()
	}
	defer clearMemberOnlineForTest(fixPlayerID)

	enqueue := func(dedupeKey string) int {
		t.Helper()
		if err := maybeEnqueuePushNotification(app, fixPlayerID, "push:notification", dedupeKey, content); err != nil {
			t.Fatalf("enqueue failed: %v", err)
		}
		return countOutboxRows(t, app, dedupeKey)
	}

	// Pref ON, fresh click, stale focus: the forum sits in a background
	// tab — the push must be enqueued.
	setPresence(1*time.Minute, 20*time.Minute)
	if n := enqueue("push:test:unfocused-stale-focus"); n != 1 {
		t.Fatalf("unfocused tab: expected 1 outbox row, got %d", n)
	}

	// Pref ON, fresh click, fresh focus: the member is looking at the
	// forum — still suppressed.
	setPresence(1*time.Minute, 0)
	if n := enqueue("push:test:unfocused-fresh-focus"); n != 0 {
		t.Fatalf("focused tab: expected 0 outbox rows, got %d", n)
	}

	// Pref ON, stale click, fresh focus: the tab is visible but idle —
	// the click clock already says offline, so the push goes out.
	setPresence(20*time.Minute, 0)
	if n := enqueue("push:test:unfocused-stale-click"); n != 1 {
		t.Fatalf("idle visible tab: expected 1 outbox row, got %d", n)
	}

	// Pref OFF: the same fresh click + stale focus suppresses again, like
	// before the setting existed.
	setPushUnfocusedPref(t, app, fixPlayerID, false)
	setPresence(1*time.Minute, 20*time.Minute)
	if n := enqueue("push:test:unfocused-pref-off"); n != 0 {
		t.Fatalf("pref off: expected 0 outbox rows, got %d", n)
	}
}

// TestPushTestEndpoint covers the debug test-push endpoint: it answers 403
// without auth, 200 with zero sends when the caller has no subscriptions,
// and it attempts the send even while the caller counts as online — the
// whole point of a test push is checking the channel while looking at the
// result, so the offline-only gate must not apply here. The fake endpoint
// can never deliver (not a URL, and no VAPID keys in the test app), so the
// attempt lands in `failed` — which is exactly the evidence the send was
// attempted rather than swallowed by the gate.
func TestPushTestEndpoint(t *testing.T) {
	pushTestLimiter.reset()
	defer pushTestLimiter.reset()
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	enablePushInSettings(t, app)

	ts := newTestServer(t, app)
	defer ts.Close()

	postTest := func(auth string) (int, map[string]any) {
		t.Helper()
		req, err := http.NewRequest(http.MethodPost, ts.URL+"/api/aerun/me/push/test", strings.NewReader(`{"title":"T","body":"B"}`))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		if auth != "" {
			req.Header.Set("Authorization", auth)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		body, _ := io.ReadAll(res.Body)
		var parsed map[string]any
		_ = json.Unmarshal(body, &parsed)
		return res.StatusCode, parsed
	}

	// No auth → 403.
	if status, _ := postTest(""); status != http.StatusForbidden {
		t.Fatalf("unauthenticated test push = %d, want 403", status)
	}

	// Authenticated, no subscriptions → 200, nothing sent, nothing failed.
	status, parsed := postTest(tokens["player"])
	if status != http.StatusOK {
		t.Fatalf("test push with no subscriptions = %d, want 200", status)
	}
	if parsed["sent"] != float64(0) || parsed["failed"] != float64(0) {
		t.Fatalf("test push with no subscriptions = sent %v failed %v, want 0/0", parsed["sent"], parsed["failed"])
	}

	// One (undeliverable) subscription, and the caller counts as online:
	// the send must still be attempted — failed 1, not swallowed to 0.
	col, err := app.FindCollectionByNameOrId(pushSubscriptionsCollectionName)
	if err != nil {
		t.Fatalf("push_subscriptions collection missing: %v", err)
	}
	sub := core.NewRecord(col)
	sub.Set("user_id", fixPlayerID)
	sub.Set("endpoint", "not-a-url")
	sub.Set("p256dh", "AAAA")
	sub.Set("auth_key", "BBBB")
	sub.Set("user_agent", "test")
	if err := app.Save(sub); err != nil {
		t.Fatalf("failed to seed a subscription: %v", err)
	}
	markMemberOnlineForTest(fixPlayerID)
	defer clearMemberOnlineForTest(fixPlayerID)

	status, parsed = postTest(tokens["player"])
	if status != http.StatusOK {
		t.Fatalf("test push while online = %d, want 200", status)
	}
	if parsed["sent"] != float64(0) || parsed["failed"] != float64(1) {
		t.Fatalf("test push while online = sent %v failed %v, want 0/1", parsed["sent"], parsed["failed"])
	}
	results, _ := parsed["results"].([]any)
	if len(results) != 1 {
		t.Fatalf("test push results = %v, want 1 entry", parsed["results"])
	}
	entry, _ := results[0].(map[string]any)
	if entry["sent"] != false || entry["error"] == "" {
		t.Fatalf("test push result entry = %v, want sent false with an error", entry)
	}
}

// TestPushTestEndpointReportsDeadSubscription pins the one case the plain
// counts hide: a 410 from the push service means the subscription is dead,
// so sendPushToSubscription deletes the row and reports success — right for
// the dispatcher, but a test push must say the device got nothing and that
// its subscription is gone. The fake push service answers 410, and the
// subscription carries a real EC key pair so the send actually reaches it.
func TestPushTestEndpointReportsDeadSubscription(t *testing.T) {
	pushTestLimiter.reset()
	defer pushTestLimiter.reset()
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	enablePushInSettings(t, app)

	subID := seedPushDelivery(t, app, func(*http.Request) int { return http.StatusGone })

	ts := newTestServer(t, app)
	defer ts.Close()

	req, err := http.NewRequest(http.MethodPost, ts.URL+"/api/aerun/me/push/test", strings.NewReader(`{"title":"T","body":"B"}`))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", tokens["player"])
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	var parsed map[string]any
	_ = json.Unmarshal(body, &parsed)
	if res.StatusCode != http.StatusOK {
		t.Fatalf("test push to a dead subscription = %d, want 200 (body %s)", res.StatusCode, body)
	}
	if parsed["sent"] != float64(0) || parsed["failed"] != float64(1) {
		t.Fatalf("test push to a dead subscription = sent %v failed %v, want 0/1", parsed["sent"], parsed["failed"])
	}
	results, _ := parsed["results"].([]any)
	if len(results) != 1 {
		t.Fatalf("test push results = %v, want 1 entry", parsed["results"])
	}
	entry, _ := results[0].(map[string]any)
	if entry["sent"] != false || entry["code"] != "dead" {
		t.Fatalf("test push result entry = %v, want sent false with code dead", entry)
	}
	// The dead row is gone from the table: the next press cannot claim it.
	if _, err := app.FindRecordById(pushSubscriptionsCollectionName, subID); err == nil {
		t.Fatal("dead subscription must be deleted after a 410")
	}
}

// TestPushBodyFitsAutopushLimit pins the 413: webpush-go pads every message
// up to exactly RecordSize bytes, and its 4096 default is larger than
// Mozilla autopush's 4028-byte cap, so every Firefox push failed with 413
// while FCM (4096 cap) accepted the same body — which is why the desktop
// test push arrived and the phone's Firefox one never did. The body our
// code sends must stay under 4028.
func TestPushBodyFitsAutopushLimit(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	seedIdentityFixtures(t, app)
	enablePushInSettings(t, app)

	// Real VAPID keys, so the send gets past signing to the capture server.
	privateKey, publicKey, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("failed to generate VAPID keys: %v", err)
	}
	settings, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || settings == nil {
		t.Fatalf("forum settings row missing: %v", err)
	}
	settings.Set("vapid_public_key", publicKey)
	settings.Set("vapid_private_key", privateKey)
	if err := app.Save(settings); err != nil {
		t.Fatalf("failed to store VAPID keys: %v", err)
	}

	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("failed to generate subscription keys: %v", err)
	}
	p256dh := base64.RawURLEncoding.EncodeToString(elliptic.Marshal(elliptic.P256(), priv.PublicKey.X, priv.PublicKey.Y))
	authBytes := make([]byte, 16)
	if _, err := rand.Read(authBytes); err != nil {
		t.Fatalf("failed to generate auth secret: %v", err)
	}
	auth := base64.RawURLEncoding.EncodeToString(authBytes)

	var gotSize int
	mockPushService(t, func(r *http.Request) int {
		b, _ := io.ReadAll(r.Body)
		gotSize = len(b)
		return http.StatusCreated
	})

	col, err := app.FindCollectionByNameOrId(pushSubscriptionsCollectionName)
	if err != nil {
		t.Fatalf("push_subscriptions collection missing: %v", err)
	}
	sub := core.NewRecord(col)
	sub.Set("user_id", fixPlayerID)
	sub.Set("endpoint", "https://updates.push.services.mozilla.com/wpush/test")
	sub.Set("p256dh", p256dh)
	sub.Set("auth_key", auth)
	sub.Set("user_agent", "test")
	if err := app.Save(sub); err != nil {
		t.Fatalf("failed to seed a subscription: %v", err)
	}

	if err := sendPushToSubscription(app, sub, "Aerun test notification", "If you see this, push works.", "/notifications", 0); err != nil {
		t.Fatalf("sendPushToSubscription failed: %v", err)
	}
	if gotSize == 0 {
		t.Fatal("capture server saw no request")
	}
	if gotSize > 4028 {
		t.Fatalf("push body = %d bytes, want <= 4028 (autopush cap)", gotSize)
	}
	gotSize = 0
	sub.Set("endpoint", "https://example.org/legacy")
	if err := sendPushToSubscription(app, sub, "test", "test", "/", 0); err == nil || gotSize != 0 {
		t.Error("stored endpoint must be checked before delivery")
	}
}

func seedPushDelivery(t *testing.T, app *tests.TestApp, transport pushTestTransport) string {
	t.Helper()
	// Real VAPID keys, so the send gets past signing to the push service.
	privateKey, publicKey, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("failed to generate VAPID keys: %v", err)
	}
	settings, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || settings == nil {
		t.Fatalf("forum settings row missing: %v", err)
	}
	settings.Set("vapid_public_key", publicKey)
	settings.Set("vapid_private_key", privateKey)
	if err := app.Save(settings); err != nil {
		t.Fatalf("failed to store VAPID keys: %v", err)
	}

	mockPushService(t, transport)

	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("failed to generate subscription keys: %v", err)
	}
	p256dh := base64.RawURLEncoding.EncodeToString(elliptic.Marshal(elliptic.P256(), priv.PublicKey.X, priv.PublicKey.Y))
	authBytes := make([]byte, 16)
	if _, err := rand.Read(authBytes); err != nil {
		t.Fatalf("failed to generate auth secret: %v", err)
	}
	auth := base64.RawURLEncoding.EncodeToString(authBytes)

	col, err := app.FindCollectionByNameOrId(pushSubscriptionsCollectionName)
	if err != nil {
		t.Fatalf("push_subscriptions collection missing: %v", err)
	}
	sub := core.NewRecord(col)
	sub.Set("user_id", fixPlayerID)
	sub.Set("endpoint", "https://fcm.googleapis.com/fcm/send/dead")
	sub.Set("p256dh", p256dh)
	sub.Set("auth_key", auth)
	sub.Set("user_agent", "test")
	if err := app.Save(sub); err != nil {
		t.Fatalf("failed to seed a subscription: %v", err)
	}
	return sub.Id
}

func TestNotificationSourceRechecked(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	enablePushInSettings(t, app)
	sent := 0
	seedPushDelivery(t, app, func(*http.Request) int { sent++; return http.StatusCreated })
	ts := newTestServer(t, app)
	defer ts.Close()
	notice := func(kind string, p map[string]any) *core.Record {
		r, err := createNotification(app, fixPlayerID, fixRootID, kind, "notice", p)
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	profile := notice("reputation_change", map[string]any{"voter_id": fixRootID})
	topic, post := seedTopicAndPost(t, app, fixRootID)
	source := map[string]any{"topic_id": topic, "post_id": post}
	var rows []*core.Record
	for _, kind := range []string{"topic_reply", "post_quoted", "post_mentioned", "post_hide_addressed", "post_reaction", "reputation_change"} {
		n := notice(kind, source)
		if n == nil {
			t.Fatalf("missing %s", kind)
		}
		rows = append(rows, n)
	}
	push := func(n *core.Record) {
		ev, err := app.FindFirstRecordByData(outboxEventsCollectionName, "dedupe_key", "push:notification:"+n.Id)
		if err != nil {
			t.Fatal(err)
		}
		if err := processPushEvent(app, ev); err != nil {
			t.Fatal(err)
		}
	}
	get := func(path string) map[string]any {
		code, p := doJSON(t, ts.URL, "GET", "/api/aerun/me/"+path, tokens["player"], "", "")
		if code != 200 {
			t.Fatalf("%s %d %v", path, code, p)
		}
		return p
	}
	check := func(count int) {
		if got := get("unread-counts")["unread_notifications"]; got != float64(count) {
			t.Errorf("unread %v want %d", got, count)
		}
		p := get("notifications?limit=1&unread=true")
		items := p["items"].([]any)
		if len(items) != min(1, count) || p["has_more"] != (count > 1) || (count == 1 && (items[0].(map[string]any)["id"] != profile.Id || p["next_cursor"] != "")) {
			t.Errorf("page for %d: %v", count, p)
		}
	}
	check(7)
	push(rows[0])
	if sent != 1 {
		t.Fatalf("positive push: %d", sent)
	}
	opener, _ := app.FindRecordById(postsCollectionName, post)
	opener.Set("moderation_state", moderationPending)
	if err := app.Save(opener); err != nil {
		t.Fatal(err)
	}
	check(1)
	opener.Set("moderation_state", moderationApproved)
	if err := app.Save(opener); err != nil {
		t.Fatal(err)
	}
	cat, _ := app.FindRecordById(categoriesCollectionName, getGeneralCategoryID(t, app))
	cat.Set("allowed_roles", []string{"root"})
	if err := app.Save(cat); err != nil {
		t.Fatal(err)
	}
	check(1)
	for _, n := range rows {
		push(n)
	}
	if sent != 1 {
		t.Errorf("push after revocation: %d", sent)
	}
	push(profile)
	if sent != 2 {
		t.Errorf("topicless push: %d", sent)
	}
	for _, action := range []string{"read", "archive"} {
		code, _ := doJSON(t, ts.URL, "PATCH", "/api/aerun/me/notifications/"+rows[0].Id+"/"+action, tokens["player"], "", "")
		if code != 404 {
			t.Errorf("%s returned %d", action, code)
		}
	}
	if n := notice("topic_reply", source); n != nil {
		t.Errorf("created after revocation: %s", n.Id)
	}
	if n := notice("post_quoted", nil); n != nil {
		t.Error("unverifiable quote")
	}
	user, _ := app.FindRecordById(usersCollectionName, fixPlayerID)
	user.Set("status", "banned")
	if err := app.Save(user); err != nil {
		t.Fatal(err)
	}
	push(profile)
	if sent != 2 {
		t.Errorf("push after ban: %d", sent)
	}
	if n := notice("role_change", nil); n != nil {
		t.Error("notified banned recipient")
	}
}
