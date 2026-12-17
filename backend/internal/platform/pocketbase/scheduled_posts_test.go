package pocketbase

// Scheduled (delayed) posts: create/convert, invisibility, the worker's
// grace/stale policy, publish-time re-checks (permission, lock, limit),
// double-publish safety, frozen mask, premoderation seam, notifications.

import (
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/types"
)

func futureRFC3339(d time.Duration) string {
	return time.Now().Add(d).UTC().Format(time.RFC3339)
}

// makeDue moves a scheduled row's publish_at into the past by the given age,
// bypassing the API's future-only validation the way the passage of time
// would.
func makeDue(t *testing.T, app *tests.TestApp, postID string, age time.Duration) {
	t.Helper()
	rec, err := app.FindRecordById(postsCollectionName, postID)
	if err != nil || rec == nil {
		t.Fatalf("scheduled row missing: %v", err)
	}
	dt, err := types.ParseDateTime(time.Now().Add(-age).UTC())
	if err != nil {
		t.Fatal(err)
	}
	rec.Set("publish_at", dt)
	if err := app.Save(rec); err != nil {
		t.Fatalf("make due: %v", err)
	}
}

func scheduledNotifications(t *testing.T, app *tests.TestApp, userID string) []*core.Record {
	t.Helper()
	recs, err := app.FindAllRecords(notificationsCollectionName,
		dbx.HashExp{"recipient_id": userID})
	if err != nil {
		t.Fatal(err)
	}
	out := recs[:0]
	for _, r := range recs {
		if r.GetString("type") == "scheduled_post_published" || r.GetString("type") == "scheduled_post_failed" {
			out = append(out, r)
		}
	}
	return out
}

func createScheduledViaAPI(t *testing.T, serverURL, token, topicID, content, key string) (int, map[string]any) {
	t.Helper()
	body := fmt.Sprintf(`{"content":%q,"publish_at":%q}`, content, futureRFC3339(2*time.Hour))
	return doJSON(t, serverURL, http.MethodPost, "/api/aerun/topics/"+topicID+"/scheduled-posts", token, key, body)
}

func TestScheduledCreateConvertAndInvisibility(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	topicID := seedDraftTopic(t, app, fixPlayerID, "Scheduled topic")
	server := newTestServer(t, app)
	defer server.Close()

	// Past time is refused.
	st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics/"+topicID+"/scheduled-posts",
		tokens["player"], "sched-past",
		fmt.Sprintf(`{"content":"too late","publish_at":%q}`, futureRFC3339(-time.Hour)))
	if st != http.StatusBadRequest && st != http.StatusUnprocessableEntity {
		t.Fatalf("past publish_at: want 4xx validation, got %d %v", st, payload)
	}

	// Spectator lacks create_scheduled_posts (and post_reply): refused.
	st, _ = createScheduledViaAPI(t, server.URL, tokens["spectator"], topicID, "spectator tries", "sched-spec")
	if st != http.StatusForbidden {
		t.Fatalf("spectator schedule: want 403, got %d", st)
	}

	// Player schedules two posts in one topic; a plain draft coexists.
	st, payload = createScheduledViaAPI(t, server.URL, tokens["player"], topicID, "first scheduled", "sched-1")
	if st != http.StatusCreated {
		t.Fatalf("create scheduled: %d %v", st, payload)
	}
	firstID, _ := payload["scheduled_post"].(map[string]any)["id"].(string)
	st, payload = createScheduledViaAPI(t, server.URL, tokens["player"], topicID, "second scheduled", "sched-2")
	if st != http.StatusCreated {
		t.Fatalf("create second scheduled: %d %v", st, payload)
	}
	st, payload = doJSON(t, server.URL, http.MethodPut, "/api/aerun/topics/"+topicID+"/draft",
		tokens["player"], "sched-draft", `{"content":"plain draft beside scheduled"}`)
	if st != http.StatusOK {
		t.Fatalf("plain draft beside scheduled: %d %v", st, payload)
	}
	draftID, _ := payload["draft"].(map[string]any)["id"].(string)

	// Drafts feed holds ONLY the plain draft; scheduled feed holds both.
	st, payload = doJSON(t, server.URL, http.MethodGet, "/api/aerun/me/drafts", tokens["player"], "", "")
	if st != http.StatusOK || len(payload["items"].([]any)) != 1 {
		t.Fatalf("drafts feed: %d %v", st, payload)
	}
	st, payload = doJSON(t, server.URL, http.MethodGet, "/api/aerun/me/scheduled-posts", tokens["player"], "", "")
	if st != http.StatusOK || len(payload["items"].([]any)) != 2 || payload["can_schedule"] != true {
		t.Fatalf("scheduled feed: %d %v", st, payload)
	}

	// Invisible to others: moderator's topic feed and direct post read.
	st, payload = doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics/"+topicID+"/posts", tokens["moderator"], "", "")
	if st != http.StatusOK {
		t.Fatalf("moderator feed: %d %v", st, payload)
	}
	for _, item := range payload["items"].([]any) {
		if item.(map[string]any)["id"] == firstID {
			t.Fatalf("scheduled post leaked into another reader's feed: %v", payload["items"])
		}
	}
	st, _ = doJSON(t, server.URL, http.MethodGet, "/api/aerun/posts/"+firstID, tokens["moderator"], "", "")
	if st == http.StatusOK {
		t.Fatalf("scheduled post readable directly by moderator")
	}
	// Topic counters unmoved.
	topic, _ := app.FindRecordById(topicsCollectionName, topicID)
	if topic.GetInt("posts_count") != 1 {
		t.Fatalf("posts_count moved by scheduling: %d", topic.GetInt("posts_count"))
	}

	// Convert the plain draft into a third scheduled post.
	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/drafts/"+draftID+"/schedule",
		tokens["player"], "sched-convert",
		fmt.Sprintf(`{"publish_at":%q}`, futureRFC3339(3*time.Hour)))
	if st != http.StatusOK {
		t.Fatalf("convert draft: %d %v", st, payload)
	}
	st, payload = doJSON(t, server.URL, http.MethodGet, "/api/aerun/me/drafts", tokens["player"], "", "")
	if len(payload["items"].([]any)) != 0 {
		t.Fatalf("drafts feed after convert: %v", payload)
	}
	st, payload = doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics/"+topicID+"/scheduled-posts", tokens["player"], "", "")
	if len(payload["items"].([]any)) != 3 {
		t.Fatalf("topic scheduled after convert: %v", payload)
	}
	// Another author sees none of them.
	st, payload = doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics/"+topicID+"/scheduled-posts", tokens["moderator"], "", "")
	if len(payload["items"].([]any)) != 0 {
		t.Fatalf("foreign scheduled leaked: %v", payload)
	}
}

