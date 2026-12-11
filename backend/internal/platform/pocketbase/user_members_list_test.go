package pocketbase

// user_members_list_test.go pins the query surface of GET /api/aerun/users that
// the public members board rides on:
//
//   - `search` narrows by nickname substring BEFORE the page is cut, so the
//     envelope counts the narrowed set (totalItems/totalPages);
//   - `sort`/`order` order server-side through one allow-list, ending in a
//     stable `id ASC` tiebreak, and an unknown pair falls back to the default
//     (most recently active) instead of erroring;
//   - one request serves one page — the cap that stops a caller pulling the
//     whole board in a single response. The public board's page is 36 (see
//     TestPublicMembersListPageSize), four full rows of the card grid.
//
// (The whitelist itself — no email, no settings — is pinned in
// user_profile_test.go's TestPublicMembersListHidesPrivateSettings.)

import (
	"net/http"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// TestPublicMembersListRoleFilter pins the role pill filter: `role` narrows
// by the stored role id BEFORE the page is cut, and `roleCounts` rides the
// same envelope as per-role totals over the SEARCH-narrowed set (the role
// filter itself excluded), so the pills answer without a client-side walk.
//
// The identity fixtures seed five living accounts: player ×3 (active,
// pending, banned — status is not role), moderator ×1, root ×1, spectator ×1.
func TestPublicMembersListRoleFilter(t *testing.T) {
	t.Run("role narrows before the page is cut", func(t *testing.T) {
		scenario := tests.ApiScenario{
			Name:           "guest filters the board by the moderator role",
			Method:         http.MethodGet,
			URL:            "/api/aerun/users?role=moderator",
			TestAppFactory: newAerunTestApp,
			ExpectedStatus: http.StatusOK,
			ExpectedContent: []string{
				`"nickname":"ModOne"`,
				`"totalItems":1`,
				`"totalPages":1`,
			},
			NotExpectedContent: []string{
				`"nickname":"PlayerOne"`,
				`"nickname":"RootOne"`,
			},
		}
		scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			seedIdentityFixtures(t, app)
		}
		scenario.Test(t)
	})

	// roleCounts is a Go map: its key order in the JSON body is not stable,
	// so the per-role totals are asserted as individual pins, not one blob.
	roleCountPins := []string{
		`"moderator":1`, `"player":3`, `"root":1`, `"spectator":1`,
	}

	t.Run("role counts ride the envelope, unfiltered by the selected pill", func(t *testing.T) {
		scenario := tests.ApiScenario{
			Name:            "the pill counts stay put while a role is selected",
			Method:          http.MethodGet,
			URL:             "/api/aerun/users?role=moderator",
			TestAppFactory:  newAerunTestApp,
			ExpectedStatus:  http.StatusOK,
			ExpectedContent: append([]string{`"roleCounts":{`}, roleCountPins...),
		}
		scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			seedIdentityFixtures(t, app)
		}
		scenario.Test(t)
	})

	t.Run("unknown role narrows to an empty board, counts intact", func(t *testing.T) {
		scenario := tests.ApiScenario{
			Name:           "an unknown role id empties the board, not the counts",
			Method:         http.MethodGet,
			URL:            "/api/aerun/users?role=ghost",
			TestAppFactory: newAerunTestApp,
			ExpectedStatus: http.StatusOK,
			ExpectedContent: append([]string{
				`"totalItems":0`,
				`"items":[]`,
				`"roleCounts":{`,
			}, roleCountPins...),
		}
		scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			seedIdentityFixtures(t, app)
		}
		scenario.Test(t)
	})

	t.Run("admin filter covers the chief admin too", func(t *testing.T) {
		scenario := tests.ApiScenario{
			Name:           "guest filters by admin and gets the chief admin as well",
			Method:         http.MethodGet,
			URL:            "/api/aerun/users?role=admin",
			TestAppFactory: newAerunTestApp,
			ExpectedStatus: http.StatusOK,
			ExpectedContent: []string{
				`"nickname":"RootOne"`,
				`"totalItems":1`,
			},
			NotExpectedContent: []string{
				`"nickname":"PlayerOne"`,
				`"nickname":"ModOne"`,
			},
		}
		scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			seedIdentityFixtures(t, app)
		}
		scenario.Test(t)
	})

	t.Run("game post counter rides the row", func(t *testing.T) {
		scenario := tests.ApiScenario{
			Name:           "each row carries its game post counter",
			Method:         http.MethodGet,
			URL:            "/api/aerun/users?search=Player",
			TestAppFactory: newAerunTestApp,
			ExpectedStatus: http.StatusOK,
			ExpectedContent: []string{
				`"game_post_count":0`,
			},
		}
		scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			seedIdentityFixtures(t, app)
		}
		scenario.Test(t)
	})
}

// TestPublicMembersListSearch pins the nickname filter of the public board.
func TestPublicMembersListSearch(t *testing.T) {
	t.Run("search narrows by nickname substring", func(t *testing.T) {
		scenario := tests.ApiScenario{
			Name:           "guest searches the board by nickname fragment",
			Method:         http.MethodGet,
			URL:            "/api/aerun/users?search=Player",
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
			seedIdentityFixtures(t, app)
		}
		scenario.Test(t)
	})

	t.Run("a % in the needle matches literally", func(t *testing.T) {
		scenario := tests.ApiScenario{
			Name:           "guest searches for a literal percent sign",
			Method:         http.MethodGet,
			URL:            "/api/aerun/users?search=%25",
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
			seedIdentityFixtures(t, app)
		}
		scenario.Test(t)
	})
}

