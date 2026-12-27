package pocketbase

// Tests for DELETE /api/aerun/admin/users/{id}/posts — the standalone
// "delete all posts" half of the admin user delete, for the button on a
// soft-deleted user's profile.
//
// The properties that matter: the purge is purgeUserContent with
// includeDrafts=false, not a second implementation — the member's own topics
// die wholesale (with other members' replies inside them) and their
// published replies elsewhere go row by row; the author's own drafts are
// left in place by this endpoint and counted nowhere — only the account
// delete (includeDrafts=true) removes them; the gate is `delete_users`
// alone, with no rank check on the target — the rank matrix governs profile
// and role editing only, so an admin may purge a peer admin's posts; root as
// a target is not a case, because root cannot be deleted; self-targeting is
// refused outright; the target's
// status is never checked, so a soft-deleted account is purged like an
// active one; and the call is convergent — a repeat with nothing left
// answers 200 with zeros and writes no second audit row.

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// deleteUserPostsOnce performs one authenticated delete-all-posts call
// against a live test server and returns the status code and the decoded
// response body.
func deleteUserPostsOnce(t testing.TB, serverURL, targetID, token string) (int, map[string]any) {
	t.Helper()
	return doJSON(t, serverURL, http.MethodDelete, "/api/aerun/admin/users/"+targetID+"/posts", token, "", "")
}

// assertUserPostsDeleteAudit pins the audit rows for user posts deletions:
// how many there are, who performed the (single) one, which target it names
// and which counts it records.
func assertUserPostsDeleteAudit(t *testing.T, app *tests.TestApp, wantCount int, wantPerformer, wantTargetID string, wantTopics, wantPosts int) {
	t.Helper()
	logs := auditLogsFor(t, app, "user_posts_deleted")
	if len(logs) != wantCount {
		t.Fatalf("want %d user_posts_deleted audit rows, got %d", wantCount, len(logs))
	}
	if wantCount == 0 {
		return
	}
	if got := logs[0]["performer"]; got != wantPerformer {
		t.Errorf("audit performer = %v, want %q", got, wantPerformer)
	}
	details, ok := logs[0]["details"].(map[string]any)
	if !ok {
		t.Fatalf("audit details are not an object: %#v", logs[0]["details"])
	}
	if details["target_id"] != wantTargetID {
		t.Errorf("audit target_id = %v, want %q", details["target_id"], wantTargetID)
	}
	if details["deleted_topics"] != float64(wantTopics) {
		t.Errorf("audit deleted_topics = %v, want %d", details["deleted_topics"], wantTopics)
	}
	if details["deleted_posts"] != float64(wantPosts) {
		t.Errorf("audit deleted_posts = %v, want %d", details["deleted_posts"], wantPosts)
	}
}