func TestScheduledWorkerPublishesInGraceOnce(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	topicID := seedDraftTopic(t, app, fixPlayerID, "Grace topic")
	server := newTestServer(t, app)
	defer server.Close()

	mask := seedCharacter(t, app, fixPlayerID, "Frozen Mask", "")
	st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics/"+topicID+"/scheduled-posts",
		tokens["player"], "sched-grace",
		fmt.Sprintf(`{"content":"grace post","character_id":%q,"publish_at":%q}`, mask.Id, futureRFC3339(time.Hour)))
	if st != http.StatusCreated {
		t.Fatalf("create: %d %v", st, payload)
	}
	postID, _ := payload["scheduled_post"].(map[string]any)["id"].(string)

	makeDue(t, app, postID, 5*time.Minute)
	if settled := publishDueScheduledPosts(app, time.Now()); settled != 1 {
		t.Fatalf("settled = %d, want 1", settled)
	}
	post, _ := app.FindRecordById(postsCollectionName, postID)
	if post.GetBool("is_draft") || !post.GetDateTime("publish_at").IsZero() {
		t.Fatalf("row not published cleanly: draft=%v publish_at=%v", post.GetBool("is_draft"), post.GetDateTime("publish_at"))
	}
	if post.GetString("author_character_id") != mask.Id {
		t.Fatalf("mask not frozen: %q", post.GetString("author_character_id"))
	}
	topic, _ := app.FindRecordById(topicsCollectionName, topicID)
	if topic.GetInt("posts_count") != 2 || topic.GetString("last_post_id") != postID {
		t.Fatalf("projection not advanced: count=%d last=%q", topic.GetInt("posts_count"), topic.GetString("last_post_id"))
	}
	notes := scheduledNotifications(t, app, fixPlayerID)
	if len(notes) != 1 || notes[0].GetString("type") != "scheduled_post_published" {
		t.Fatalf("success notification: %v", notes)
	}

	// Double-publish safety: a second tick settles nothing, counts hold.
	if settled := publishDueScheduledPosts(app, time.Now()); settled != 0 {
		t.Fatalf("second tick settled %d", settled)
	}
	topic, _ = app.FindRecordById(topicsCollectionName, topicID)
	if topic.GetInt("posts_count") != 2 {
		t.Fatalf("double publish moved counter: %d", topic.GetInt("posts_count"))
	}
	if notes := scheduledNotifications(t, app, fixPlayerID); len(notes) != 1 {
		t.Fatalf("duplicate success notification: %d", len(notes))
	}
}

