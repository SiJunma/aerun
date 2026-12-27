package pocketbase

// admin_users_rank_test.go pins the owner's authority ruling for the
// DESTRUCTIVE account actions — ban/unban (status writes) and soft-delete —
// on both the single and the bulk /admin/users endpoints:
//
//	the target must rank STRICTLY below the actor, and the chief admin
//	(root) is untouchable as a target: not for an admin, not even for root
//	itself. The role changes hands only through the transfer procedure.
//
// A refusal on a bulk target is a per-item "forbidden" that does not abort
// the other targets (§9.5 of SPEC_BULK_USER_MANAGEMENT.md).

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// bulkAdminPeerTargetID is a second admin account created inline so the
// "strictly lower only" rule can be probed against an EQUAL rank.
const bulkAdminPeerTargetID = "userbulkadmin01"

func TestAdminSingleUserRequiresActionPermission(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	seedIdentityFixtures(t, app)
	token := createTestUser(t, app, bulkAdminPeerTargetID, "admin@example.com", "Admin", auth.RoleAdmin, auth.StatusActive)
	admin, err := findRoleRecord(app, "admin")
	if err != nil {
		t.Fatal(err)
	}
	admin.Set("permissions", []string{"approve_users"})
	if err := app.Save(admin); err != nil {
		t.Fatal(err)
	}
	ts := newTestServer(t, app)
	defer ts.Close()
	for _, tc := range []struct{ name, method, body string }{
		{"role", http.MethodPatch, `{"role":"spectator"}`},
		{"ban", http.MethodPatch, `{"status":"banned"}`},
		{"mixed", http.MethodPatch, `{"role":"moderator","status":"active"}`},
		{"delete", http.MethodDelete, `{}`},
	} {
		status, _, _ := categoryCall(t, tc.method, ts.URL+"/api/aerun/admin/users/"+fixPlayerID, tc.body, token, "single-denied-"+tc.name)
		if status != http.StatusForbidden {
			t.Errorf("%s with approve_users alone: got %d, want 403", tc.name, status)
		}
	}
	player, err := app.FindRecordById(usersCollectionName, fixPlayerID)
	if err != nil || player.GetString("role") != "player" || player.GetString("status") != "active" || isUserDeleted(player) {
		t.Fatal("a denied update changed the account")
	}
}

func TestAdminActionPermissions(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	token := seedIdentityFixtures(t, app)["moderator"]
	role, err := findRoleRecord(app, "moderator")
	if err != nil {
		t.Fatal(err)
	}
	ts := newTestServer(t, app)
	defer ts.Close()
	set := func(keys ...string) {
		t.Helper()
		role.Set("permissions", keys)
		if err := app.Save(role); err != nil {
			t.Fatal(err)
		}
	}
	seq := 0
	check := func(method, path, body string, want int) {
		t.Helper()
		seq++
		status, _ := doJSON(t, ts.URL, method, "/api/aerun/"+path, token, fmt.Sprint("admin-action-", seq), body)
		if status != want {
			t.Errorf("%s %s: got %d, want %d", method, path, status, want)
		}
	}
	const pending = "admin/users/" + fixPendingID
	set()
	check("PATCH", pending, `{"status":"active"}`, 403)
	check("PATCH", "admin/users/"+fixBannedID, `{"status":"active"}`, 403)
	check("PATCH", "admin/settings", `{"headerHtml":"header"}`, 403)
	check("PUT", "admin/settings", `{"topicsPerPage":25}`, 403)
	check("PUT", "admin/settings/favicon", "", 403)
	check("GET", "admin/email-templates", "", 403)
	check("PUT", "admin/email-templates", "{}", 403)
	check("POST", "admin/email-templates/test", "{}", 403)
	check("POST", "settings/design-force", `{"enabled":false}`, 403)
	set("manage_forum")
	check("PATCH", "admin/settings", `{"topicsPerPage":25}`, 200)
	check("GET", "admin/email-templates", "", 200)
	check("POST", "settings/design-force", `{"enabled":false}`, 403)
	set("manage_designs")
	check("POST", "settings/design-force", `{"enabled":false}`, 200)
	check("PATCH", "admin/settings", `{"headerHtml":"header"}`, 403)
	set("manage_economy")
	check("PATCH", "admin/settings", `{"enableEconomy":true}`, 200)
	check("PATCH", "admin/settings", `{"enableEconomy":true,"headerHtml":"header"}`, 403)
	set("approve_users")
	check("DELETE", pending, `{"delete_posts":true}`, 403)
	check("DELETE", pending+"?delete_posts=1", "", 403)
	check("PATCH", pending, `{"status":"active"}`, 200)
	check("DELETE", pending, "{}", 403)
	check("PATCH", "admin/users/"+fixPlayerID, `{"status":"banned"}`, 403)
	createTestUser(t, app, "pendingreview01", "pending2@example.com", "Second", auth.RolePlayer, auth.StatusPending)
	check("DELETE", "admin/users/pendingreview01", `{"delete_posts":false}`, 200)
	createTestUser(t, app, "pendingreview02", "pending3@example.com", "Third", auth.RolePlayer, auth.StatusPending)
	bulk := `{"ids":["pendingreview02","` + fixBannedID + `"],"status":"active"}`
	code, result := doJSON(t, ts.URL, "PATCH", "/api/aerun/admin/users/bulk", token, "bulk-approve-only", bulk)
	if code != 200 || result["succeeded"] != float64(1) {
		t.Fatalf("approval must not unban in a mixed batch: %d %v", code, result)
	}
	set("ban_users")
	createTestUser(t, app, "pendingreview03", "pending4@example.com", "Fourth", auth.RolePlayer, auth.StatusPending)
	check("PATCH", "admin/users/pendingreview03", `{"status":"active"}`, 403)
	check("PATCH", "admin/users/"+fixPlayerID, `{"status":"banned"}`, 200)
	check("PATCH", "admin/users/"+fixPlayerID, `{"status":"active"}`, 200)
	set("approve_users", "ban_users", "delete_users")
	check("PATCH", "admin/users/"+fixPlayerID, `{"status":"pending"}`, 400)
}