// TestAdminDeleteUserPostsPurgesSoftDeletedTarget pins the whole point of
// the endpoint: an admin purges a soft-deleted player's content — the
// player's own topic wholesale (with the pending account's reply inside it)
// and the player's reply in somebody else's topic — and the response counts
// exactly what left: 1 topic, 3 posts. The surviving topic keeps its opener
// and the player's users row stays soft-deleted, untouched.
func TestAdminDeleteUserPostsPurgesSoftDeletedTarget(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	seedIdentityFixtures(t, app)
	adminToken := createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)
	// Topic 1 by the player, with the pending account's reply inside it.
	topic1ID, _, _ := seedResidueFixture(t, app, fixPlayerID, fixPendingID)
	// Topic 2 by the pending account, with the player's reply inside it.
	topic2ID, topic2OpenerID, replyByPlayerInTopic2 := seedResidueFixture(t, app, fixPendingID, fixPlayerID)
	softDeleteUserDirectly(t, app, fixPlayerID)

	server := newTestServer(t, app)
	defer server.Close()

	status, payload := deleteUserPostsOnce(t, server.URL, fixPlayerID, adminToken)
	if status != http.StatusOK {
		t.Fatalf("delete returned %d: %v, want 200", status, payload)
	}
	if payload["id"] != fixPlayerID {
		t.Errorf("id = %v, want %q", payload["id"], fixPlayerID)
	}
	if payload["deleted_topics"] != float64(1) {
		t.Errorf("deleted_topics = %v, want 1", payload["deleted_topics"])
	}
	// Opener of topic 1 + pending's reply inside it + player's reply in topic 2.
	if payload["deleted_posts"] != float64(3) {
		t.Errorf("deleted_posts = %v, want 3", payload["deleted_posts"])
	}
	if payload["request_id"] == nil || payload["request_id"] == "" {
		t.Error("response carries no request_id")
	}

	// The member's own topic is gone wholesale, with every post inside it.
	if n := countRows(t, app, topicsCollectionName, "author_id = {:a}", map[string]any{"a": fixPlayerID}); n != 0 {
		t.Errorf("the purged member's topics must be gone, %d remain", n)
	}
	if n := countRows(t, app, postsCollectionName, "topic_id = {:t}", map[string]any{"t": topic1ID}); n != 0 {
		t.Errorf("posts inside the purged topic must be gone, %d remain", n)
	}
	// The surviving topic keeps its opener and loses only the member's reply.
	if _, err := app.FindRecordById(postsCollectionName, topic2OpenerID); err != nil {
		t.Errorf("the surviving topic's opener must stay: %v", err)
	}
	if _, err := app.FindRecordById(postsCollectionName, replyByPlayerInTopic2); err == nil {
		t.Error("the purged member's reply in someone else's topic must be gone")
	}
	if _, err := app.FindRecordById(topicsCollectionName, topic2ID); err != nil {
		t.Errorf("the surviving topic must stay: %v", err)
	}

	// The account itself is still soft-deleted, untouched by the purge.
	row, err := app.FindRecordById(usersCollectionName, fixPlayerID)
	if err != nil || row == nil {
		t.Fatalf("the users row must survive: %v", err)
	}
	if !row.GetBool(userIsDeletedField) || row.GetString("status") != string(auth.StatusDeleted) {
		t.Errorf("the account must stay soft-deleted, flag=%v status=%q",
			row.GetBool(userIsDeletedField), row.GetString("status"))
	}

	assertUserPostsDeleteAudit(t, app, 1, fixAdminID, fixPlayerID, 1, 3)
}

// TestAdminDeleteUserPostsGateRequiresDeleteUsers pins the gate: a moderator
// holds `delete_others_posts` but not `delete_users`, so the endpoint
// refuses them with 403 and leaves the content untouched; an admin, who
// holds `delete_users`, gets 200 and the purge runs.
func TestAdminDeleteUserPostsGateRequiresDeleteUsers(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	adminToken := createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)
	topicID, _, _ := seedResidueFixture(t, app, fixPlayerID, fixPendingID)

	server := newTestServer(t, app)
	defer server.Close()

	status, _ := deleteUserPostsOnce(t, server.URL, fixPlayerID, tokens["moderator"])
	if status != http.StatusForbidden {
		t.Fatalf("moderator delete returned %d, want 403", status)
	}
	if _, err := app.FindRecordById(topicsCollectionName, topicID); err != nil {
		t.Errorf("refused delete removed the topic: %v", err)
	}
	if n := countRows(t, app, postsCollectionName, "topic_id = {:t}", map[string]any{"t": topicID}); n != 2 {
		t.Errorf("refused delete left %d posts in the topic, want 2", n)
	}
	assertUserPostsDeleteAudit(t, app, 0, "", "", 0, 0)

	status, payload := deleteUserPostsOnce(t, server.URL, fixPlayerID, adminToken)
	if status != http.StatusOK {
		t.Fatalf("admin delete returned %d: %v, want 200", status, payload)
	}
	if payload["deleted_topics"] != float64(1) || payload["deleted_posts"] != float64(2) {
		t.Errorf("admin delete = topics %v posts %v, want 1 and 2", payload["deleted_topics"], payload["deleted_posts"])
	}
	if _, err := app.FindRecordById(topicsCollectionName, topicID); err == nil {
		t.Error("the admin's purge must remove the topic")
	}

	assertUserPostsDeleteAudit(t, app, 1, fixAdminID, fixPlayerID, 1, 2)
}