func TestScheduledWorkerStaleBeyondGrace(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	topicID := seedDraftTopic(t, app, fixPlayerID, "Stale topic")
	server := newTestServer(t, app)
	defer server.Close()

	st, payload := createScheduledViaAPI(t, server.URL, tokens["player"], topicID, "stale post", "sched-stale")
	if st != http.StatusCreated {
		t.Fatalf("create: %d %v", st, payload)
	}
	postID, _ := payload["scheduled_post"].(map[string]any)["id"].(string)
	makeDue(t, app, postID, scheduledGracePeriod+time.Minute)

	if settled := publishDueScheduledPosts(app, time.Now()); settled != 1 {
		t.Fatalf("settled = %d, want 1", settled)
	}
	post, _ := app.FindRecordById(postsCollectionName, postID)
	if !post.GetBool("is_draft") || post.GetString("scheduled_status") != scheduledStale ||
		post.GetString("scheduled_error") != schedErrStale {
		t.Fatalf("stale row state: draft=%v status=%q err=%q",
			post.GetBool("is_draft"), post.GetString("scheduled_status"), post.GetString("scheduled_error"))
	}
	notes := scheduledNotifications(t, app, fixPlayerID)
	if len(notes) != 1 || notes[0].GetString("type") != "scheduled_post_failed" {
		t.Fatalf("stale notification: %v", notes)
	}
	// Flagged rows are terminal: no retry, no repeat notification.
	if settled := publishDueScheduledPosts(app, time.Now()); settled != 0 {
		t.Fatalf("stale row retried: %d", settled)
	}
	if notes := scheduledNotifications(t, app, fixPlayerID); len(notes) != 1 {
		t.Fatalf("stale notification repeated: %d", len(notes))
	}

	// A content-only edit of the flagged row stays possible and does not
	// clear the flag: only choosing a new time re-arms publication.
	st, payload = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/scheduled-posts/"+postID,
		tokens["player"], "sched-stale-edit", `{"content":"stale post, edited"}`)
	if st != http.StatusOK {
		t.Fatalf("stale content edit: %d %v", st, payload)
	}
	post, _ = app.FindRecordById(postsCollectionName, postID)
	if post.GetString("scheduled_status") != scheduledStale || post.GetString("content") != "stale post, edited" {
		t.Fatalf("stale edit state: status=%q content=%q", post.GetString("scheduled_status"), post.GetString("content"))
	}

	// Rescheduling re-arms it.
	st, payload = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/scheduled-posts/"+postID,
		tokens["player"], "sched-rearm",
		fmt.Sprintf(`{"publish_at":%q}`, futureRFC3339(time.Hour)))
	if st != http.StatusOK {
		t.Fatalf("reschedule stale: %d %v", st, payload)
	}
	post, _ = app.FindRecordById(postsCollectionName, postID)
	if post.GetString("scheduled_status") != scheduledPending || post.GetString("scheduled_error") != "" {
		t.Fatalf("re-armed state: %q %q", post.GetString("scheduled_status"), post.GetString("scheduled_error"))
	}
}

