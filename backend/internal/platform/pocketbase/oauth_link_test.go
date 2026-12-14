package pocketbase

// Linking a sign-in provider to an already signed-in account from the
// Security tab:
//
//   - Telegram links through POST /api/aerun/me/auth/telegram (the widget
//     payload verified server-side, then bound to the caller);
//   - GET /me/auth reports can_link per provider, so the tab only offers a
//     Link action for providers this deployment actually enables;
//   - the OAuth2 link guard (oauth_link_guard.go) refuses an authenticated
//     OAuth2 flow whose verified identity belongs to another account.

import (
	"encoding/json"
	"net/http"
	"strconv"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/tests"
)

const linkTestBotToken = "123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11"
const linkTestBotUsername = "aerun_link_bot"

// enableTelegramForLink stores an enabled+configured Telegram card in the
// settings singleton, the same shape the admin API writes.
func enableTelegramForLink(t testing.TB, app *tests.TestApp) {
	t.Helper()
	providers, rec, err := loadStoredProviders(app)
	if err != nil || rec == nil {
		t.Fatalf("settings singleton unavailable for telegram link fixture: %v", err)
	}
	providers[telegramProviderID] = storedProvider{Enabled: true}
	rec.Set("telegram_bot_token", linkTestBotToken)
	rec.Set("telegram_bot_username", linkTestBotUsername)
	if err := saveStoredProviders(app, rec, providers); err != nil {
		t.Fatalf("failed to store telegram link fixture: %v", err)
	}
	if !telegramEnabled(app) {
		t.Fatal("fixture precondition failed: telegram must read as enabled")
	}
}

// signedTelegramWidget builds a widget payload signed exactly like Telegram
// signs it (signTelegramFields is the test-side twin of the verifier) and
// marshalled the way the widget callback delivers it: id/auth_date as JSON
// numbers, the rest as strings. Marshal (not string surgery) so the body is
// valid JSON no matter what a field contains.
func signedTelegramWidget(t testing.TB, telegramID int64) string {
	t.Helper()
	authDate := time.Now().Unix()
	fields := map[string]string{
		"id":         strconv.FormatInt(telegramID, 10),
		"first_name": "Ada",
		"username":   "ada_lovelace",
		"auth_date":  strconv.FormatInt(authDate, 10),
	}
	fields["hash"] = signTelegramFields(fields, linkTestBotToken)
	body, err := json.Marshal(map[string]any{
		"id":         telegramID,
		"first_name": "Ada",
		"username":   "ada_lovelace",
		"auth_date":  authDate,
		"hash":       fields["hash"],
	})
	if err != nil {
		t.Fatal(err)
	}
	return string(body)
}

func providersByID(t testing.TB, state map[string]any) map[string]map[string]any {
	t.Helper()
	raw, _ := state["providers"].([]any)
	out := map[string]map[string]any{}
	for _, item := range raw {
		entry, _ := item.(map[string]any)
		if id, ok := entry["provider"].(string); ok {
			out[id] = entry
		}
	}
	return out
}

