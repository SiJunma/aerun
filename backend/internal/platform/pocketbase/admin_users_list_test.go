package pocketbase

// admin_users_list_test.go pins the query surface of GET /admin/users that
// the paginated admin table rides on:
//
//   - `search` narrows by nickname substring BEFORE the page is cut, so the
//     client pagination counts the narrowed set;
//   - a `%` in the needle is a literal character, never "every account";
//   - email never appears, whatever the query.
//
// (The caller's own role is NOT part of this endpoint's contract: it rides
// on the polled /me projection, which is the same answer `hasPermission`
// reads — see AdminPage's myRoleId.)

import (
	"net/http"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// TestAdminUsersListSearch pins the nickname filter of the staff list.
func TestAdminUsersListSearch(t *testing.T) {
	t.Run("search narrows by nickname substring", func(t *testing.T) {
		scenario := tests.ApiScenario{
			Name:           "admin searches for the player by nickname fragment",
			Method:         http.MethodGet,
			URL:            "/api/aerun/admin/users?search=player",
			TestAppFactory: newAerunTestApp,
			ExpectedStatus: http.StatusOK,
			ExpectedContent: []string{
				`"nickname":"PlayerOne"`,
				`"totalItems":1`,
				`"totalPages":1`,
			},
			NotExpectedContent: []string{
				`"nickname":"ModOne"`,
				`"nickname":"RootOne"`,
				// The address is a credential; no filter may surface it.
				`player@example.com`,
			},
		}
		scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			tokens := seedIdentityFixtures(t, app)
			scenario.Headers = map[string]string{"Authorization": tokens["root"]}
		}
		scenario.Test(t)
	})

	t.Run("a % in the needle matches literally", func(t *testing.T) {
		scenario := tests.ApiScenario{
			Name:           "admin searches for a literal percent sign",
			Method:         http.MethodGet,
			URL:            "/api/aerun/admin/users?search=%25",
			TestAppFactory: newAerunTestApp,
			ExpectedStatus: http.StatusOK,
			ExpectedContent: []string{
				// No fixture nickname contains a percent sign, so the
				// wildcard must widen to nothing.
				`"totalItems":0`,
				`"items":[]`,
			},
			NotExpectedContent: []string{
				`"nickname":"PlayerOne"`,
			},
		}
		scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			tokens := seedIdentityFixtures(t, app)
			scenario.Headers = map[string]string{"Authorization": tokens["root"]}
		}
		scenario.Test(t)
	})
}

// TestAdminUsersListFiltersAndSort pins the staff filters and ordering
// (owner, 2026-12-31): counter ranges, the registration/last-visit
// windows and the member-board sort vocabulary, all applied before
// the page is cut. The award grant picker rides the same endpoint.
func TestAdminUsersListFiltersAndSort(t *testing.T) {
	seed := func(t testing.TB, app *tests.TestApp) map[string]string {
		tokens := seedIdentityFixtures(t, app)
		set := func(id string, posts, topics, rep int, lastSeen string) {
			rec, err := app.FindRecordById(usersCollectionName, id)
			if err != nil || rec == nil {
				t.Fatalf("fixture %s: %v", id, err)
			}
			rec.Set("posts_count", posts)
			rec.Set("topics_count", topics)
			rec.Set("reputation", rep)
			rec.Set(userLastSeenField, lastSeen)
			if err := app.Save(rec); err != nil {
				t.Fatalf("seed counters %s: %v", id, err)
			}
		}
		set(fixPlayerID, 120, 12, 40, "2026-12-31 10:00:00.000Z")
		set(fixModeratorID, 5, 1, 3, "2026-01-15 10:00:00.000Z")
		return tokens
	}
	run := func(t *testing.T, name, url string, want, notWant []string) {
		t.Helper()
		scenario := tests.ApiScenario{
			Name:               name,
			Method:             http.MethodGet,
			URL:                url,
			TestAppFactory:     newAerunTestApp,
			ExpectedStatus:     http.StatusOK,
			ExpectedContent:    want,
			NotExpectedContent: notWant,
		}
		scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			tokens := seed(t, app)
			scenario.Headers = map[string]string{"Authorization": tokens["root"]}
		}
		scenario.Test(t)
	}

	run(t, "min_posts narrows to prolific members",
		"/api/aerun/admin/users?min_posts=100",
		[]string{`"nickname":"PlayerOne"`, `"totalItems":1`},
		[]string{`"nickname":"ModOne"`})
	run(t, "last_seen window excludes the long-absent",
		"/api/aerun/admin/users?last_seen_from=2026-12-01&last_seen_to=2026-12-31",
		[]string{`"nickname":"PlayerOne"`},
		[]string{`"nickname":"ModOne"`})
	run(t, "role filter folds root into admin",
		"/api/aerun/admin/users?role=admin",
		[]string{`"nickname":"RootOne"`},
		[]string{`"nickname":"PlayerOne"`, `"nickname":"ModOne"`})
	// Sort order is positional, so it reads the page directly: the
	// quiet moderator (5 posts) precedes the prolific player (120).
	func() {
		app := newAerunTestApp(t)
		defer app.Cleanup()
		server := newTestServer(t, app)
		defer server.Close()
		tokens := seed(t, app)
		res := requestJSON(t, server, http.MethodGet,
			"/api/aerun/admin/users?sort=post_count&order=asc&perPage=30", "",
			map[string]string{"Authorization": tokens["root"]})
		if res.StatusCode != http.StatusOK {
			t.Fatalf("sorted list = %d, body %s", res.StatusCode, readBody(t, res))
		}
		var body struct {
			Items []map[string]any `json:"items"`
		}
		decodeJSON(t, res, &body)
		modAt, playerAt := -1, -1
		for i, item := range body.Items {
			switch item["nickname"] {
			case "ModOne":
				modAt = i
			case "PlayerOne":
				playerAt = i
			}
		}
		if modAt < 0 || playerAt < 0 || modAt > playerAt {
			t.Fatalf("post_count asc order: ModOne at %d, PlayerOne at %d", modAt, playerAt)
		}
	}()

	// An unparsable filter is a 400, never a silently unfiltered list.
	scenario := tests.ApiScenario{
		Name:            "invalid date filter is refused",
		Method:          http.MethodGet,
		URL:             "/api/aerun/admin/users?created_from=31-12-2026",
		TestAppFactory:  newAerunTestApp,
		ExpectedStatus:  http.StatusBadRequest,
		ExpectedContent: []string{`Invalid created_from filter`},
	}
	scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
		tokens := seed(t, app)
		scenario.Headers = map[string]string{"Authorization": tokens["root"]}
	}
	scenario.Test(t)
}
