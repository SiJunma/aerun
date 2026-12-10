package pocketbase

// Tests for the design force (brief «Форс дизайна», §4) and the restricted
// mode (§5): the POST /api/aerun/settings/design-force endpoint, the
// default-change-clears-force rule in the generic settings write, the
// snapshot fields, and the restricted-mode resolve in
// resolveActiveDesignCard.
//
// The force endpoint is called WITHOUT an Idempotency-Key on purpose: the
// frontend calls it with a plain sendApi POST, so every call below proves
// the endpoint works with such a call.

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/pocketbase/pocketbase/tests"
)

// postDesignForce calls POST /api/aerun/settings/design-force with no
// idempotency header and decodes the response body.
func postDesignForce(t testing.TB, serverURL, token, body string) (int, map[string]any) {
	t.Helper()
	status, payload, _ := categoryCall(t, http.MethodPost, serverURL+"/api/aerun/settings/design-force", body, token, "")
	var resp map[string]any
	if err := json.Unmarshal(payload, &resp); err != nil {
		t.Fatalf("invalid design-force json: %v (%s)", err, payload)
	}
	return status, resp
}

// setDefaultDesignID stores defaultDesignId through the generic admin
// settings write.
func setDefaultDesignID(t testing.TB, serverURL, token, id, idemKey string) {
	t.Helper()
	status, body, _ := categoryCall(t, http.MethodPatch, serverURL+"/api/aerun/admin/settings",
		`{"defaultDesignId":"`+id+`"}`, token, idemKey)
	if status != http.StatusOK {
		t.Fatalf("set defaultDesignId=%q: %d: %s", id, status, body)
	}
}

