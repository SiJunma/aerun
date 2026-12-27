package pocketbase

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// Sprint 1 gate matrix (PLAN_Gate_Pages_Whitelist_Leak).
//
// The predicate is the single point of the admission decision, so it is
// pinned directly first (no HTTP): caller x whitelist x maintenance. The
// route binding is pinned second, on a representative slice of the gated
// surface, because a handler that answers before the middleware runs
// would pass the unit test and leak in prod.

func gateSettings(whitelist, maintenance bool) forumSettings {
	return forumSettings{
		RegistrationEnabled: true,
		RequireApproval:     true,
		WhitelistMode:       whitelist,
		MaintenanceMode:     maintenance,
	}
}

func TestIsAdmittedMatrix(t *testing.T) {
	adminPerms := []auth.Permission{auth.PermViewForum}
	playerPerms := []auth.Permission{auth.PermViewForum}
	callers := map[string]AccessContext{
		"guest":   guestAccess(),
		"player":  {Role: auth.RolePlayer, Status: auth.StatusActive, Permissions: playerPerms},
		"pending": {Role: auth.RolePlayer, Status: auth.StatusPending, Permissions: playerPerms},
		"banned":  {Role: auth.RolePlayer, Status: auth.StatusBanned, Permissions: nil},
		"deleted": {Role: auth.RolePlayer, Status: auth.StatusDeleted, Permissions: nil},
		"admin":   {Role: auth.RoleRoot, Status: auth.StatusActive, Permissions: adminPerms},
		"mod":     {Role: auth.RoleModerator, Status: auth.StatusActive, Permissions: playerPerms},
	}
	// Unverified-but-active reads like active: verification gates writing,
	// never admission (the predicate must not read acc.Verified at all).
	cases := []struct {
		name        string
		whitelist   bool
		maintenance bool
		want        map[string]bool
	}{
		{"open forum", false, false, map[string]bool{
			"guest": true, "player": true, "pending": true, "banned": false, "deleted": false, "admin": true, "mod": true}},
		{"white wall", true, false, map[string]bool{
			"guest": false, "player": true, "pending": false, "banned": false, "deleted": false, "admin": true, "mod": true}},
		{"maintenance, wall off", false, true, map[string]bool{
			// Owner ruling 2026-12-10: the guest keeps spectating the public
			// part during maintenance without the wall; signed-in
			// non-admins (player/pending/mod) stay refused.
			"guest": true, "player": false, "pending": false, "banned": false, "deleted": false, "admin": true, "mod": false}},
		{"maintenance under the wall", true, true, map[string]bool{
			"guest": false, "player": false, "pending": false, "banned": false, "deleted": false, "admin": true, "mod": false}},
	}
	for _, tc := range cases {
		settings := gateSettings(tc.whitelist, tc.maintenance)
		for who, acc := range callers {
			if got := isAdmitted(acc, settings); got != tc.want[who] {
				t.Errorf("%s: %s admitted=%v, want %v", tc.name, who, got, tc.want[who])
			}
		}
	}
}

// setGateFlags flips the singleton gate switches for one scenario.
func setGateFlags(t *testing.T, app core.App, whitelist, maintenance, registration bool) {
	t.Helper()
	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		t.Fatalf("find forum_settings row: %v", err)
	}
	record.Set("whitelist_mode", whitelist)
	record.Set("maintenance_mode", maintenance)
	record.Set("registration_enabled", registration)
	if err := app.Save(record); err != nil {
		t.Fatalf("save gate flags: %v", err)
	}
}

// gatedGetPaths is the representative slice every matrix row walks: the
// leak inventory endpoints that must answer 403 gate_closed to a caller
// behind the wall rather than an empty 200.
var gatedGetPaths = []string{
	"/api/aerun/forum-index",
	"/api/aerun/forum-stats",
	"/api/aerun/settings",
	"/api/aerun/roles",
	"/api/aerun/smiles",
	"/api/aerun/reactions/catalog",
	"/api/aerun/designs",
	"/api/aerun/default-designs",
	"/api/aerun/categories",
	"/api/aerun/category-groups",
	"/api/aerun/users",
	"/api/aerun/topics",
	"/api/aerun/presence/online-users",
	"/api/aerun/presence/guests",
}