func TestScheduledWorkerPublishTimeRechecks(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	mkDue := func(topicID, content, key string) string {
		st, payload := createScheduledViaAPI(t, server.URL, tokens["player"], topicID, content, key)
		if st != http.StatusCreated {
			t.Fatalf("create %s: %d %v", key, st, payload)
		}
		id, _ := payload["scheduled_post"].(map[string]any)["id"].(string)
		makeDue(t, app, id, time.Minute)
		return id
	}
	assertFailed := func(postID, reason string) {
		t.Helper()
		post, _ := app.FindRecordById(postsCollectionName, postID)
		if !post.GetBool("is_draft") || post.GetString("scheduled_status") != scheduledFailed ||
			post.GetString("scheduled_error") != reason {
			t.Fatalf("post %s: draft=%v status=%q err=%q, want failed/%s",
				postID, post.GetBool("is_draft"), post.GetString("scheduled_status"),
				post.GetString("scheduled_error"), reason)
		}
	}

	// Locked topic.
	lockedTopic := seedDraftTopic(t, app, fixPlayerID, "Locked later")
	lockedID := mkDue(lockedTopic, "into locked", "sched-locked")
	topic, _ := app.FindRecordById(topicsCollectionName, lockedTopic)
	topic.Set("locked", true)
	if err := app.Save(topic); err != nil {
		t.Fatal(err)
	}
	publishDueScheduledPosts(app, time.Now())
	assertFailed(lockedID, schedErrTopicLocked)

	// Topic limit reached (limit 2: opening post + one more fills it).
	limitTopic := seedDraftTopic(t, app, fixPlayerID, "Limit later")
	limitID := mkDue(limitTopic, "into full", "sched-limit")
	settings, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || settings == nil {
		t.Fatalf("settings: %v", err)
	}
	settings.Set("max_posts_per_topic", 2)
	if err := app.Save(settings); err != nil {
		t.Fatal(err)
	}
	// One more published post fills the topic to the limit.
	postsCol, _ := app.FindCollectionByNameOrId(postsCollectionName)
	filler := core.NewRecord(postsCol)
	filler.Set("topic_id", limitTopic)
	filler.Set("author_id", fixPlayerID)
	filler.Set("content", "filler")
	if err := app.Save(filler); err != nil {
		t.Fatal(err)
	}
	publishDueScheduledPosts(app, time.Now())
	assertFailed(limitID, schedErrTopicLimit)
	settings.Set("max_posts_per_topic", 2000)
	if err := app.Save(settings); err != nil {
		t.Fatal(err)
	}

	// Permission revoked after scheduling.
	revokedTopic := seedDraftTopic(t, app, fixPlayerID, "Revoked later")
	revokedID := mkDue(revokedTopic, "revoked author", "sched-revoked")
	roles, err := app.FindAllRecords(rolesCollectionName, dbx.HashExp{"role_id": "player"})
	if err != nil || len(roles) != 1 {
		t.Fatalf("player role row: %v %d", err, len(roles))
	}
	kept := []string{}
	for _, p := range roles[0].GetStringSlice("permissions") {
		if p != "create_scheduled_posts" {
			kept = append(kept, p)
		}
	}
	roles[0].Set("permissions", kept)
	if err := app.Save(roles[0]); err != nil {
		t.Fatal(err)
	}
	publishDueScheduledPosts(app, time.Now())
	assertFailed(revokedID, schedErrPermissionRevoked)

	// The revoked author still sees the scheduled feed (tab custody) and
	// can delete; creating anew is refused.
	st, payload := doJSON(t, server.URL, http.MethodGet, "/api/aerun/me/scheduled-posts", tokens["player"], "", "")
	if st != http.StatusOK || payload["can_schedule"] != false || len(payload["items"].([]any)) == 0 {
		t.Fatalf("revoked feed: %d %v", st, payload)
	}
	st, _ = createScheduledViaAPI(t, server.URL, tokens["player"], revokedTopic, "nope", "sched-revoked-create")
	if st != http.StatusForbidden {
		t.Fatalf("revoked create: want 403 got %d", st)
	}
	st, _ = doJSON(t, server.URL, http.MethodDelete, "/api/aerun/scheduled-posts/"+revokedID, tokens["player"], "sched-revoked-del", "")
	if st != http.StatusOK {
		t.Fatalf("revoked delete own: %d", st)
	}

	// Failure notifications arrived for locked + limit + revoked.
	notes := scheduledNotifications(t, app, fixPlayerID)
	if len(notes) != 3 {
		t.Fatalf("failure notifications = %d, want 3", len(notes))
	}
}

func TestScheduledWorkerPremoderationSeam(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	topicID := seedDraftTopic(t, app, fixPlayerID, "Moderated scheduled")
	server := newTestServer(t, app)
	defer server.Close()

	st, payload := createScheduledViaAPI(t, server.URL, tokens["player"], topicID, "queued scheduled", "sched-pm")
	if st != http.StatusCreated {
		t.Fatalf("create: %d %v", st, payload)
	}
	postID, _ := payload["scheduled_post"].(map[string]any)["id"].(string)

	enablePremoderation(t, app)
	setCategoryApproval(t, app, getGeneralCategoryID(t, app), true)
	makeDue(t, app, postID, time.Minute)
	publishDueScheduledPosts(app, time.Now())

	post, _ := app.FindRecordById(postsCollectionName, postID)
	if post.GetBool("is_draft") || moderationStateOf(post) != moderationPending {
		t.Fatalf("premoderated scheduled: draft=%v state=%q", post.GetBool("is_draft"), moderationStateOf(post))
	}
	topic, _ := app.FindRecordById(topicsCollectionName, topicID)
	if topic.GetInt("posts_count") != 1 {
		t.Fatalf("pending scheduled moved counter: %d", topic.GetInt("posts_count"))
	}
	notes := scheduledNotifications(t, app, fixPlayerID)
	if len(notes) != 1 {
		t.Fatalf("notifications: %d", len(notes))
	}
}