// TestAdminDeleteUserPostsIsIdempotent pins that a repeat call with nothing
// left is a 200 with zeros — not a 404 or a conflict — and writes no second
// audit row. The first call here targets an ACTIVE account, which also pins
// that the status is never a gate: only the rights govern.
func TestAdminDeleteUserPostsIsIdempotent(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	seedTopicAndPost(t, app, fixPlayerID)

	server := newTestServer(t, app)
	defer server.Close()

	status, payload := deleteUserPostsOnce(t, server.URL, fixPlayerID, tokens["root"])
	if status != http.StatusOK {
		t.Fatalf("first delete returned %d: %v", status, payload)
	}
	if payload["deleted_topics"] != float64(1) || payload["deleted_posts"] != float64(1) {
		t.Errorf("first delete = topics %v posts %v, want 1 and 1", payload["deleted_topics"], payload["deleted_posts"])
	}

	status, payload = deleteUserPostsOnce(t, server.URL, fixPlayerID, tokens["root"])
	if status != http.StatusOK {
		t.Fatalf("repeat delete returned %d: %v, want 200", status, payload)
	}
	if payload["deleted_topics"] != float64(0) || payload["deleted_posts"] != float64(0) {
		t.Errorf("repeat delete = topics %v posts %v, want 0 and 0", payload["deleted_topics"], payload["deleted_posts"])
	}

	assertUserPostsDeleteAudit(t, app, 1, fixRootID, fixPlayerID, 1, 1)
}

// TestAdminDeleteUserPostsAccessMatrix pins the access rules: guests get
// 401, and every authenticated account without `delete_users` — an ordinary
// player, a spectator, a banned account, and a moderator, who holds
// `delete_others_posts` but not `delete_users` — gets 403 with the target's
// content untouched and no audit row. An admin and root, who hold the key,
// get 200.
func TestAdminDeleteUserPostsAccessMatrix(t *testing.T) {
	cases := []struct {
		name       string
		actor      string
		wantStatus int
	}{
		{name: "guest is unauthenticated", actor: "", wantStatus: http.StatusUnauthorized},
		{name: "player holds no users key", actor: "player", wantStatus: http.StatusForbidden},
		{name: "spectator holds no users key", actor: "spectator", wantStatus: http.StatusForbidden},
		{name: "banned account holds nothing", actor: "banned", wantStatus: http.StatusForbidden},
		{name: "moderator holds only delete_others_posts", actor: "moderator", wantStatus: http.StatusForbidden},
		{name: "admin holds delete_users", actor: "admin", wantStatus: http.StatusOK},
		{name: "root holds delete_users", actor: "root", wantStatus: http.StatusOK},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			app := newAerunTestApp(t)
			defer app.Cleanup()

			tokens := seedIdentityFixtures(t, app)
			topicID, _, _ := seedResidueFixture(t, app, fixPlayerID, fixPendingID)

			token := tokens[tc.actor]
			if tc.actor == "admin" {
				token = createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)
			}

			server := newTestServer(t, app)
			defer server.Close()

			status, _ := deleteUserPostsOnce(t, server.URL, fixPlayerID, token)
			if status != tc.wantStatus {
				t.Fatalf("delete returned %d, want %d", status, tc.wantStatus)
			}
			if tc.wantStatus == http.StatusForbidden || tc.wantStatus == http.StatusUnauthorized {
				if _, err := app.FindRecordById(topicsCollectionName, topicID); err != nil {
					t.Errorf("refused delete removed the topic: %v", err)
				}
				if n := countRows(t, app, postsCollectionName, "topic_id = {:t}", map[string]any{"t": topicID}); n != 2 {
					t.Errorf("refused delete left %d posts in the topic, want 2", n)
				}
				assertUserPostsDeleteAudit(t, app, 0, "", "", 0, 0)
			}
		})
	}
}

// TestAdminDeleteUserPostsNotFound pins that a missing user answers 404.
func TestAdminDeleteUserPostsNotFound(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	status, _ := deleteUserPostsOnce(t, server.URL, "does-not-exist", tokens["root"])
	if status != http.StatusNotFound {
		t.Fatalf("delete of a missing user returned %d, want 404", status)
	}
	assertUserPostsDeleteAudit(t, app, 0, "", "", 0, 0)
}

