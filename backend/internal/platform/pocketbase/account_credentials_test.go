package pocketbase

// Account credential commands (GET /me/auth, PUT /me/password, PATCH /me/email
// and the provider unlink).
//
// The load-bearing test is TestUnlinkRefusesToRemoveTheLastMethod: without that
// guard, "unlink Google" on an account that only ever signed in with Google
// locks the member out of their own forum, and mail delivery — the usual way
// back — may be disabled on a deployment without it.

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/SiJunma/aerun/backend/internal/config"
)

// decodeAuthPayload reads the /me/auth response envelope.
//
// The payload is FLAT: the handler answers e.JSON with the map itself, not with an
// "auth" wrapper. Decoding through a nested struct silently yields zero values for
// every field, which turns these assertions into tautologies - has_password would
// read false for an account that certainly has one.
func decodeAuthPayload(t testing.TB, payload []byte) map[string]any {
	t.Helper()
	var out map[string]any
	if err := json.Unmarshal(payload, &out); err != nil {
		t.Fatalf("cannot decode auth payload %s: %v", payload, err)
	}
	return out
}
func enableGoogle(t testing.TB, app *tests.TestApp) {
	t.Helper()
	users, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	users.OAuth2.Enabled = true
	users.OAuth2.Providers = []core.OAuth2ProviderConfig{{
		Name:         googleProviderName,
		ClientId:     "test-client",
		ClientSecret: "test-secret",
	}}
	if err := app.Save(users); err != nil {
		t.Fatal(err)
	}
}

// linkGoogle creates the _externalAuths row PocketBase makes on a provider
// sign-in.
func linkGoogle(t testing.TB, app *tests.TestApp, userID string) {
	t.Helper()
	users, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	ea := core.NewExternalAuth(app)
	ea.SetCollectionRef(users.Id)
	ea.SetRecordRef(userID)
	ea.SetProvider(googleProviderName)
	ea.SetProviderId("google-subject-" + userID)
	if err := app.Save(ea); err != nil {
		t.Fatalf("failed to link google for %s: %v", userID, err)
	}
}

// restorePassword writes a known password hash back WITHOUT rotating the token
// key, so a test can move an account from password-less to password-bearing
// while continuing to authenticate with the token it already holds.
func restorePassword(t testing.TB, app *tests.TestApp, userID, hash string) {
	t.Helper()
	record := mustRecord(t, app, userID)
	record.SetRaw(core.FieldNamePassword, &core.PasswordFieldValue{Hash: hash})
	if err := app.Save(record); err != nil {
		t.Fatal(err)
	}
	if !accountHasPassword(mustRecord(t, app, userID)) {
		t.Fatal("restorePassword failed: the record still reports no password")
	}
}

// clearPassword removes the stored hash, reproducing an account that has only
// ever signed in through a provider.
//
// SetPassword("") is NOT usable, and neither is SetRaw: the field validator
// rejects a blank password on save ("password cannot be blank") because
// PocketBase treats the password column as always-present for an auth record.
// The column is written directly instead, which is the only way to reproduce
// the password-less state oauth_signin_recent.go documents as real — "an
// account that has only ever signed in through Google is stored by PocketBase
// with NO password at all".
func clearPassword(t testing.TB, app *tests.TestApp, userID string) {
	t.Helper()
	_, err := app.DB().NewQuery("UPDATE users SET password = '' WHERE id = {:id}").
		Bind(dbx.Params{"id": userID}).
		Execute()
	if err != nil {
		t.Fatal(err)
	}
	if accountHasPassword(mustRecord(t, app, userID)) {
		t.Fatal("clearPassword failed: the record still reports a password")
	}
}

// there is none. As in the handler, GetString is NOT usable here - see
// accountHasPassword.
func passwordHashOf(record *core.Record) string {
	pv, _ := record.GetRaw(core.FieldNamePassword).(*core.PasswordFieldValue)
	if pv == nil {
		return ""
	}
	return pv.Hash
}