// TestPublicMembersListSort pins the allow-list: every recognised field orders
// server-side, and anything else falls back to the default order.
func TestPublicMembersListSort(t *testing.T) {
	cases := []struct {
		name  string
		query string
	}{
		{name: "nickname ascending", query: "?sort=nickname&order=asc"},
		{name: "nickname descending", query: "?sort=nickname&order=desc"},
		{name: "last_seen descending", query: "?sort=last_seen&order=desc"},
		{name: "last_seen ascending", query: "?sort=last_seen&order=asc"},
		{name: "role ascending", query: "?sort=role&order=asc"},
		{name: "post_count descending", query: "?sort=post_count&order=desc"},
		{name: "reputation ascending", query: "?sort=reputation&order=asc"},
		{name: "created_at descending", query: "?sort=created_at&order=desc"},
		// An unknown pair must not error the board — it renders in the
		// default order instead.
		{name: "unknown sort falls back", query: "?sort=updated_at&order=banana"},
		{name: "no sort at all falls back", query: ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			scenario := tests.ApiScenario{
				Name:           "guest sorts the board: " + tc.name,
				Method:         http.MethodGet,
				URL:            "/api/aerun/users" + tc.query,
				TestAppFactory: newAerunTestApp,
				ExpectedStatus: http.StatusOK,
				ExpectedContent: []string{
					`"nickname":"PlayerOne"`,
					`"nickname":"ModOne"`,
				},
				NotExpectedContent: []string{
					`player@example.com`,
					`"settings"`,
				},
			}
			scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
				seedIdentityFixtures(t, app)
			}
			scenario.Test(t)
		})
	}
}

// TestPublicMembersListPageSize pins the board's page size: 36 by default and
// as the ceiling (the card grid's four-per-row arithmetic — see
// membersListPerPage). A caller asking for more is clamped, never honoured,
// so the public route cannot become a whole-board dump however it is spelled.
func TestPublicMembersListPageSize(t *testing.T) {
	cases := []struct {
		name  string
		query string
		want  string
	}{
		{name: "defaults to 36", query: "", want: `"perPage":36`},
		{name: "an oversized request is clamped to 36", query: "?perPage=100", want: `"perPage":36`},
		{name: "a huge request is clamped to 36", query: "?perPage=100000", want: `"perPage":36`},
		{name: "garbage falls back to 36", query: "?perPage=abc", want: `"perPage":36`},
		{name: "a smaller explicit size is honoured", query: "?perPage=10", want: `"perPage":10`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			scenario := tests.ApiScenario{
				Name:            "guest reads the board: " + tc.name,
				Method:          http.MethodGet,
				URL:             "/api/aerun/users" + tc.query,
				TestAppFactory:  newAerunTestApp,
				ExpectedStatus:  http.StatusOK,
				ExpectedContent: []string{tc.want},
			}
			scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
				seedIdentityFixtures(t, app)
			}
			scenario.Test(t)
		})
	}
}

// TestMemberListOrder pins the allow-list itself: recognised keys map to real
// columns, every order ends in the id tiebreak, and an unknown sort or
// direction can never reach OrderBy.
func TestMemberListOrder(t *testing.T) {
	cases := []struct {
		name     string
		sortRaw  string
		orderRaw string
		want     []string
	}{
		{name: "default is last_seen desc", sortRaw: "", orderRaw: "", want: []string{"last_seen DESC", "id ASC"}},
		{name: "explicit last_seen asc", sortRaw: "last_seen", orderRaw: "asc", want: []string{"last_seen ASC", "id ASC"}},
		{name: "nickname asc", sortRaw: "nickname", orderRaw: "asc", want: []string{"nickname ASC", "id ASC"}},
		{name: "nickname desc", sortRaw: "nickname", orderRaw: "desc", want: []string{"nickname DESC", "id ASC"}},
		{name: "role asc", sortRaw: "role", orderRaw: "asc", want: []string{"role ASC", "id ASC"}},
		{name: "post_count maps to posts_count", sortRaw: "post_count", orderRaw: "desc", want: []string{"posts_count DESC", "id ASC"}},
		{name: "reputation asc", sortRaw: "reputation", orderRaw: "asc", want: []string{"reputation ASC", "id ASC"}},
		{name: "created_at maps to created", sortRaw: "created_at", orderRaw: "desc", want: []string{"created DESC", "id ASC"}},
		{name: "unknown field falls back", sortRaw: "updated_at", orderRaw: "desc", want: []string{"last_seen DESC", "id ASC"}},
		{name: "unknown direction falls back to desc", sortRaw: "nickname", orderRaw: "banana", want: []string{"nickname DESC", "id ASC"}},
		{name: "direction is case-insensitive", sortRaw: "nickname", orderRaw: "ASC", want: []string{"nickname ASC", "id ASC"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := memberListOrder(tc.sortRaw, tc.orderRaw)
			if len(got) != len(tc.want) {
				t.Fatalf("memberListOrder(%q, %q) = %v, want %v", tc.sortRaw, tc.orderRaw, got, tc.want)
			}
			for i := range tc.want {
				if got[i] != tc.want[i] {
					t.Errorf("memberListOrder(%q, %q)[%d] = %q, want %q (full: %v)", tc.sortRaw, tc.orderRaw, i, got[i], tc.want[i], got)
				}
			}
		})
	}
}