// TestAdminDeleteUserPostsNoRankCheck pins that the gate is `delete_users`
// alone: there is no rank check on the target, because the rank matrix
// governs profile and role editing only. A moderator never reaches any
// target — the `delete_users` gate refuses them first. An admin may purge a
// peer admin. The caller and root remain protected.
// Root may purge an admin. Refused calls leave the content untouched, and
// each allowed purge writes one audit row.
func TestAdminDeleteUserPostsNoRankCheck(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	adminToken := createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)
	peerModeratorID := "usermoder000002"
	createTestUser(t, app, peerModeratorID, "mod2@example.com", "ModTwo", auth.RoleModerator, auth.StatusActive)
	peerAdminID := "useradmin000002"
	createTestUser(t, app, peerAdminID, "admin2@example.com", "AdminTwo", auth.RoleAdmin, auth.StatusActive)

	// Each rank target owns one topic, so a refused call is visible as a
	// surviving row and an allowed one as a gone row.
	adminTopicID, _, _ := seedResidueFixture(t, app, fixAdminID, fixPendingID)
	peerTopicID, _, _ := seedResidueFixture(t, app, peerModeratorID, fixPendingID)
	peerAdminTopicID, _, _ := seedResidueFixture(t, app, peerAdminID, fixPendingID)

	server := newTestServer(t, app)
	defer server.Close()

	rootTopic, _, _ := seedResidueFixture(t, app, fixRootID, fixPendingID)
	if st, _ := deleteUserPostsOnce(t, server.URL, fixRootID, adminToken); st != 403 {
		t.Errorf("purge root: got %d", st)
	}
	if _, err := app.FindRecordById(topicsCollectionName, rootTopic); err != nil {
		t.Error("removed root topic")
	}
	if st, _ := deleteUserPostsOnce(t, server.URL, fixAdminID, adminToken); st != 403 {
		t.Errorf("purge self: got %d", st)
	}

	// Moderator on an admin: the gate refuses before any target check.
	status, _ := deleteUserPostsOnce(t, server.URL, fixAdminID, tokens["moderator"])
	if status != http.StatusForbidden {
		t.Fatalf("moderator purging an admin returned %d, want 403", status)
	}
	if _, err := app.FindRecordById(topicsCollectionName, adminTopicID); err != nil {
		t.Errorf("refused purge removed the admin's topic: %v", err)
	}

	// Moderator on a peer moderator: the gate refuses as well.
	status, _ = deleteUserPostsOnce(t, server.URL, peerModeratorID, tokens["moderator"])
	if status != http.StatusForbidden {
		t.Fatalf("moderator purging a peer returned %d, want 403", status)
	}
	if _, err := app.FindRecordById(topicsCollectionName, peerTopicID); err != nil {
		t.Errorf("refused purge removed the peer's topic: %v", err)
	}

	// Admin on a peer admin: equal rank is fine — no rank check here.
	status, payload := deleteUserPostsOnce(t, server.URL, peerAdminID, adminToken)
	if status != http.StatusOK {
		t.Fatalf("admin purging a peer admin returned %d: %v, want 200", status, payload)
	}
	if payload["deleted_topics"] != float64(1) {
		t.Errorf("deleted_topics = %v, want 1", payload["deleted_topics"])
	}
	if _, err := app.FindRecordById(topicsCollectionName, peerAdminTopicID); err == nil {
		t.Error("admin's purge must remove the peer admin's topic")
	}

	// Root on an admin: 200, the topic is gone.
	status, payload = deleteUserPostsOnce(t, server.URL, fixAdminID, tokens["root"])
	if status != http.StatusOK {
		t.Fatalf("root purging an admin returned %d: %v, want 200", status, payload)
	}
	if payload["deleted_topics"] != float64(1) {
		t.Errorf("deleted_topics = %v, want 1", payload["deleted_topics"])
	}
	if _, err := app.FindRecordById(topicsCollectionName, adminTopicID); err == nil {
		t.Error("root's purge must remove the admin's topic")
	}

	// Two allowed purges, two audit rows — one per purge, in no assumed
	// order: (admin, peer admin) and (root, admin).
	logs := auditLogsFor(t, app, "user_posts_deleted")
	if len(logs) != 2 {
		t.Fatalf("want 2 user_posts_deleted audit rows, got %d", len(logs))
	}
	want := map[string]bool{
		fixAdminID + "/" + peerAdminID: false,
		fixRootID + "/" + fixAdminID:   false,
	}
	for _, log := range logs {
		details, ok := log["details"].(map[string]any)
		if !ok {
			t.Fatalf("audit details are not an object: %#v", log["details"])
		}
		key, _ := log["performer"].(string)
		key += "/" + fmt.Sprint(details["target_id"])
		if _, ok := want[key]; !ok {
			t.Errorf("unexpected audit row: performer %v target %v", log["performer"], details["target_id"])
			continue
		}
		want[key] = true
		if details["deleted_topics"] != float64(1) || details["deleted_posts"] != float64(2) {
			t.Errorf("audit row %s counts topics=%v posts=%v, want 1 and 2", key, details["deleted_topics"], details["deleted_posts"])
		}
	}
	for key, seen := range want {
		if !seen {
			t.Errorf("missing audit row for %s", key)
		}
	}
}