func mustRecord(t testing.TB, app *tests.TestApp, id string) *core.Record {
	t.Helper()
	record, err := app.FindRecordById(usersCollectionName, id)
	if err != nil {
		t.Fatalf("user %s not found: %v", id, err)
	}
	return record
}

// passwordHashOf reads the stored hash for the leak assertion. As in the
// handler, GetString is NOT usable here — see accountHasPassword.
// TestCountMethodsIsPostRemoval is the unit-level statement of the rule: the
// figure is what would be LEFT, so the provider being removed never counts and
// a password or any other provider does.
func TestCountMethodsIsPostRemoval(t *testing.T) {
	google := []linkedProvider{{Provider: "google"}}

	if got := countMethods(false, google, "google"); got != 0 {
		t.Fatalf("a google-only account has 0 methods left after unlinking google, got %d", got)
	}
	if got := countMethods(true, google, "google"); got != 1 {
		t.Fatalf("a password survives the unlink, expected 1, got %d", got)
	}
	if got := countMethods(true, nil, "google"); got != 1 {
		t.Fatalf("an account with only a password keeps 1, got %d", got)
	}
	if got := countMethods(false, []linkedProvider{{Provider: "google"}, {Provider: "gitlab"}}, "google"); got != 1 {
		t.Fatalf("another provider survives the unlink, expected 1, got %d", got)
	}
}

// TestUnlinkRefusesToRemoveTheLastMethod is the end-to-end guard: a
// google-only account must be refused, and the refusal must delete nothing.
func TestUnlinkRefusesToRemoveTheLastMethod(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	enableGoogle(t, app)

	tokens := seedIdentityFixtures(t, app)
	// The hash is captured BEFORE it is cleared, so the later "now set a
	// password" step can restore the very same value without rotating tokens.
	seededPasswordHash := passwordHashOf(mustRecord(t, app, fixPlayerID))
	if seededPasswordHash == "" {
		t.Fatal("fixture precondition failed: the seeded account must have a password")
	}
	// A member who has never held a password — the importer gives one away
	// unseen, and a first Google sign-in does not create one at all.
	clearPassword(t, app, fixPlayerID)
	linkGoogle(t, app, fixPlayerID)

	server := newTestServer(t, app)
	defer server.Close()

	// Precondition: the account really has only one way in.
	status, payload, _ := categoryCall(t, http.MethodGet, server.URL+"/api/aerun/me/auth", "", tokens["player"], "")
	if status != http.StatusOK {
		t.Fatalf("expected 200 reading auth state, got %d: %s", status, payload)
	}
	state := decodeAuthPayload(t, payload)
	if state["has_password"].(bool) {
		t.Fatal("fixture precondition failed: the account must have no password")
	}

	status, payload, _ = categoryCall(t, http.MethodDelete,
		server.URL+"/api/aerun/me/auth/"+googleProviderName, "", tokens["player"], "test-idem-unlink-last")
	if status != http.StatusConflict {
		t.Fatalf("unlinking the only sign-in method must be refused with 409, got %d: %s", status, payload)
	}
	if !strings.Contains(string(payload), "only way to sign in") {
		t.Fatalf("the refusal must explain why, got %s", payload)
	}

	// Nothing was deleted.
	auths, err := app.FindAllExternalAuthsByRecord(mustRecord(t, app, fixPlayerID))
	if err != nil {
		t.Fatal(err)
	}
	if len(auths) != 1 {
		t.Fatalf("the linked provider must survive the refused unlink, found %d", len(auths))
	}

	// The same account may unlink once a password exists.
	//
	// The ORIGINAL seeded hash is copied back rather than a freshly generated
	// one, and never through SetPassword: that setter calls RefreshTokenKey(),
	// which invalidates the session token this test is still holding, so the
	// next request would fail as an anonymous caller instead of testing the
	// unlink. Reusing the seeded hash keeps both the password and the token.
	restorePassword(t, app, fixPlayerID, seededPasswordHash)

	status, payload, _ = categoryCall(t, http.MethodDelete,
		server.URL+"/api/aerun/me/auth/"+googleProviderName,
		`{"current_password":"`+testPassword+`"}`, tokens["player"], "test-idem-unlink-ok")
	if status != http.StatusOK {
		t.Fatalf("unlinking with a password set must succeed, got %d: %s", status, payload)
	}
	state = decodeAuthPayload(t, payload)
	if state["can_unlink_google"].(bool) {
		t.Fatal("can_unlink_google must be false once google is gone")
	}
	// `methods` decodes as []any, so it is read element-wise rather than
	// asserted to []string.
	methods, _ := state["methods"].([]any)
	if len(methods) != 1 || methods[0] != "password" {
		t.Fatalf("expected only the password method to remain, got %v", state["methods"])
	}
}