// fetchSettingsSnapshot reads GET /api/aerun/settings as one actor and
// returns the settings map.
func fetchSettingsSnapshot(t testing.TB, serverURL, token string) map[string]any {
	t.Helper()
	status, body := getAerunAuthed(t, serverURL+"/api/aerun/settings", token)
	if status != http.StatusOK {
		t.Fatalf("GET /settings = %d: %s", status, body)
	}
	var resp struct {
		Settings map[string]any `json:"settings"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		t.Fatalf("invalid settings json: %v", err)
	}
	return resp.Settings
}

// userSettingsMap reads one account's stored users.settings.
func userSettingsMap(t testing.TB, app *tests.TestApp, userID string) map[string]any {
	t.Helper()
	rec, err := app.FindRecordById(usersCollectionName, userID)
	if err != nil {
		t.Fatalf("find user %s: %v", userID, err)
	}
	settings, err := decodeSettings(rec)
	if err != nil {
		t.Fatalf("decode user settings: %v", err)
	}
	return settings
}

// setUserSettingsKeys merges keys into one account's stored users.settings
// (the other keys are left exactly as they were).
func setUserSettingsKeys(t testing.TB, app *tests.TestApp, userID string, keys map[string]any) {
	t.Helper()
	rec, err := app.FindRecordById(usersCollectionName, userID)
	if err != nil {
		t.Fatalf("find user %s: %v", userID, err)
	}
	settings, err := decodeSettings(rec)
	if err != nil {
		t.Fatalf("decode user settings: %v", err)
	}
	for k, v := range keys {
		settings[k] = v
	}
	rec.Set("settings", settings)
	if err := app.Save(rec); err != nil {
		t.Fatalf("save user settings: %v", err)
	}
}

// TestDesignForceEnableRewritesOnlyDifferingThemes pins the enable rewrite:
// only members whose theme is set AND differs from the default are
// rewritten, to exactly the default; everyone else — no theme, or already
// on the default — is untouched, and every other settings key survives.
func TestDesignForceEnableRewritesOnlyDifferingThemes(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	setDefaultDesignID(t, ts.URL, tokens["root"], "dark", "test-idem-force-default-dark")
	setTestUserTheme(t, app, fixPlayerID, "light")
	setUserSettingsKeys(t, app, fixPendingID, map[string]any{"theme": "light", "language": "ru"})
	setTestUserTheme(t, app, fixModeratorID, "dark")

	status, resp := postDesignForce(t, ts.URL, tokens["root"], `{"enabled":true}`)
	if status != http.StatusOK {
		t.Fatalf("enable force = %d: %v", status, resp)
	}
	if resp["designForceEnabled"] != true {
		t.Fatalf("designForceEnabled = %v, want true", resp["designForceEnabled"])
	}
	if resp["designForceVersion"] != float64(1) {
		t.Fatalf("designForceVersion = %v, want 1", resp["designForceVersion"])
	}
	if resp["rewrittenCount"] != float64(2) {
		t.Fatalf("rewrittenCount = %v, want 2 (player + pending only)", resp["rewrittenCount"])
	}
	if resp["totalUsers"] != float64(identityFixtureCount()) {
		t.Fatalf("totalUsers = %v, want %d", resp["totalUsers"], identityFixtureCount())
	}

	if got := userSettingsMap(t, app, fixPlayerID)["theme"]; got != "dark" {
		t.Fatalf("player theme = %v, want dark", got)
	}
	pending := userSettingsMap(t, app, fixPendingID)
	if pending["theme"] != "dark" {
		t.Fatalf("pending theme = %v, want dark", pending["theme"])
	}
	if pending["language"] != "ru" {
		t.Fatalf("pending language = %v, want ru (other settings keys must survive)", pending["language"])
	}
	if got := userSettingsMap(t, app, fixModeratorID)["theme"]; got != "dark" {
		t.Fatalf("moderator theme = %v, want dark (already the default)", got)
	}
	if _, ok := userSettingsMap(t, app, fixRootID)["theme"]; ok {
		t.Fatalf("root must keep no theme key, got %v", userSettingsMap(t, app, fixRootID))
	}

	// The snapshot carries the new state for every reader.
	snap := fetchSettingsSnapshot(t, ts.URL, tokens["root"])
	if snap["designForceEnabled"] != true || snap["designForceVersion"] != float64(1) {
		t.Fatalf("snapshot force state = %v/%v, want true/1", snap["designForceEnabled"], snap["designForceVersion"])
	}
}

// TestDesignForceEnableNoopWhenAlreadyEnabled pins the no-op: enabling
// twice must NOT bump the version and must NOT rewrite anyone a second
// time — a member who picked a new theme after the first force keeps it
// until the force is cycled off and on again.
func TestDesignForceEnableNoopWhenAlreadyEnabled(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	setDefaultDesignID(t, ts.URL, tokens["root"], "dark", "test-idem-force-noop-default")
	setTestUserTheme(t, app, fixPlayerID, "light")

	status, resp := postDesignForce(t, ts.URL, tokens["root"], `{"enabled":true}`)
	if status != http.StatusOK || resp["designForceVersion"] != float64(1) || resp["rewrittenCount"] != float64(1) {
		t.Fatalf("first enable = %d: %v", status, resp)
	}

	// The member picks a different theme after the force.
	setTestUserTheme(t, app, fixPlayerID, "light")

	status, resp = postDesignForce(t, ts.URL, tokens["root"], `{"enabled":true}`)
	if status != http.StatusOK {
		t.Fatalf("second enable = %d: %v", status, resp)
	}
	if resp["designForceVersion"] != float64(1) {
		t.Fatalf("second enable: designForceVersion = %v, want 1 (no bump)", resp["designForceVersion"])
	}
	if resp["rewrittenCount"] != float64(0) {
		t.Fatalf("second enable: rewrittenCount = %v, want 0 (no second rewrite)", resp["rewrittenCount"])
	}
	if got := userSettingsMap(t, app, fixPlayerID)["theme"]; got != "light" {
		t.Fatalf("player theme = %v, want light (kept after the no-op)", got)
	}
}

// TestDesignForceEnableWithoutDefault pins the guard: with no default set
// there is nothing to force, so enable is a 400 and changes nothing.
func TestDesignForceEnableWithoutDefault(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	// The seed leaves default_design_id empty.
	status, resp := postDesignForce(t, ts.URL, tokens["root"], `{"enabled":true}`)
	if status != http.StatusBadRequest {
		t.Fatalf("enable without default = %d, want 400: %v", status, resp)
	}
	snap := fetchSettingsSnapshot(t, ts.URL, tokens["root"])
	if snap["designForceEnabled"] != false || snap["designForceVersion"] != float64(0) {
		t.Fatalf("snapshot force state = %v/%v, want false/0 after refused enable",
			snap["designForceEnabled"], snap["designForceVersion"])
	}
}

// TestDesignForceEnableRejectsInvalidDefault pins the validation: a default
// that does not resolve (unknown id, or a custom design that is inactive)
// refuses the enable; activating the design makes the same enable succeed.
func TestDesignForceEnableRejectsInvalidDefault(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	setDefaultDesignID(t, ts.URL, tokens["root"], "design-that-does-not-exist", "test-idem-force-default-ghost")
	status, _ := postDesignForce(t, ts.URL, tokens["root"], `{"enabled":true}`)
	if status != http.StatusBadRequest {
		t.Fatalf("enable with unknown default = %d, want 400", status)
	}

	id := createTestDesign(t, ts.URL, tokens["root"], "ForceTarget")
	// New designs are born inactive.
	setDefaultDesignID(t, ts.URL, tokens["root"], id, "test-idem-force-default-inactive")
	status, _ = postDesignForce(t, ts.URL, tokens["root"], `{"enabled":true}`)
	if status != http.StatusBadRequest {
		t.Fatalf("enable with inactive custom default = %d, want 400", status)
	}

	status, _, _ = categoryCall(t, http.MethodPatch, ts.URL+"/api/aerun/designs/"+id,
		`{"is_active":true}`, tokens["root"], "test-idem-force-activate-target")
	if status != http.StatusOK {
		t.Fatalf("activate design = %d", status)
	}
	status, resp := postDesignForce(t, ts.URL, tokens["root"], `{"enabled":true}`)
	if status != http.StatusOK {
		t.Fatalf("enable with active custom default = %d: %v", status, resp)
	}
	if resp["designForceEnabled"] != true || resp["designForceVersion"] != float64(1) {
		t.Fatalf("enable result = %v, want enabled true / version 1", resp)
	}
}

// TestDesignForceDisableKeepsVersion pins the disable: the flag clears, the
// version is preserved (it is the guests' ordering marker), and nobody is
// rewritten back.
func TestDesignForceDisableKeepsVersion(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	setDefaultDesignID(t, ts.URL, tokens["root"], "dark", "test-idem-force-disable-default")
	setTestUserTheme(t, app, fixPlayerID, "light")
	status, _ := postDesignForce(t, ts.URL, tokens["root"], `{"enabled":true}`)
	if status != http.StatusOK {
		t.Fatalf("enable = %d", status)
	}

	status, resp := postDesignForce(t, ts.URL, tokens["root"], `{"enabled":false}`)
	if status != http.StatusOK {
		t.Fatalf("disable = %d: %v", status, resp)
	}
	if resp["designForceEnabled"] != false {
		t.Fatalf("designForceEnabled = %v, want false", resp["designForceEnabled"])
	}
	if resp["designForceVersion"] != float64(1) {
		t.Fatalf("designForceVersion = %v, want 1 (preserved)", resp["designForceVersion"])
	}
	if resp["rewrittenCount"] != float64(0) {
		t.Fatalf("rewrittenCount = %v, want 0 (no reverse rewrite)", resp["rewrittenCount"])
	}
	if got := userSettingsMap(t, app, fixPlayerID)["theme"]; got != "dark" {
		t.Fatalf("player theme = %v, want dark (stays on the forced design)", got)
	}

	// Disabling again is a harmless no-op.
	status, resp = postDesignForce(t, ts.URL, tokens["root"], `{"enabled":false}`)
	if status != http.StatusOK || resp["designForceEnabled"] != false || resp["designForceVersion"] != float64(1) {
		t.Fatalf("second disable = %d: %v", status, resp)
	}
}

// TestDesignForceDefaultChangeClearsForce pins the server-side guarantee in
// the generic settings write: changing the default while a force is active
// clears the flag (the version is untouched); saving the SAME default value
// does not clear it.
func TestDesignForceDefaultChangeClearsForce(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	setDefaultDesignID(t, ts.URL, tokens["root"], "dark", "test-idem-force-clear-default-dark")
	status, _ := postDesignForce(t, ts.URL, tokens["root"], `{"enabled":true}`)
	if status != http.StatusOK {
		t.Fatalf("enable = %d", status)
	}

	// Saving the same default value must NOT clear the force.
	setDefaultDesignID(t, ts.URL, tokens["root"], "dark", "test-idem-force-clear-same")
	snap := fetchSettingsSnapshot(t, ts.URL, tokens["root"])
	if snap["designForceEnabled"] != true {
		t.Fatalf("same-value default save cleared the force: %v", snap["designForceEnabled"])
	}

	// Changing the default clears it, version preserved.
	setDefaultDesignID(t, ts.URL, tokens["root"], "light", "test-idem-force-clear-new")
	snap = fetchSettingsSnapshot(t, ts.URL, tokens["root"])
	if snap["designForceEnabled"] != false {
		t.Fatalf("default change must clear the force, got %v", snap["designForceEnabled"])
	}
	if snap["designForceVersion"] != float64(1) {
		t.Fatalf("designForceVersion = %v, want 1 (untouched by the clear)", snap["designForceVersion"])
	}
}

// TestDesignForceSnapshotAndGenericWriteBlocked pins both halves of the
// snapshot contract: a fresh forum reports false/0, and the force fields
// cannot be written through the generic admin settings write — only the
// force endpoint may change them.
func TestDesignForceSnapshotAndGenericWriteBlocked(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	snap := fetchSettingsSnapshot(t, ts.URL, tokens["root"])
	if snap["designForceEnabled"] != false {
		t.Fatalf("fresh snapshot designForceEnabled = %v, want false", snap["designForceEnabled"])
	}
	if snap["designForceVersion"] != float64(0) {
		t.Fatalf("fresh snapshot designForceVersion = %v, want 0", snap["designForceVersion"])
	}

	status, _, _ := categoryCall(t, http.MethodPatch, ts.URL+"/api/aerun/admin/settings",
		`{"designForceEnabled":true,"designForceVersion":5}`, tokens["root"], "test-idem-force-generic-write")
	if status != http.StatusOK {
		t.Fatalf("generic write = %d (unknown keys must be ignored, not refused)", status)
	}
	snap = fetchSettingsSnapshot(t, ts.URL, tokens["root"])
	if snap["designForceEnabled"] != false || snap["designForceVersion"] != float64(0) {
		t.Fatalf("generic write must not change force state, got %v/%v",
			snap["designForceEnabled"], snap["designForceVersion"])
	}
	row, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil {
		t.Fatalf("find forum_settings row: %v", err)
	}
	if row.GetBool("design_force_enabled") || row.GetInt("design_force_version") != 0 {
		t.Fatalf("row force state = %v/%v, want false/0",
			row.GetBool("design_force_enabled"), row.GetInt("design_force_version"))
	}
}

// TestDesignForceRequiresAdmin pins the permission: only an admin may call
// the force endpoint — guests get 401, authenticated non-admins 403.
func TestDesignForceRequiresAdmin(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	status, _ := postDesignForce(t, ts.URL, "", `{"enabled":true}`)
	if status != http.StatusUnauthorized {
		t.Fatalf("anonymous force call = %d, want 401", status)
	}
	status, _ = postDesignForce(t, ts.URL, tokens["player"], `{"enabled":true}`)
	if status != http.StatusForbidden {
		t.Fatalf("player force call = %d, want 403", status)
	}

	// A malformed body is a 400 for the admin, not a 500.
	status, _ = postDesignForce(t, ts.URL, tokens["root"], `{}`)
	if status != http.StatusBadRequest {
		t.Fatalf("force call without enabled = %d, want 400", status)
	}
}

// TestDesignForceRestrictedModeIgnoresMemberCustomTheme pins the no-choice
// mode in the snapshot resolve: while theme choice is forbidden
// (allowUserCustomDesign=false), a member's saved theme is ignored —
// custom or built-in alike — and the member resolves to the forum default;
// a default that IS a custom design keeps applying.
func TestDesignForceRestrictedModeIgnoresMemberCustomTheme(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	id := createTestDesign(t, ts.URL, tokens["root"], "RestrictedTheme")
	status, _, _ := categoryCall(t, http.MethodPatch, ts.URL+"/api/aerun/designs/"+id,
		`{"is_active":true}`, tokens["root"], "test-idem-restricted-activate")
	if status != http.StatusOK {
		t.Fatalf("activate design = %d", status)
	}
	setDefaultDesignID(t, ts.URL, tokens["root"], "dark", "test-idem-restricted-default")
	setTestUserTheme(t, app, fixPlayerID, id)

	// Restriction off: the member's custom theme applies.
	card := fetchSettingsActiveDesign(t, ts.URL, tokens["player"])
	if card["kind"] != "custom" || card["id"] != id {
		t.Fatalf("restriction off: activeDesign = %v, want the custom design %s", card, id)
	}

	// Restriction on: the same saved custom theme is ignored, the member
	// resolves to the forum default.
	status, _, _ = categoryCall(t, http.MethodPatch, ts.URL+"/api/aerun/admin/settings",
		`{"allowUserCustomDesign":false}`, tokens["root"], "test-idem-restricted-off")
	if status != http.StatusOK {
		t.Fatalf("disable custom choice = %d", status)
	}
	card = fetchSettingsActiveDesign(t, ts.URL, tokens["player"])
	if card["kind"] != "default" || card["key"] != "dark" {
		t.Fatalf("restriction on: activeDesign = %v, want the dark forum default", card)
	}

	// Theme choice is a master toggle: a saved BUILT-IN theme is ignored
	// too while choice is off — the member resolves to the forum default.
	setTestUserTheme(t, app, fixPlayerID, "light")
	card = fetchSettingsActiveDesign(t, ts.URL, tokens["player"])
	if card["kind"] != "default" || card["key"] != "dark" {
		t.Fatalf("restriction on, builtin theme: activeDesign = %v, want the dark forum default", card)
	}

	// The forum default itself is an admin-set design, not a member's
	// choice: a custom default keeps applying under the restriction.
	setDefaultDesignID(t, ts.URL, tokens["root"], id, "test-idem-restricted-default-custom")
	setTestUserTheme(t, app, fixPlayerID, id)
	card = fetchSettingsActiveDesign(t, ts.URL, tokens["player"])
	if card["kind"] != "custom" || card["id"] != id {
		t.Fatalf("restriction on, custom default: activeDesign = %v, want the custom design %s", card, id)
	}
	card = fetchSettingsActiveDesign(t, ts.URL, "")
	if card["kind"] != "custom" || card["id"] != id {
		t.Fatalf("restriction on, guest with custom default: activeDesign = %v, want the custom design %s", card, id)
	}
}