// TestAdminBulkRankGuard pins the ruling on PATCH/DELETE /admin/users/bulk.
func TestAdminBulkRankGuard(t *testing.T) {
	cases := []struct {
		name          string
		actor         string
		method        string
		body          string
		expectStatus  int
		expectContent []string
	}{
		{
			name:          "admin bulk-bans root — the chief admin is untouchable",
			actor:         "admin",
			method:        http.MethodPatch,
			body:          `{"ids":["` + fixRootID + `"],"status":"banned"}`,
			expectStatus:  http.StatusOK,
			expectContent: []string{`"processed":1`, `"succeeded":0`, `"code":"forbidden"`},
		},
		{
			name:          "admin bulk-bans a peer admin — strictly lower only",
			actor:         "admin",
			method:        http.MethodPatch,
			body:          `{"ids":["` + bulkAdminPeerTargetID + `"],"status":"banned"}`,
			expectStatus:  http.StatusOK,
			expectContent: []string{`"processed":1`, `"succeeded":0`, `"code":"forbidden"`},
		},
		{
			name:          "admin bulk-deletes root — untouchable for delete too",
			actor:         "admin",
			method:        http.MethodDelete,
			body:          `{"ids":["` + fixRootID + `"]}`,
			expectStatus:  http.StatusOK,
			expectContent: []string{`"processed":1`, `"succeeded":0`, `"code":"forbidden"`},
		},
		{
			name:          "admin bulk-deletes a peer admin — refused",
			actor:         "admin",
			method:        http.MethodDelete,
			body:          `{"ids":["` + bulkAdminPeerTargetID + `"]}`,
			expectStatus:  http.StatusOK,
			expectContent: []string{`"processed":1`, `"succeeded":0`, `"code":"forbidden"`},
		},
		{
			name:          "root bulk-bans a moderator — strictly below, allowed",
			actor:         "root",
			method:        http.MethodPatch,
			body:          `{"ids":["` + fixModeratorID + `"],"status":"banned"}`,
			expectStatus:  http.StatusOK,
			expectContent: []string{`"processed":1`, `"succeeded":1`},
		},
		{
			name:          "root bulk-deletes a moderator — allowed",
			actor:         "root",
			method:        http.MethodDelete,
			body:          `{"ids":["` + fixModeratorID + `"]}`,
			expectStatus:  http.StatusOK,
			expectContent: []string{`"processed":1`, `"succeeded":1`},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			scenario := tests.ApiScenario{
				Name:            tc.name,
				Method:          tc.method,
				URL:             "/api/aerun/admin/users/bulk",
				Body:            strings.NewReader(tc.body),
				TestAppFactory:  newAerunTestApp,
				ExpectedStatus:  tc.expectStatus,
				ExpectedContent: tc.expectContent,
			}
			scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
				headers := map[string]string{}
				tokens := seedIdentityFixtures(t, app)
				// The admin ACTOR is not in the standard fixture matrix; the
				// peer-admin TARGET is created for every case that names it.
				headers["Authorization"] = createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)
				createTestUser(t, app, bulkAdminPeerTargetID, "admin2@example.com", "AdminTwo", auth.RoleAdmin, auth.StatusActive)
				if tc.actor == "root" {
					headers["Authorization"] = tokens["root"]
				}
				headers["Idempotency-Key"] = "bulk-rank-guard-" + idempotencyKeyFromName(tc.name)
				scenario.Headers = headers
			}
			scenario.Test(t)
		})
	}
}