// TestChangePasswordRequiresOwnership proves a session token alone is not
// enough to take the account over, and that the happy path works.
func TestChangePasswordRequiresOwnership(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	// A wrong current password is refused.
	status, payload, _ := categoryCall(t, http.MethodPut, server.URL+"/api/aerun/me/password",
		`{"current_password":"wrong","new_password":"BrandNewPass1!","new_password_confirm":"BrandNewPass1!"}`,
		tokens["player"], "test-idem-pw-wrong")
	if status != http.StatusForbidden {
		t.Fatalf("a wrong current password must be refused with 403, got %d: %s", status, payload)
	}
	// The stored password is untouched by the refused attempt.
	if !mustRecord(t, app, fixPlayerID).ValidatePassword(testPassword) {
		t.Fatal("the original password must survive a refused change")
	}

	// A correct one succeeds and takes effect.
	const next = "BrandNewPass1!"
	status, payload, _ = categoryCall(t, http.MethodPut, server.URL+"/api/aerun/me/password",
		`{"current_password":"`+testPassword+`","new_password":"`+next+`","new_password_confirm":"`+next+`"}`,
		tokens["player"], "test-idem-pw-ok")
	if status != http.StatusOK {
		t.Fatalf("expected 200 changing the password, got %d: %s", status, payload)
	}
	if !mustRecord(t, app, fixPlayerID).ValidatePassword(next) {
		t.Fatal("the new password must be the one that verifies")
	}
	if mustRecord(t, app, fixPlayerID).ValidatePassword(testPassword) {
		t.Fatal("the old password must no longer verify")
	}
}

// TestChangeEmailRules covers the validation and the conflict mapping.
func TestChangeEmailRules(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	// A malformed address is a validation error, not a server fault.
	status, payload, _ := categoryCall(t, http.MethodPatch, server.URL+"/api/aerun/me/email",
		`{"email":"not-an-address","current_password":"`+testPassword+`"}`,
		tokens["player"], "test-idem-email-bad")
	if status != http.StatusBadRequest {
		t.Fatalf("a malformed email must be 400, got %d: %s", status, payload)
	}

	// Taking another member's address is a conflict.
	status, payload, _ = categoryCall(t, http.MethodPatch, server.URL+"/api/aerun/me/email",
		`{"email":"root@example.com","current_password":"`+testPassword+`"}`,
		tokens["player"], "test-idem-email-taken")
	if status != http.StatusConflict {
		t.Fatalf("an email already in use must be 409, got %d: %s", status, payload)
	}
	// The wording is the client mapper's contract: auth-errors.js recognises
	// "already registered" and shows the translated text for it.
	if !strings.Contains(string(payload), "already registered") {
		t.Fatalf("the conflict must name the taken address in the mapper's words: %s", payload)
	}

	// Without the current password nothing changes.
	status, payload, _ = categoryCall(t, http.MethodPatch, server.URL+"/api/aerun/me/email",
		`{"email":"player-new@example.com"}`, tokens["player"], "test-idem-email-nopw")
	if status != http.StatusForbidden {
		t.Fatalf("changing the email without proof must be 403, got %d: %s", status, payload)
	}
	if mustRecord(t, app, fixPlayerID).Email() != "player@example.com" {
		t.Fatal("the refused email change must not have been applied")
	}

	// The happy path with mail off moves it at once and keeps the verified
	// flag: no letter can ever arrive, so resetting the flag would strand the
	// account unverified forever. (With mail on the same request sends a
	// confirmation letter instead — see TestChangeEmailWithMailSendsConfirmation.)
	status, payload, _ = categoryCall(t, http.MethodPatch, server.URL+"/api/aerun/me/email",
		`{"email":"Player-New@Example.com ","current_password":"`+testPassword+`"}`,
		tokens["player"], "test-idem-email-ok")
	if status != http.StatusOK {
		t.Fatalf("expected 200 changing the email, got %d: %s", status, payload)
	}
	record := mustRecord(t, app, fixPlayerID)
	if record.Email() != "player-new@example.com" {
		t.Fatalf("the email must be trimmed and lower-cased, got %q", record.Email())
	}
	if !record.Verified() {
		t.Fatal("the verified flag must survive an email change while mail is disabled")
	}
}