func expectGateClosed(t *testing.T, who, path string, status int, body []byte) {
	t.Helper()
	if status != http.StatusForbidden {
		t.Errorf("%s %s: status %d, want 403 gate_closed (body: %s)", who, path, status, body)
		return
	}
	var env struct {
		Data map[string]any `json:"data"`
	}
	if err := json.Unmarshal(body, &env); err != nil {
		t.Errorf("%s %s: undecodable error envelope: %v", who, path, err)
		return
	}
	if env.Data["gate_closed"] != true {
		t.Errorf("%s %s: error data missing gate_closed=true (got %v)", who, path, env.Data)
	}
}

func TestGateRoutesMatrix(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	rows := []struct {
		name        string
		whitelist   bool
		maintenance bool
		want        map[string]bool
	}{
		{"open", false, false, map[string]bool{"": true, "player": true, "pending": true, "banned": false, "root": true}},
		{"wall", true, false, map[string]bool{"": false, "player": true, "pending": false, "banned": false, "root": true}},
		{"maintenance", false, true, map[string]bool{"": true, "player": false, "pending": false, "banned": false, "root": true}},
	}
	for _, row := range rows {
		setGateFlags(t, app, row.whitelist, row.maintenance, true)
		for _, path := range gatedGetPaths {
			for who, admitted := range row.want {
				status, body := getAerunAuthed(t, ts.URL+path, tokens[who])
				if admitted {
					if status != http.StatusOK {
						t.Errorf("%s %s as %q: status %d, want 200 (body: %s)", row.name, path, who, status, body)
					}
					continue
				}
				expectGateClosed(t, fmt.Sprintf("%s %s as %q", row.name, path, who), path, status, body)
			}
		}
	}
}

// TestGateStatusDegradesBehindWall pins Sprint 1 step 3: /status stays a
// 200 health probe for everyone, but the presence payload only rides for
// an admitted caller.
func TestGateStatusDegradesBehindWall(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	for _, row := range []struct {
		name        string
		whitelist   bool
		maintenance bool
		actor       string
		wantPresent bool
	}{
		{"guest on open forum sees presence", false, false, "", true},
		{"guest behind the wall gets health only", true, false, "", false},
		{"pending behind the wall gets health only", true, false, "pending", false},
		{"player during maintenance gets health only", false, true, "player", false},
		{"admin during maintenance sees presence", false, true, "root", true},
	} {
		setGateFlags(t, app, row.whitelist, row.maintenance, true)
		status, body := getAerunAuthed(t, ts.URL+"/api/aerun/status", tokens[row.actor])
		if status != http.StatusOK {
			t.Fatalf("%s: /status must stay 200, got %d: %s", row.name, status, body)
		}
		var probe map[string]any
		if err := json.Unmarshal(body, &probe); err != nil {
			t.Fatalf("%s: undecodable /status: %v", row.name, err)
		}
		_, hasPresence := probe["presence"]
		if hasPresence != row.wantPresent {
			t.Errorf("%s: presence present=%v, want %v (body: %s)", row.name, hasPresence, row.wantPresent, body)
		}
		if probe["ok"] != true {
			t.Errorf("%s: health probe must carry ok=true (body: %s)", row.name, body)
		}
	}
}