// TestAdminUserTargetAuthority pins the same ruling on the SINGLE
// /admin/users/{id} endpoints: an admin can neither ban nor delete the chief
// admin, and nobody can ban or delete their own account through the panel.
func TestAdminUserTargetAuthority(t *testing.T) {
	cases := []struct {
		name         string
		actor        string
		method       string
		targetID     string
		body         string
		expectStatus int
		content      string
	}{
		{
			name:         "admin cannot ban root via single PATCH",
			actor:        "admin",
			method:       http.MethodPatch,
			targetID:     fixRootID,
			body:         `{"status":"banned"}`,
			expectStatus: http.StatusForbidden,
			content:      "chief admin account cannot be banned",
		},
		{
			name:         "admin cannot delete root via single DELETE",
			actor:        "admin",
			method:       http.MethodDelete,
			targetID:     fixRootID,
			body:         ``,
			expectStatus: http.StatusForbidden,
			content:      "chief admin account cannot be banned",
		},
		{
			name:         "admin cannot ban own account via single PATCH",
			actor:        "admin",
			method:       http.MethodPatch,
			targetID:     fixAdminID,
			body:         `{"status":"banned"}`,
			expectStatus: http.StatusForbidden,
			content:      "cannot ban or unban your own account",
		},
		{
			name:         "admin cannot delete own account via single DELETE",
			actor:        "admin",
			method:       http.MethodDelete,
			targetID:     fixAdminID,
			body:         ``,
			expectStatus: http.StatusForbidden,
			content:      "cannot delete your own account",
		},
		{
			name:         "root cannot ban own account via single PATCH",
			actor:        "root",
			method:       http.MethodPatch,
			targetID:     fixRootID,
			body:         `{"status":"banned"}`,
			expectStatus: http.StatusForbidden,
			content:      "cannot ban or unban your own account",
		},
		{
			name:         "root cannot delete own account via single DELETE",
			actor:        "root",
			method:       http.MethodDelete,
			targetID:     fixRootID,
			body:         ``,
			expectStatus: http.StatusForbidden,
			content:      "cannot delete your own account",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			scenario := tests.ApiScenario{
				Name:           tc.name,
				Method:         tc.method,
				URL:            "/api/aerun/admin/users/" + tc.targetID,
				Body:           strings.NewReader(tc.body),
				TestAppFactory: newAerunTestApp,
				ExpectedStatus: tc.expectStatus,
				ExpectedContent: func() []string {
					if tc.content == "" {
						return nil
					}
					return []string{tc.content}
				}(),
			}
			scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
				headers := map[string]string{}
				tokens := seedIdentityFixtures(t, app)
				headers["Authorization"] = createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)
				if tc.actor == "root" {
					headers["Authorization"] = tokens["root"]
				}
				headers["Idempotency-Key"] = "single-rank-guard-" + idempotencyKeyFromName(tc.name)
				scenario.Headers = headers
			}
			scenario.Test(t)
		})
	}
}

// idempotencyKeyFromName turns a subtest name into a header-safe
// Idempotency-Key: only [A-Za-z0-9_.:-] is allowed, everything else
// (em dashes, commas) collapses to a dash.
func idempotencyKeyFromName(name string) string {
	return strings.Map(func(r rune) rune {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9',
			r == '_', r == '.', r == ':', r == '-':
			return r
		}
		return '-'
	}, strings.ReplaceAll(name, " ", "-"))
}

func TestUserTabAndUploadPermissions(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	seedIdentityFixtures(t, app)
	mustCreateRole(t, app, "delegate", []auth.Permission{auth.PermDeleteUsers})
	token := createTestUser(t, app, "tabdelegate0001", "tab@example.com", "Delegate", "delegate", auth.StatusActive)
	ts := newTestServer(t, app)
	defer ts.Close()
	role, err := findRoleRecord(app, "delegate")
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"delete_users", "approve_users", "change_roles", "ban_users", "manage_forum", "view_forum"} {
		role.Set("permissions", []string{key})
		if err := app.Save(role); err != nil {
			t.Fatal(err)
		}
		want := 200
		if key == "manage_forum" || key == "view_forum" {
			want = 403
		}
		for method, url := range map[string]string{"GET": "admin/users", "POST": "admin/users/content-counts"} {
			body := ""
			if method == "POST" {
				body = `{"ids":["` + fixPlayerID + `"]}`
			}
			if code, _ := doJSON(t, ts.URL, method, "/api/aerun/"+url, token, key+method, body); code != want {
				t.Errorf("%s %s: got %d want %d", key, url, code, want)
			}
		}
		for _, url := range []string{"favicon", "spinner", "navbar-logo", "placeholder/no-avatar", "gate-image", "pwa-icon/192"} {
			code, _ := doJSON(t, ts.URL, "PUT", "/api/aerun/admin/settings/"+url, token, key+url, "")
			// Empty upload reaches validation only with manage_forum.
			if (key == "manage_forum" && code != 400) || (key != "manage_forum" && code != 403) {
				t.Errorf("%s %s: %d", key, url, code)
			}
		}
	}
}

func TestRootCannotDemoteSelf(t *testing.T) {
	for _, body := range []string{`{"role":"admin"}`, `{"role":"player","status":"active"}`} {
		app := newAerunTestApp(t)
		tokens := seedIdentityFixtures(t, app)
		ts := newTestServer(t, app)
		code, _ := doJSON(t, ts.URL, "PATCH", "/api/aerun/admin/users/"+fixRootID, tokens["root"], "no-demotion", body)
		rec, err := app.FindRecordById(usersCollectionName, fixRootID)
		if code != 403 || err != nil || rec.GetString("role") != "root" {
			t.Errorf("root PATCH %s returned %d, must preserve root", body, code)
		}
		ts.Close()
		app.Cleanup()
	}
}