// newMailOnTestServer builds a mail-on test app: Aerun routes without the
// hard-disable guard, the auth templates installed, the email-change confirm
// hook bound, and SMTP reported on.
func newMailOnTestServer(t *testing.T) (*tests.TestApp, *httptest.Server, map[string]string) {
	t.Helper()
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)

	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		se.Router.BindFunc(assignRequestID)
		registerRoutes(se, testAerunConfig())
		return se.Next()
	})
	tokens := seedIdentityFixtures(t, app)
	if err := configureAuthTemplates(app, config.Config{PublicURL: "http://127.0.0.1:8090"}); err != nil {
		t.Fatal(err)
	}
	registerAuthMailHooks(app)
	registerEmailChangeConfirmHook(app)
	settings := app.Settings()
	settings.SMTP.Enabled = true
	if err := app.Save(settings); err != nil {
		t.Fatalf("failed to enable SMTP settings: %v", err)
	}

	server := newTestServer(t, app)
	t.Cleanup(server.Close)
	return app, server, tokens
}

// TestChangeEmailWithMailSendsConfirmation proves the mail-on branch: the
// request sends PocketBase's confirm-email-change letter to the NEW address
// and leaves the login address untouched until the member confirms it with
// the link and the current password.
func TestChangeEmailWithMailSendsConfirmation(t *testing.T) {
	app, server, tokens := newMailOnTestServer(t)

	app.TestMailer.Reset()
	status, payload, _ := categoryCall(t, http.MethodPatch, server.URL+"/api/aerun/me/email",
		`{"email":"player-new@example.com","current_password":"`+testPassword+`"}`,
		tokens["player"], "test-idem-email-mail-on")
	if status != http.StatusOK {
		t.Fatalf("expected 200 requesting the email change, got %d: %s", status, payload)
	}
	if app.TestMailer.TotalSend() != 1 {
		t.Fatalf("expected 1 confirmation email, got %d", app.TestMailer.TotalSend())
	}
	msg := app.TestMailer.LastMessage()
	if len(msg.To) != 1 || msg.To[0].Address != "player-new@example.com" {
		t.Fatalf("the confirmation must go to the new address, got %+v", msg.To)
	}
	for _, marker := range []string{"Confirm your new email address", "player-new@example.com", "/auth/confirm-email-change/"} {
		if !strings.Contains(msg.HTML, marker) {
			t.Errorf("confirmation HTML missing marker %q", marker)
		}
	}

	// The login address stays put until the confirmation lands.
	state := decodeAuthPayload(t, payload)
	if pending, _ := state["email_change_pending"].(bool); !pending {
		t.Fatalf("the response must report the change as pending: %s", payload)
	}
	if pendingEmail, _ := state["pending_email"].(string); pendingEmail != "player-new@example.com" {
		t.Fatalf("the response must name the pending address, got %v: %s", state["pending_email"], payload)
	}
	record := mustRecord(t, app, fixPlayerID)
	if record.Email() != "player@example.com" {
		t.Fatalf("the email must not move before confirmation, got %q", record.Email())
	}
	if record.GetString("pending_email") != "player-new@example.com" {
		t.Fatalf("the record must store the pending address, got %q", record.GetString("pending_email"))
	}

	// The round trip: the link in the letter, confirmed with the current
	// password, applies the address and marks it verified.
	m := regexp.MustCompile(`/auth/confirm-email-change/([^"]+)`).FindStringSubmatch(msg.HTML)
	if len(m) != 2 {
		t.Fatal("the confirmation letter must carry a confirm link")
	}
	status, payload, _ = categoryCall(t, http.MethodPost, server.URL+"/api/collections/users/confirm-email-change",
		`{"token":"`+m[1]+`","password":"`+testPassword+`"}`, "", "")
	if status != http.StatusNoContent {
		t.Fatalf("expected 204 confirming the email change, got %d: %s", status, payload)
	}
	record = mustRecord(t, app, fixPlayerID)
	if record.Email() != "player-new@example.com" {
		t.Fatalf("the confirmed email must be applied, got %q", record.Email())
	}
	if !record.Verified() {
		t.Fatal("the confirmed address must be verified")
	}
	if record.GetString("pending_email") != "" {
		t.Fatalf("the confirm hook must clear the pending address, got %q", record.GetString("pending_email"))
	}
}