// seedDraftPost writes one unsent draft by authorID inside topicID and
// returns its id. A draft moves no counter, which is what makes it the
// sharp edge of the purge: deleteTopicPosts leaves it behind, the standalone
// endpoint leaves it in place and never counts it, and only the account
// delete (includeDrafts=true) removes it.
func seedDraftPost(t testing.TB, app *tests.TestApp, authorID, topicID, body string) string {
	t.Helper()
	postsCol, err := app.FindCollectionByNameOrId(postsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	post := core.NewRecord(postsCol)
	post.Set("topic_id", topicID)
	post.Set("author_id", authorID)
	post.Set("content", body)
	post.Set("is_draft", true)
	if err := app.Save(post); err != nil {
		t.Fatal(err)
	}
	return post.Id
}

// TestAdminDeleteUserPostsLeavesDraftInOwnTopic pins the count/purge
// agreement for a draft in the target's own topic: deleteTopicPosts keeps
// the draft as an orphan, and this endpoint leaves it there — it is not
// counted and not deleted, so the response and the audit say 1 topic, 2
// posts (opener + pending's reply). The draft never moved the post counter,
// so the counter must stay at zero, never below it.
func TestAdminDeleteUserPostsLeavesDraftInOwnTopic(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	seedIdentityFixtures(t, app)
	adminToken := createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)
	topicID, _, _ := seedResidueFixture(t, app, fixPlayerID, fixPendingID)
	draftID := seedDraftPost(t, app, fixPlayerID, topicID, "Unsent draft in my own topic")

	server := newTestServer(t, app)
	defer server.Close()

	status, payload := deleteUserPostsOnce(t, server.URL, fixPlayerID, adminToken)
	if status != http.StatusOK {
		t.Fatalf("delete returned %d: %v, want 200", status, payload)
	}
	if payload["deleted_topics"] != float64(1) {
		t.Errorf("deleted_topics = %v, want 1", payload["deleted_topics"])
	}
	// Opener + pending's reply inside the topic; the draft is not counted.
	if payload["deleted_posts"] != float64(2) {
		t.Errorf("deleted_posts = %v, want 2", payload["deleted_posts"])
	}

	if _, err := app.FindRecordById(postsCollectionName, draftID); err != nil {
		t.Errorf("the target's draft in their own topic must survive the endpoint: %v", err)
	}
	if n := countRows(t, app, postsCollectionName, "topic_id = {:t}", map[string]any{"t": topicID}); n != 1 {
		t.Errorf("only the draft may remain in the purged topic, %d posts remain", n)
	}
	if got := userCounter(t, app, fixPlayerID, "posts_count"); got != 0 {
		t.Errorf("posts_count = %d, want 0: the draft never moved the counter", got)
	}

	assertUserPostsDeleteAudit(t, app, 1, fixAdminID, fixPlayerID, 1, 2)
}