// TestScheduledCustodyAndCategoryGate: a revoked author keeps custody
// (content edit, unschedule, delete) but cannot reschedule or create; a
// category override withholding create_scheduled_posts from the author's
// role refuses creation despite the global right (the button check is
// category-aware, so the server gate must be too).
func TestScheduledCustodyAndCategoryGate(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	topicID := seedDraftTopic(t, app, fixPlayerID, "Custody topic")
	server := newTestServer(t, app)
	defer server.Close()

	st, payload := createScheduledViaAPI(t, server.URL, tokens["player"], topicID, "custody post", "sched-custody")
	if st != http.StatusCreated {
		t.Fatalf("create: %d %v", st, payload)
	}
	postID, _ := payload["scheduled_post"].(map[string]any)["id"].(string)

	// Revoke the right from the player role.
	roles, err := app.FindAllRecords(rolesCollectionName, dbx.HashExp{"role_id": "player"})
	if err != nil || len(roles) != 1 {
		t.Fatalf("player role row: %v %d", err, len(roles))
	}
	kept := []string{}
	for _, perm := range roles[0].GetStringSlice("permissions") {
		if perm != "create_scheduled_posts" {
			kept = append(kept, perm)
		}
	}
	roles[0].Set("permissions", kept)
	if err := app.Save(roles[0]); err != nil {
		t.Fatal(err)
	}

	// Content edit without publish_at: custody, allowed.
	st, payload = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/scheduled-posts/"+postID,
		tokens["player"], "sched-custody-edit", `{"content":"custody post, edited"}`)
	if st != http.StatusOK {
		t.Fatalf("revoked content edit: %d %v", st, payload)
	}
	// Reschedule: refused.
	st, _ = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/scheduled-posts/"+postID,
		tokens["player"], "sched-custody-resched",
		fmt.Sprintf(`{"publish_at":%q}`, futureRFC3339(4*time.Hour)))
	if st != http.StatusForbidden {
		t.Fatalf("revoked reschedule: want 403 got %d", st)
	}
	// Unschedule back to a plain draft: custody, allowed.
	st, payload = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/scheduled-posts/"+postID,
		tokens["player"], "sched-custody-unsched", `{"publish_at":null}`)
	if st != http.StatusOK || payload["unscheduled"] != true {
		t.Fatalf("revoked unschedule: %d %v", st, payload)
	}
	st, payload = doJSON(t, server.URL, http.MethodGet, "/api/aerun/me/drafts", tokens["player"], "", "")
	if len(payload["items"].([]any)) != 1 {
		t.Fatalf("drafts after unschedule: %v", payload)
	}
	st, payload = doJSON(t, server.URL, http.MethodGet, "/api/aerun/me/scheduled-posts", tokens["player"], "", "")
	if len(payload["items"].([]any)) != 0 || payload["can_schedule"] != false {
		t.Fatalf("scheduled after unschedule: %v", payload)
	}

	// Category override: restore the global right, then withhold it in
	// this category for players — creation must refuse anyway.
	roles[0].Set("permissions", append(kept, "create_scheduled_posts"))
	if err := app.Save(roles[0]); err != nil {
		t.Fatal(err)
	}
	cat, err := app.FindRecordById(categoriesCollectionName, getGeneralCategoryID(t, app))
	if err != nil || cat == nil {
		t.Fatalf("category: %v", err)
	}
	cat.Set("permissions", types.JSONRaw([]byte(`{"create_scheduled_posts":["moderator"]}`)))
	if err := app.Save(cat); err != nil {
		t.Fatal(err)
	}
	st, _ = createScheduledViaAPI(t, server.URL, tokens["player"], topicID, "category denied", "sched-cat-deny")
	if st != http.StatusForbidden {
		t.Fatalf("category-denied schedule: want 403 got %d", st)
	}
	// The moderator, named in the override, may schedule here.
	st, payload = createScheduledViaAPI(t, server.URL, tokens["moderator"], topicID, "category allowed", "sched-cat-allow")
	if st != http.StatusCreated {
		t.Fatalf("category-allowed schedule: %d %v", st, payload)
	}
}