// TestResendEmailChange proves the banner's Resend button: it re-sends the
// confirmation letter for the stored pending address, answers 503 while mail
// is off, and reports nothing to send once the change is confirmed.
func TestResendEmailChange(t *testing.T) {
	app, server, tokens := newMailOnTestServer(t)

	app.TestMailer.Reset()
	status, _, _ := categoryCall(t, http.MethodPatch, server.URL+"/api/aerun/me/email",
		`{"email":"player-new@example.com","current_password":"`+testPassword+`"}`,
		tokens["player"], "test-idem-email-resend")
	if status != http.StatusOK {
		t.Fatalf("expected 200 requesting the email change, got %d", status)
	}

	status, payload, _ := categoryCall(t, http.MethodPost, server.URL+"/api/aerun/me/email/resend",
		`{}`, tokens["player"], "test-idem-email-resend-1")
	if status != http.StatusOK {
		t.Fatalf("expected 200 resending the confirmation, got %d: %s", status, payload)
	}
	state := decodeAuthPayload(t, payload)
	if sent, _ := state["mail_sent"].(bool); !sent {
		t.Fatalf("the resend must report mail_sent, got: %s", payload)
	}
	if app.TestMailer.TotalSend() != 2 {
		t.Fatalf("expected a second confirmation email, got %d", app.TestMailer.TotalSend())
	}

	// Mail off after the request: the resend refuses with 503, not a silent
	// success.
	settings := app.Settings()
	settings.SMTP.Enabled = false
	if err := app.Save(settings); err != nil {
		t.Fatalf("failed to disable SMTP settings: %v", err)
	}
	status, payload, _ = categoryCall(t, http.MethodPost, server.URL+"/api/aerun/me/email/resend",
		`{}`, tokens["player"], "test-idem-email-resend-2")
	if status != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 resending with mail off, got %d: %s", status, payload)
	}
	state = decodeAuthPayload(t, payload)
	if sent, _ := state["mail_sent"].(bool); sent {
		t.Fatalf("the resend must not report mail_sent with mail off: %s", payload)
	}
	if app.TestMailer.TotalSend() != 2 {
		t.Fatalf("no letter may leave with mail off, got %d", app.TestMailer.TotalSend())
	}
	settings.SMTP.Enabled = true
	if err := app.Save(settings); err != nil {
		t.Fatalf("failed to re-enable SMTP settings: %v", err)
	}

	// Confirm the change, then the resend has nothing left to send.
	msg := app.TestMailer.LastMessage()
	m := regexp.MustCompile(`/auth/confirm-email-change/([^"]+)`).FindStringSubmatch(msg.HTML)
	if len(m) != 2 {
		t.Fatal("the confirmation letter must carry a confirm link")
	}
	status, _, _ = categoryCall(t, http.MethodPost, server.URL+"/api/collections/users/confirm-email-change",
		`{"token":"`+m[1]+`","password":"`+testPassword+`"}`, "", "")
	if status != http.StatusNoContent {
		t.Fatalf("expected 204 confirming the email change, got %d", status)
	}
	// The confirm rotates the record's token key, so the pre-confirm session
	// is dead — the member signs in again with the new address, the same
	// flow the confirm page sends them to. Mint the fresh session token.
	freshToken, err := mustRecord(t, app, fixPlayerID).NewAuthToken()
	if err != nil {
		t.Fatalf("failed to mint a fresh auth token: %v", err)
	}
	status, payload, _ = categoryCall(t, http.MethodPost, server.URL+"/api/aerun/me/email/resend",
		`{}`, freshToken, "test-idem-email-resend-3")
	if status != http.StatusOK {
		t.Fatalf("expected 200 resending with nothing pending, got %d: %s", status, payload)
	}
	state = decodeAuthPayload(t, payload)
	if pending, _ := state["pending"].(bool); pending {
		t.Fatalf("the resend must report nothing pending after the confirm: %s", payload)
	}
	if app.TestMailer.TotalSend() != 2 {
		t.Fatalf("no letter may leave after the confirm, got %d", app.TestMailer.TotalSend())
	}
}