// TestGateBootstrapAllowlist pins Sprint 1 step 4: /gate is the one
// bootstrap behind the wall, and its payload is a strict allowlist. The
// forbidden keys are asserted ABSENT, because a test that only checks the
// allowed ones would let the list grow back a headerHtml at a time.
func TestGateBootstrapAllowlist(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	setGateFlags(t, app, true, true, false)
	status, body := getAerunAuthed(t, ts.URL+"/api/aerun/gate", "")
	if status != http.StatusOK {
		t.Fatalf("GET /gate behind the wall: status %d, want 200 (body: %s)", status, body)
	}
	var gate map[string]any
	if err := json.Unmarshal(body, &gate); err != nil {
		t.Fatalf("undecodable /gate: %v", err)
	}
	for _, key := range []string{
		"forumName", "faviconUrl", "whitelistMode", "maintenanceMode",
		"registrationEnabled", "requireApproval", "showMaintenanceMessage",
		"maintenanceMessage", "gatePages", "authProviders",
	} {
		if _, ok := gate[key]; !ok {
			keys := make([]string, 0, len(gate))
			for k := range gate {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			t.Errorf("/gate must carry %q (body keys: %v)", key, keys)
		}
	}
	for _, key := range []string{
		"headerHtml", "customFooterHtml", "enableReputation", "enableDice",
		"enableReactions", "enableCharacters", "enableGameTopics",
		"maxCharsPerPost", "designForceEnabled", "defaultDesignId",
		"noAvatarAvatar", "guestAvatar", "pwaName", "pushEnabled",
		"googleClientId", "google_client_id", "google_client_secret",
	} {
		if _, ok := gate[key]; ok {
			t.Errorf("/gate must NOT carry %q - the payload is an allowlist, not the snapshot", key)
		}
	}
	if gate["whitelistMode"] != true || gate["maintenanceMode"] != true {
		t.Errorf("/gate must report the active wall+maintenance (got %v/%v)", gate["whitelistMode"], gate["maintenanceMode"])
	}
	if gate["registrationEnabled"] != false {
		t.Errorf("/gate registrationEnabled must be false under maintenance (got %v)", gate["registrationEnabled"])
	}
	if gp, ok := gate["gatePages"].(map[string]any); !ok || len(gp) != 0 {
		t.Errorf("/gate gatePages must be {} until Sprint 4 (got %v)", gate["gatePages"])
	}
	if ap, ok := gate["authProviders"].([]any); !ok || len(ap) != 0 {
		t.Errorf("/gate authProviders must be [] with no Google keys configured (got %v)", gate["authProviders"])
	}
}

// TestGateBlocksWritesBehindWall pins the write half of Sprint 1: presence
// beats, guest principals and visit telemetry record NOTHING for a caller
// the gate does not admit (the client also stays silent - decision 3).
func TestGateBlocksWritesBehindWall(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	setGateFlags(t, app, true, false, true)
	status, body, _ := categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/presence/heartbeat", "{\"guest_id\":\"gateprobe1\"}", tokens["pending"], "")
	if status != http.StatusForbidden {
		t.Errorf("pending heartbeat behind the wall: status %d, want 403 (body: %s)", status, body)
	}
	status, body, _ = categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/guest/principal", "", "", "gate-principal-probe")
	if status != http.StatusForbidden {
		t.Errorf("guest principal behind the wall: status %d, want 403 (body: %s)", status, body)
	}
	status, body, _ = categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/telemetry/visit", "{\"session_id\":\"gate-probe\"}", "", "")
	if status != http.StatusForbidden {
		t.Errorf("guest telemetry behind the wall: status %d, want 403 (body: %s)", status, body)
	}
}

// TestRegistrationClosedServerSide pins Sprint 1 step 5: with registration
// off or maintenance on, POST /auth/register refuses 403 instead of
// minting an account (the client hiding links was the only barrier).
func TestRegistrationClosedServerSide(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	payload := "{\"email\":\"newcomer@example.com\",\"password\":\"CorrectHorse1!\",\"nickname\":\"NewcomerOne\"}"
	expectClosed := func(name string) {
		status, body, _ := categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/auth/register", payload, "", "gate-reg-"+name)
		if status != http.StatusForbidden {
			t.Errorf("%s: register status %d, want 403 (body: %s)", name, status, body)
		}
	}

	setGateFlags(t, app, false, false, false)
	expectClosed("registration-off")
	setGateFlags(t, app, false, true, true)
	expectClosed("maintenance")

	setGateFlags(t, app, true, false, true)
	status, body, _ := categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/auth/register", payload, "", "gate-reg-open")
	if status != http.StatusCreated {
		t.Fatalf("register on open registration (wall up): status %d, want 201 (body: %s)", status, body)
	}
}

func TestMaintenanceUsesRoleOnly(t *testing.T) {
	for _, wall := range []bool{true, false} {
		for _, role := range []auth.Role{auth.RoleRoot, auth.RoleAdmin, auth.RoleModerator, "delegate"} {
			acc := AccessContext{Status: auth.StatusActive, Role: role, Permissions: []auth.Permission{auth.PermManageForum}}
			if got := isAdmitted(acc, forumSettings{MaintenanceMode: true, WhitelistMode: wall}); got != (role == auth.RoleRoot || role == auth.RoleAdmin) {
				t.Errorf("role %s wall %v: admitted %v", role, wall, got)
			}
			if !isAdmitted(acc, forumSettings{WhitelistMode: wall}) {
				t.Errorf("active %s blocked", role)
			}
		}
	}
}