// TestLinkTelegramBindsIdentityToCaller proves the authenticated link
// command: a verified widget payload binds to the signed-in account, shows
// up as linked in /me/auth, and a Telegram id already bound elsewhere is a
// 409 that changes nothing.
func TestLinkTelegramBindsIdentityToCaller(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	enableTelegramForLink(t, app)
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	// The Security tab must see Telegram as linkable before the link.
	status, payload, _ := categoryCall(t, http.MethodGet, server.URL+"/api/aerun/me/auth", "", tokens["player"], "")
	if status != http.StatusOK {
		t.Fatalf("expected 200 reading auth state, got %d: %s", status, payload)
	}
	views := providersByID(t, decodeAuthPayload(t, payload))
	tg, ok := views[telegramProviderID]
	if !ok {
		t.Fatalf("telegram must appear in the provider view, got %v", views)
	}
	if tg["can_link"] != true || tg["linked"] != false {
		t.Fatalf("telegram must be linkable and unlinked before linking, got %v", tg)
	}
	if tg["bot_username"] != linkTestBotUsername {
		t.Fatalf("the telegram view must carry the bot username for the widget, got %v", tg)
	}

	// Link: the signed widget payload binds to the caller.
	status, payload, _ = categoryCall(t, http.MethodPost,
		server.URL+"/api/aerun/me/auth/telegram",
		signedTelegramWidget(t, 424242), tokens["player"], "test-idem-link-telegram")
	if status != http.StatusOK {
		t.Fatalf("linking telegram must succeed, got %d: %s", status, payload)
	}
	if got := mustRecord(t, app, fixPlayerID).GetString("telegram_id"); got != "424242" {
		t.Fatalf("the caller account must hold the telegram id after linking, got %q", got)
	}
	views = providersByID(t, decodeAuthPayload(t, payload))
	if views[telegramProviderID]["linked"] != true {
		t.Fatalf("telegram must read as linked after linking, got %v", views[telegramProviderID])
	}
	// The player still has a password, so unlinking stays available.
	if views[telegramProviderID]["can_unlink"] != true {
		t.Fatalf("telegram must be unlinkable while a password remains, got %v", views[telegramProviderID])
	}

	// The same Telegram identity cannot be grabbed by another account.
	status, payload, _ = categoryCall(t, http.MethodPost,
		server.URL+"/api/aerun/me/auth/telegram",
		signedTelegramWidget(t, 424242), tokens["moderator"], "test-idem-link-telegram-taken")
	if status != http.StatusConflict {
		t.Fatalf("linking an already-bound telegram id must be refused with 409, got %d: %s", status, payload)
	}
	if got := mustRecord(t, app, fixModeratorID).GetString("telegram_id"); got != "" {
		t.Fatalf("the refusing link must not touch the other account, got telegram_id %q", got)
	}

	// Re-linking the same identity to its owner converges (200, no error).
	status, payload, _ = categoryCall(t, http.MethodPost,
		server.URL+"/api/aerun/me/auth/telegram",
		signedTelegramWidget(t, 424242), tokens["player"], "test-idem-link-telegram-again")
	if status != http.StatusOK {
		t.Fatalf("re-linking the same telegram identity must converge, got %d: %s", status, payload)
	}

	// An unauthenticated caller cannot link anything.
	status, payload, _ = categoryCall(t, http.MethodPost,
		server.URL+"/api/aerun/me/auth/telegram",
		signedTelegramWidget(t, 999999), "", "test-idem-link-telegram-anon")
	if status == http.StatusOK {
		t.Fatalf("an unauthenticated link must be refused, got 200: %s", payload)
	}
	if got := mustRecord(t, app, fixPlayerID).GetString("telegram_id"); got != "424242" {
		t.Fatalf("an unauthenticated link must not rebind the account, got %q", got)
	}
}

// TestAuthProvidersReportCanLink pins the per-provider view the Security
// tab renders: an enabled+configured provider is linkable, a disabled one
// the account has linked stays listed (for unlink) but is not linkable, and
// a provider that is neither never appears.
func TestAuthProvidersReportCanLink(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	enableGoogle(t, app)
	enableTelegramForLink(t, app)
	tokens := seedIdentityFixtures(t, app)
	linkGoogle(t, app, fixPlayerID)
	server := newTestServer(t, app)
	defer server.Close()

	status, payload, _ := categoryCall(t, http.MethodGet, server.URL+"/api/aerun/me/auth", "", tokens["player"], "")
	if status != http.StatusOK {
		t.Fatalf("expected 200 reading auth state, got %d: %s", status, payload)
	}
	views := providersByID(t, decodeAuthPayload(t, payload))

	google, ok := views[googleProviderName]
	if !ok {
		t.Fatalf("google must appear in the provider view, got %v", views)
	}
	if google["can_link"] != true || google["linked"] != true {
		t.Fatalf("linked+enabled google must be linked, got %v", google)
	}
	if google["can_unlink"] != true {
		t.Fatalf("google must be unlinkable while a password remains, got %v", google)
	}
	if views[telegramProviderID]["can_link"] != true {
		t.Fatalf("enabled telegram must be linkable, got %v", views[telegramProviderID])
	}
	if _, present := views["discord"]; present {
		t.Fatalf("a disabled, unlinked provider must not be listed, got %v", views["discord"])
	}

	// Disable Google: the linked row stays (so it can be unlinked) but no
	// longer offers a link action.
	users, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	users.OAuth2.Providers = nil
	users.OAuth2.Enabled = false
	if err := app.Save(users); err != nil {
		t.Fatal(err)
	}
	status, payload, _ = categoryCall(t, http.MethodGet, server.URL+"/api/aerun/me/auth", "", tokens["player"], "")
	if status != http.StatusOK {
		t.Fatalf("expected 200 reading auth state, got %d: %s", status, payload)
	}
	views = providersByID(t, decodeAuthPayload(t, payload))
	google, ok = views[googleProviderName]
	if !ok {
		t.Fatalf("a linked provider must stay listed after being disabled, got %v", views)
	}
	if google["linked"] != true || google["can_link"] != false {
		t.Fatalf("disabled google must stay linked but not linkable, got %v", google)
	}
}