// TestAuthStateNeverLeaksTheHash pins the one thing this endpoint must not do.
func TestAuthStateNeverLeaksTheHash(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	status, payload, _ := categoryCall(t, http.MethodGet, server.URL+"/api/aerun/me/auth", "", tokens["player"], "")
	if status != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", status, payload)
	}
	hash := passwordHashOf(mustRecord(t, app, fixPlayerID))
	if hash == "" {
		t.Fatal("fixture precondition failed: the account must have a password hash")
	}
	if strings.Contains(string(payload), hash) || strings.Contains(string(payload), "$2a$") {
		t.Fatalf("the password hash must never appear in the response: %s", payload)
	}
	if !strings.Contains(string(payload), `"has_password":true`) {
		t.Fatalf("has_password must report the stored password as present: %s", payload)
	}
}

// TestAuthStateRequiresAuthentication keeps the endpoint off the guest path.
func TestAuthStateRequiresAuthentication(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	_ = seedIdentityFixtures(t, app)

	server := newTestServer(t, app)
	defer server.Close()

	status, payload, _ := categoryCall(t, http.MethodGet, server.URL+"/api/aerun/me/auth", "", "", "")
	if status == http.StatusOK {
		t.Fatalf("a guest must not read credential state, got 200: %s", payload)
	}
}

// TestAuthPayloadReportsLiveMailState pins the field the Security tab's
// forgot-password disclosure branches on.
//
// `mail_enabled` must (a) be present as a boolean even when mail is off, so
// the UI can branch rather than fall back to a guess, and (b) follow the LIVE
// SMTP settings — flipping settings.SMTP.Enabled without any restart must
// flip the reported value, otherwise the field is a snapshot of boot time and
// the tab can promise a link a relabeled deployment will never send (or hide
// a working one behind the old "this server does not send mail" notice).
func TestAuthPayloadReportsLiveMailState(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	readMailState := func() (bool, string) {
		t.Helper()
		status, payload, _ := categoryCall(t, http.MethodGet, server.URL+"/api/aerun/me/auth", "", tokens["player"], "")
		if status != http.StatusOK {
			t.Fatalf("expected 200 reading auth state, got %d: %s", status, payload)
		}
		state := decodeAuthPayload(t, payload)
		got, ok := state["mail_enabled"].(bool)
		if !ok {
			t.Fatalf("mail_enabled must be a present boolean, got %v (%s)", state["mail_enabled"], payload)
		}
		return got, string(payload)
	}

	// Baseline: the test app never configures a relay, so the honest answer is
	// false — a hardcoded `true` here would be the exact bug being pinned.
	if got, payload := readMailState(); got {
		t.Fatalf("mail_enabled must be false while SMTP is off: %s", payload)
	}

	settings := app.Settings()
	settings.SMTP.Enabled = true
	if err := app.Save(settings); err != nil {
		t.Fatalf("failed to enable SMTP settings: %v", err)
	}
	if got, payload := readMailState(); !got {
		t.Fatalf("mail_enabled must follow the live SMTP settings: %s", payload)
	}
}