// TestAdminDeleteUserPostsLeavesDraftInOtherTopic pins the same agreement
// for a draft in somebody else's topic: the endpoint deletes the target's
// published reply there but leaves the draft in place and never counts it —
// 1 topic, 3 posts (opener + pending's reply in the target's own topic,
// plus the target's published reply in the other topic). The surviving
// topic keeps its opener and the draft.
func TestAdminDeleteUserPostsLeavesDraftInOtherTopic(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	seedIdentityFixtures(t, app)
	adminToken := createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)
	// Topic 1 by the player, with the pending account's reply inside it.
	topic1ID, _, _ := seedResidueFixture(t, app, fixPlayerID, fixPendingID)
	// Topic 2 by the pending account, with the player's published reply and
	// the player's draft inside it.
	topic2ID, topic2OpenerID, replyByPlayerInTopic2 := seedResidueFixture(t, app, fixPendingID, fixPlayerID)
	draftID := seedDraftPost(t, app, fixPlayerID, topic2ID, "Unsent draft in someone else's topic")

	server := newTestServer(t, app)
	defer server.Close()

	status, payload := deleteUserPostsOnce(t, server.URL, fixPlayerID, adminToken)
	if status != http.StatusOK {
		t.Fatalf("delete returned %d: %v, want 200", status, payload)
	}
	if payload["deleted_topics"] != float64(1) {
		t.Errorf("deleted_topics = %v, want 1", payload["deleted_topics"])
	}
	if payload["deleted_posts"] != float64(3) {
		t.Errorf("deleted_posts = %v, want 3", payload["deleted_posts"])
	}

	if _, err := app.FindRecordById(postsCollectionName, draftID); err != nil {
		t.Errorf("the target's draft in someone else's topic must survive the endpoint: %v", err)
	}
	if _, err := app.FindRecordById(postsCollectionName, topic2OpenerID); err != nil {
		t.Errorf("the surviving topic's opener must stay: %v", err)
	}
	if _, err := app.FindRecordById(postsCollectionName, replyByPlayerInTopic2); err == nil {
		t.Error("the target's published reply in someone else's topic must be gone")
	}
	if n := countRows(t, app, postsCollectionName, "topic_id = {:t}", map[string]any{"t": topic1ID}); n != 0 {
		t.Errorf("posts inside the purged topic must be gone, %d remain", n)
	}
	if n := countRows(t, app, postsCollectionName, "topic_id = {:t}", map[string]any{"t": topic2ID}); n != 2 {
		t.Errorf("the surviving topic must keep its opener and the draft, %d posts remain", n)
	}
	if got := userCounter(t, app, fixPlayerID, "posts_count"); got != 0 {
		t.Errorf("posts_count = %d, want 0: the draft never moved the counter", got)
	}

	assertUserPostsDeleteAudit(t, app, 1, fixAdminID, fixPlayerID, 1, 3)
}

// TestAdminDeleteUserPostsSelfTargetForbidden pins that the key
// `delete_users` never aims at its own holder: an admin or root naming
// their own id is refused by the self-target ban alone — there is no rank
// check on this endpoint, so the ban is the only thing standing between the
// key and its own holder — and a moderator, refused by the gate before, is
// refused here too. The refused calls leave every topic untouched and write
// no audit row.
func TestAdminDeleteUserPostsSelfTargetForbidden(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	adminToken := createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)

	adminTopicID, _, _ := seedResidueFixture(t, app, fixAdminID, fixPendingID)
	rootTopicID, _, _ := seedResidueFixture(t, app, fixRootID, fixPendingID)
	moderatorTopicID, _, _ := seedResidueFixture(t, app, fixModeratorID, fixPendingID)

	server := newTestServer(t, app)
	defer server.Close()

	// Admin on self: the self-target ban refuses it — there is no rank
	// check on this endpoint.
	status, _ := deleteUserPostsOnce(t, server.URL, fixAdminID, adminToken)
	if status != http.StatusForbidden {
		t.Fatalf("admin purging self returned %d, want 403", status)
	}
	if _, err := app.FindRecordById(topicsCollectionName, adminTopicID); err != nil {
		t.Errorf("refused self-purge removed the admin's topic: %v", err)
	}

	// Root on self: the self-target ban is what refuses it.
	status, _ = deleteUserPostsOnce(t, server.URL, fixRootID, tokens["root"])
	if status != http.StatusForbidden {
		t.Fatalf("root purging self returned %d, want 403", status)
	}
	if _, err := app.FindRecordById(topicsCollectionName, rootTopicID); err != nil {
		t.Errorf("refused self-purge removed root's topic: %v", err)
	}

	// Moderator on self: refused by the `delete_users` gate before the
	// self-target check is even reached.
	status, _ = deleteUserPostsOnce(t, server.URL, fixModeratorID, tokens["moderator"])
	if status != http.StatusForbidden {
		t.Fatalf("moderator purging self returned %d, want 403", status)
	}
	if _, err := app.FindRecordById(topicsCollectionName, moderatorTopicID); err != nil {
		t.Errorf("refused self-purge removed the moderator's topic: %v", err)
	}

	assertUserPostsDeleteAudit(t, app, 0, "", "", 0, 0)
}
