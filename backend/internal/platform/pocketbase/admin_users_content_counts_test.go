package pocketbase

// admin_users_content_counts_test.go pins the read-only content preview the
// delete dialogs use: POST /admin/users/content-counts counts, per account,
// the owned topics and published posts the standalone delete-posts purge
// (purgeUserContent with includeDrafts=false) would remove (§9.6 of
// SPEC_BULK_USER_MANAGEMENT.md). Drafts are counted nowhere, so the preview
// and the endpoint agree. The route is admin-only — the same PermAdminAccess
// gate as the list.

import (
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// TestAdminUsersContentCounts pins the gate and the counting.
func TestAdminUsersContentCounts(t *testing.T) {
	t.Run("counts the authored topics and posts of a named account", func(t *testing.T) {
		scenario := tests.ApiScenario{
			Name:           "admin asks for the content counts of the player",
			Method:         http.MethodPost,
			URL:            "/api/aerun/admin/users/content-counts",
			Body:           strings.NewReader(`{"ids":["` + fixPlayerID + `","userbulkadmin01"]}`),
			TestAppFactory: newAerunTestApp,
			ExpectedStatus: http.StatusOK,
			// The player owns one seeded topic and one post in it; the peer
			// admin owns nothing — zeros come back too.
			ExpectedContent: []string{
				`"id":"` + fixPlayerID + `"`,
				`"topics":1`,
				`"posts":1`,
				`"id":"userbulkadmin01"`,
				`"topics":0`,
				`"posts":0`,
			},
		}
		scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			headers := map[string]string{}
			seedIdentityFixtures(t, app)
			headers["Authorization"] = createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)
			createTestUser(t, app, "userbulkadmin01", "admin2@example.com", "AdminTwo", auth.RoleAdmin, auth.StatusActive)
			seedTopicAndPost(t, app, fixPlayerID)
			scenario.Headers = headers
		}
		scenario.Test(t)
	})

	t.Run("guest is unauthenticated", func(t *testing.T) {
		scenario := tests.ApiScenario{
			Name:            "guest content counts",
			Method:          http.MethodPost,
			URL:             "/api/aerun/admin/users/content-counts",
			Body:            strings.NewReader(`{"ids":["` + fixPlayerID + `"]}`),
			TestAppFactory:  newAerunTestApp,
			ExpectedStatus:  http.StatusUnauthorized,
			ExpectedContent: []string{"Authentication is required"},
		}
		scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			seedIdentityFixtures(t, app)
			scenario.Headers = map[string]string{}
		}
		scenario.Test(t)
	})

	t.Run("player is forbidden", func(t *testing.T) {
		scenario := tests.ApiScenario{
			Name:            "player content counts",
			Method:          http.MethodPost,
			URL:             "/api/aerun/admin/users/content-counts",
			Body:            strings.NewReader(`{"ids":["` + fixPlayerID + `"]}`),
			TestAppFactory:  newAerunTestApp,
			ExpectedStatus:  http.StatusForbidden,
			ExpectedContent: []string{"You are not allowed"},
		}
		scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			tokens := seedIdentityFixtures(t, app)
			scenario.Headers = map[string]string{"Authorization": tokens["player"]}
		}
		scenario.Test(t)
	})

	t.Run("empty ids is a validation error", func(t *testing.T) {
		scenario := tests.ApiScenario{
			Name:            "empty ids content counts",
			Method:          http.MethodPost,
			URL:             "/api/aerun/admin/users/content-counts",
			Body:            strings.NewReader(`{"ids":[]}`),
			TestAppFactory:  newAerunTestApp,
			ExpectedStatus:  http.StatusBadRequest,
			ExpectedContent: []string{"Expected a non-empty ids array"},
		}
		scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			tokens := seedIdentityFixtures(t, app)
			headers := map[string]string{"Authorization": tokens["root"]}
			scenario.Headers = headers
		}
		scenario.Test(t)
	})

	// Silence the unused import of core if helpers ever change signature.
	_ = core.Record{}
}

// TestAdminUsersContentCountsMatchDeletePostsEndpoint pins the preview and
// the endpoint against the same fixture: a topic of the target's with
// somebody else's reply inside it, the target's own draft in that topic,
// and the target's published reply plus draft in somebody else's topic.
// Both agree on 1 topic and 3 posts, and both drafts survive the endpoint.
func TestAdminUsersContentCountsMatchDeletePostsEndpoint(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	seedIdentityFixtures(t, app)
	adminToken := createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)

	topicID, _, _ := seedResidueFixture(t, app, fixPlayerID, fixPendingID)
	draftInOwnTopic := seedDraftPost(t, app, fixPlayerID, topicID, "Unsent draft in my own topic")
	otherTopicID, _, _ := seedResidueFixture(t, app, fixPendingID, fixPlayerID)
	draftInOtherTopic := seedDraftPost(t, app, fixPlayerID, otherTopicID, "Unsent draft in someone else's topic")

	server := newTestServer(t, app)
	defer server.Close()

	status, payload := doJSON(t, server.URL, http.MethodPost,
		"/api/aerun/admin/users/content-counts", adminToken, "",
		`{"ids":["`+fixPlayerID+`"]}`)
	if status != http.StatusOK {
		t.Fatalf("content counts = %d: %v, want 200", status, payload)
	}
	items, ok := payload["items"].([]any)
	if !ok || len(items) != 1 {
		t.Fatalf("content counts items = %#v, want one item", payload["items"])
	}
	item, ok := items[0].(map[string]any)
	if !ok {
		t.Fatalf("content counts item = %#v, want an object", items[0])
	}
	if item["id"] != fixPlayerID {
		t.Errorf("item id = %v, want %q", item["id"], fixPlayerID)
	}
	if item["topics"] != float64(1) || item["posts"] != float64(3) {
		t.Errorf("preview = topics %v posts %v, want 1 and 3", item["topics"], item["posts"])
	}

	status, payload = deleteUserPostsOnce(t, server.URL, fixPlayerID, adminToken)
	if status != http.StatusOK {
		t.Fatalf("delete returned %d: %v, want 200", status, payload)
	}
	if payload["deleted_topics"] != item["topics"] || payload["deleted_posts"] != item["posts"] {
		t.Errorf("endpoint deleted topics %v posts %v, preview said %v and %v",
			payload["deleted_topics"], payload["deleted_posts"], item["topics"], item["posts"])
	}

	if _, err := app.FindRecordById(postsCollectionName, draftInOwnTopic); err != nil {
		t.Errorf("the draft in the target's own topic must survive the endpoint: %v", err)
	}
	if _, err := app.FindRecordById(postsCollectionName, draftInOtherTopic); err != nil {
		t.Errorf("the draft in someone else's topic must survive the endpoint: %v", err)
	}
}
