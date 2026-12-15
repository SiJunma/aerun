package pocketbase

// Phase-1 acceptance tests for post premoderation (PLAN_Post_Premoderation.md
// §6): pending posts are invisible to everyone but author/staff in every read
// path, move no counter, notify nobody until approval; rejection keeps the
// row, an author edit resubmits it; staff are exempt; the master toggle off
// restores today's behaviour exactly.

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

func setPremoderationSetting(t *testing.T, app *tests.TestApp, on bool) {
	t.Helper()
	rec, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || rec == nil {
		t.Fatalf("settings row missing: %v", err)
	}
	rec.Set("enable_post_premoderation", on)
	if err := app.Save(rec); err != nil {
		t.Fatalf("toggle premoderation: %v", err)
	}
}

func enablePremoderation(t *testing.T, app *tests.TestApp) {
	t.Helper()
	setPremoderationSetting(t, app, true)
}

func setCategoryApproval(t *testing.T, app *tests.TestApp, catID string, on bool) {
	t.Helper()
	rec, err := app.FindRecordById(categoriesCollectionName, catID)
	if err != nil || rec == nil {
		t.Fatalf("category missing: %v", err)
	}
	rec.Set("require_post_approval", on)
	if err := app.Save(rec); err != nil {
		t.Fatalf("set category approval: %v", err)
	}
}

func mustUserCounters(t *testing.T, app *tests.TestApp, userID string) (posts, topics int) {
	t.Helper()
	rec, err := app.FindRecordById(usersCollectionName, userID)
	if err != nil || rec == nil {
		t.Fatalf("user missing: %v", err)
	}
	return rec.GetInt("posts_count"), rec.GetInt("topics_count")
}

func mustPostState(t *testing.T, app *tests.TestApp, id string) string {
	t.Helper()
	rec, err := app.FindRecordById(postsCollectionName, id)
	if err != nil || rec == nil {
		t.Fatalf("post missing: %v", err)
	}
	return rec.GetString("moderation_state")
}

func mustTopicProjection(t *testing.T, app *tests.TestApp, id string) (postsCount int, lastPostID string) {
	t.Helper()
	rec, err := app.FindRecordById(topicsCollectionName, id)
	if err != nil || rec == nil {
		t.Fatalf("topic missing: %v", err)
	}
	return rec.GetInt("posts_count"), rec.GetString("last_post_id")
}

func notificationsFor(t *testing.T, app *tests.TestApp, recipientID, notifType string) int {
	t.Helper()
	var row struct {
		Cnt int `db:"cnt"`
	}
	err := app.DB().NewQuery("SELECT COUNT(*) AS cnt FROM notifications WHERE recipient_id = {:r} AND type = {:ty}").
		Bind(dbx.Params{"r": recipientID, "ty": notifType}).One(&row)
	if err != nil {
		t.Fatalf("count notifications: %v", err)
	}
	return row.Cnt
}

func bodyContains(payload any, needle string) bool {
	return strings.Contains(fmt.Sprint(payload), needle)
}

// doJSONWithCookie is doJSON with an explicit Cookie header — the guest
// principal capability cookie (HttpOnly) cannot travel through doJSON's
// Authorization-only shape, and the premoderation guest-author arm reads
// exactly that cookie.
func doJSONWithCookie(t *testing.T, serverURL, method, path, cookie, idemKey, body string) (int, map[string]any) {
	t.Helper()
	var reader io.Reader
	if body != "" {
		reader = bytes.NewReader([]byte(body))
	}
	req, err := http.NewRequest(method, serverURL+path, reader)
	if err != nil {
		t.Fatal(err)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if idemKey != "" {
		req.Header.Set("Idempotency-Key", idemKey)
	}
	if cookie != "" {
		req.Header.Set("Cookie", guestPrincipalCookieName+"="+cookie)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	payload := map[string]any{}
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &payload)
	}
	return res.StatusCode, payload
}

// mintGuestPrincipalCookie creates a fresh guest principal through the real
// endpoint and returns its capability cookie value.
func mintGuestPrincipalCookie(t *testing.T, serverURL, keySuffix string) string {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, serverURL+"/api/aerun/guest/principal", strings.NewReader(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Idempotency-Key", "idem-guest-principal-"+keySuffix)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusCreated && res.StatusCode != http.StatusOK {
		t.Fatalf("mint guest principal: status=%d", res.StatusCode)
	}
	for _, c := range res.Cookies() {
		if c.Name == guestPrincipalCookieName {
			return c.Value
		}
	}
	t.Fatal("mint guest principal: no capability cookie set")
	return ""
}

// firstPostIDOf extracts the opening post id from a createTopic response:
// the envelope's `post_id` is absent on this route (it answers
// {topic, first_post, post, topic_id, request_id}), so the id is read from
// the nested first_post object — the stable place.
func firstPostIDOf(t *testing.T, payload map[string]any) string {
	t.Helper()
	if fp, ok := payload["first_post"].(map[string]any); ok {
		if id, ok := fp["id"].(string); ok && id != "" {
			return id
		}
	}
	if id, ok := payload["post_id"].(string); ok && id != "" {
		return id
	}
	t.Fatalf("no first post id in createTopic response: %v", payload)
	return ""
}

// TestPremoderationReplyVisibilityCountersNotifications is the phase-1
// spine: a pending reply is invisible to a third party and to a guest
// everywhere, moves nothing, notifies nobody — and approval moves all of
// it at once.
func TestPremoderationReplyVisibilityCountersNotifications(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	catID := getGeneralCategoryID(t, app)
	enablePremoderation(t, app)

	st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", tokens["player"], "pm-reply-topic", fmt.Sprintf(`{"category_id":%q,"title":"PM Topic","content":"opening"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("create topic: %d %v", st, payload)
	}
	topicID := payload["topic_id"].(string)
	st, _ = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/topics/"+topicID, tokens["player"], "pm-reply-enable", `{"require_post_approval":true}`)
	if st != http.StatusOK {
		t.Fatalf("enable topic approval: %d", st)
	}
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics/"+topicID+"/subscribe", tokens["moderator"], "pm-sub", `{}`)
	if st != http.StatusOK && st != http.StatusCreated {
		t.Fatalf("subscribe: %d", st)
	}

	basePosts, _ := mustUserCounters(t, app, fixPlayerID)

	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics/"+topicID+"/posts", tokens["player"], "pm-reply-1", `{"content":"secret pending reply"}`)
	if st != http.StatusCreated {
		t.Fatalf("reply: %d %v", st, payload)
	}
	postID := payload["post_id"].(string)
	if got := mustPostState(t, app, postID); got != moderationPending {
		t.Fatalf("reply state = %q, want pending", got)
	}
	if p, _ := mustUserCounters(t, app, fixPlayerID); p != basePosts {
		t.Fatalf("posts_count moved on pending: %d -> %d", basePosts, p)
	}
	if c, _ := mustTopicProjection(t, app, topicID); c != 1 {
		t.Fatalf("topic posts_count = %d, want 1 (opener only)", c)
	}

	_, guestBody := doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics/"+topicID+"/posts", "", "", "")
	if bodyContains(guestBody, "secret pending reply") {
		t.Fatal("guest saw the pending reply in the topic feed")
	}
	_, otherBody := doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics/"+topicID+"/posts", tokens["spectator"], "", "")
	if bodyContains(otherBody, "secret pending reply") {
		t.Fatal("spectator saw the pending reply in the topic feed")
	}
	_, authorBody := doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics/"+topicID+"/posts", tokens["player"], "", "")
	if !bodyContains(authorBody, "secret pending reply") {
		t.Fatal("author does not see own pending reply")
	}
	_, modBody := doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics/"+topicID+"/posts", tokens["moderator"], "", "")
	if !bodyContains(modBody, "secret pending reply") {
		t.Fatal("moderator does not see the pending reply")
	}
	st, _ = doJSON(t, server.URL, http.MethodGet, "/api/aerun/posts/"+postID, "", "", "")
	if st != http.StatusNotFound {
		t.Fatalf("guest deep-link = %d, want 404", st)
	}
	_, profBody := doJSON(t, server.URL, http.MethodGet, "/api/aerun/users/"+fixPlayerID+"/posts", tokens["spectator"], "", "")
	if bodyContains(profBody, "secret pending reply") {
		t.Fatal("spectator saw the pending reply on the profile")
	}
	if n := notificationsFor(t, app, fixModeratorID, "topic_reply"); n != 0 {
		t.Fatalf("subscriber notified before approval: %d", n)
	}

	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+postID+"/approve", tokens["player"], "pm-approve-player", `{}`)
	if st != http.StatusForbidden {
		t.Fatalf("player approve = %d, want 403", st)
	}
	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+postID+"/approve", tokens["moderator"], "pm-approve-1", `{}`)
	if st != http.StatusOK {
		t.Fatalf("approve: %d %v", st, payload)
	}
	if got := mustPostState(t, app, postID); got != moderationApproved {
		t.Fatalf("post-approve state = %q", got)
	}
	if p, _ := mustUserCounters(t, app, fixPlayerID); p != basePosts+1 {
		t.Fatalf("posts_count after approval = %d, want %d", p, basePosts+1)
	}
	if c, last := mustTopicProjection(t, app, topicID); c != 2 || last != postID {
		t.Fatalf("topic after approval: count=%d last=%s, want 2/%s", c, last, postID)
	}
	if n := notificationsFor(t, app, fixModeratorID, "topic_reply"); n != 1 {
		t.Fatalf("subscriber notifications after approval = %d, want 1", n)
	}
	if n := notificationsFor(t, app, fixPlayerID, "post_approved"); n != 1 {
		t.Fatalf("author approval notice = %d, want 1", n)
	}

	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+postID+"/approve", tokens["moderator"], "pm-approve-2", `{}`)
	if st != http.StatusOK {
		t.Fatalf("double approve: %d", st)
	}
	if p, _ := mustUserCounters(t, app, fixPlayerID); p != basePosts+1 {
		t.Fatalf("posts_count moved on double approve: %d", p)
	}
}

// TestPremoderationRejectResubmitAndStaffExempt: rejection keeps the row
// with the reason visible to the author; an author edit returns it to the
// queue with the reason cleared; staff posts are never queued.
func TestPremoderationRejectResubmitAndStaffExempt(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	catID := getGeneralCategoryID(t, app)
	enablePremoderation(t, app)
	setCategoryApproval(t, app, catID, true)

	// Staff are exempt: the moderator's post in this category is approved.
	st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", tokens["moderator"], "pm-staff-topic", fmt.Sprintf(`{"category_id":%q,"title":"Staff Topic","content":"staff opener"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("staff topic: %d %v", st, payload)
	}
	staffTopic := payload["topic_id"].(string)
	staffFirst := firstPostIDOf(t, payload)
	if got := mustPostState(t, app, staffFirst); got != moderationApproved {
		t.Fatalf("staff opener state = %q, want approved (exempt)", got)
	}

	// Player topic in the same category: opener pending, topic hidden.
	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", tokens["player"], "pm-cat-topic", fmt.Sprintf(`{"category_id":%q,"title":"Cat PM Topic","content":"queued opener"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("player topic: %d %v", st, payload)
	}
	topicID := payload["topic_id"].(string)
	openerID := firstPostIDOf(t, payload)
	if got := mustPostState(t, app, openerID); got != moderationPending {
		t.Fatalf("player opener state = %q, want pending", got)
	}
	if c, last := mustTopicProjection(t, app, topicID); c != 0 || last != "" {
		t.Fatalf("hidden topic projection count=%d last=%q, want 0/empty", c, last)
	}

	// Hidden from the public topic list and the single read for a stranger.
	_, listBody := doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics?category_id="+catID, tokens["spectator"], "", "")
	if bodyContains(listBody, "Cat PM Topic") {
		t.Fatal("spectator saw the hidden topic in the list")
	}
	_, getBody := doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics/"+topicID, tokens["spectator"], "", "")
	if bodyContains(getBody, "Cat PM Topic") {
		t.Fatal("spectator read the hidden topic by id")
	}
	// The author still sees it (own topics, direct link).
	_, ownBody := doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics/"+topicID, tokens["player"], "", "")
	if !bodyContains(ownBody, "Cat PM Topic") {
		t.Fatal("author lost their own hidden topic")
	}

	// Per-reader premoderation facts (§4): `moderated` is the topic-level
	// fact (queues ordinary authors), `requires_approval` applies the
	// staff exemption. The reply form keys its two notes off exactly
	// these: moderated+requires → "will be queued"; moderated only →
	// staff immunity note; neither → nothing.
	topicOf := func(body map[string]any) map[string]any {
		if topic, ok := body["topic"].(map[string]any); ok {
			return topic
		}
		return body
	}
	if tp := topicOf(ownBody); tp["moderated"] != true || tp["requires_approval"] != true {
		t.Fatalf("player topic facts: moderated=%v requires_approval=%v, want true/true", tp["moderated"], tp["requires_approval"])
	}
	_, modGetBody := doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics/"+staffTopic, tokens["moderator"], "", "")
	if tp := topicOf(modGetBody); tp["moderated"] != true || tp["requires_approval"] != false {
		t.Fatalf("moderator topic facts: moderated=%v requires_approval=%v, want true/false (exempt)", tp["moderated"], tp["requires_approval"])
	}
	_, unmodBody := doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics/"+staffTopic, tokens["player"], "", "")
	// staffTopic lives in the same approval category, so moderated is true
	// for the player too — read the unmoderated shape from the master-off
	// test instead; here just pin that the fields EXIST for every reader.
	if tp := topicOf(unmodBody); tp["moderated"] == nil || tp["requires_approval"] == nil {
		t.Fatalf("topic facts must be present for every reader: moderated=%v requires_approval=%v", tp["moderated"], tp["requires_approval"])
	}

	// Reject with a reason: row stays, author notified with the reason,
	// author sees the reason on the post payload.
	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+openerID+"/reject", tokens["moderator"], "pm-reject-1", `{"reason":"be kinder"}`)
	if st != http.StatusOK {
		t.Fatalf("reject: %d %v", st, payload)
	}
	if got := mustPostState(t, app, openerID); got != moderationRejected {
		t.Fatalf("state after reject = %q", got)
	}
	if n := notificationsFor(t, app, fixPlayerID, "post_rejected"); n != 1 {
		t.Fatalf("author rejection notice = %d, want 1", n)
	}
	_, authorPosts := doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics/"+topicID+"/posts", tokens["player"], "", "")
	if !bodyContains(authorPosts, "be kinder") {
		t.Fatal("author does not see the rejection reason on their post")
	}
	_, otherPosts := doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics/"+topicID+"/posts", tokens["spectator"], "", "")
	if bodyContains(otherPosts, "queued opener") {
		t.Fatal("spectator saw the rejected opener")
	}

	// Author edit → back to pending, reason cleared.
	st, _ = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/posts/"+openerID, tokens["player"], "pm-resubmit", `{"content":"kinder opener"}`)
	if st != http.StatusOK {
		t.Fatalf("resubmit edit: %d", st)
	}
	if got := mustPostState(t, app, openerID); got != moderationPending {
		t.Fatalf("state after resubmit = %q, want pending", got)
	}
	rec, _ := app.FindRecordById(postsCollectionName, openerID)
	if rec.GetString("moderation_reason") != "" {
		t.Fatalf("reason not cleared on resubmit: %q", rec.GetString("moderation_reason"))
	}

	// Approve the opener: topic becomes public with count 1.
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+openerID+"/approve", tokens["moderator"], "pm-approve-opener", `{}`)
	if st != http.StatusOK {
		t.Fatalf("approve opener: %d", st)
	}
	if c, last := mustTopicProjection(t, app, topicID); c != 1 || last != openerID {
		t.Fatalf("topic after opener approval: count=%d last=%s", c, last)
	}
	_, listBody = doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics?category_id="+catID, tokens["spectator"], "", "")
	if !bodyContains(listBody, "Cat PM Topic") {
		t.Fatal("topic still hidden after opener approval")
	}
	_ = staffTopic
}

// TestPremoderationMasterToggleOffAndQueue: with the master toggle off the
// forum behaves exactly as before (posts approved immediately, no queue),
// and a category toggle switched on while the feature is off only takes
// effect once the master toggle is on. The queue endpoint groups pending
// posts by category; batch-approve approves them in one transaction.
func TestPremoderationMasterToggleOffAndQueue(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	catID := getGeneralCategoryID(t, app)

	// Master OFF (default): category trigger stored but inert.
	setCategoryApproval(t, app, catID, true)
	st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", tokens["player"], "pm-off-topic", fmt.Sprintf(`{"category_id":%q,"title":"Off Topic","content":"off opener"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("create topic (master off): %d %v", st, payload)
	}
	if got := mustPostState(t, app, firstPostIDOf(t, payload)); got != moderationApproved {
		t.Fatalf("master-off opener state = %q, want approved", got)
	}

	// Queue answers enabled=false while the feature is off.
	_, queue := doJSON(t, server.URL, http.MethodGet, "/api/aerun/admin/premoderation", tokens["moderator"], "", "")
	if queue["enabled"] != false {
		t.Fatalf("queue while off = %v", queue)
	}

	// Master ON: the stored category trigger now fires.
	enablePremoderation(t, app)
	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", tokens["player"], "pm-on-topic", fmt.Sprintf(`{"category_id":%q,"title":"On Topic","content":"on opener"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("create topic (master on): %d", st)
	}
	onTopic := payload["topic_id"].(string)
	onOpener := firstPostIDOf(t, payload)
	if got := mustPostState(t, app, onOpener); got != moderationPending {
		t.Fatalf("master-on opener state = %q, want pending", got)
	}
	// Two pending replies in the approved staff topic (use a fresh category
	// topic by the player as the second queue subject is unnecessary —
	// replies in the hidden topic queue too).
	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics/"+onTopic+"/posts", tokens["player"], "pm-on-reply", `{"content":"queued reply"}`)
	if st != http.StatusCreated {
		t.Fatalf("reply in hidden topic: %d %v", st, payload)
	}
	replyID := payload["post_id"].(string)
	if got := mustPostState(t, app, replyID); got != moderationPending {
		t.Fatalf("reply state = %q, want pending", got)
	}
	_ = onTopic

	// Queue: grouped, count covers distinct waiting items (opener + reply).
	_, queue = doJSON(t, server.URL, http.MethodGet, "/api/aerun/admin/premoderation", tokens["moderator"], "", "")
	if queue["enabled"] != true || !bodyContains(queue, "queued reply") {
		t.Fatalf("queue while on = %v", queue)
	}
	if queue["count"] != float64(2) {
		t.Fatalf("queue count = %v, want 2 (opener + reply)", queue["count"])
	}

	// Batch approve (moderator): both approved in one transaction.
	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/batch-approve", tokens["moderator"], "pm-batch", fmt.Sprintf(`{"post_ids":[%q,%q]}`, onOpener, replyID))
	if st != http.StatusOK {
		t.Fatalf("batch approve: %d %v", st, payload)
	}
	if got := mustPostState(t, app, onOpener); got != moderationApproved {
		t.Fatalf("opener after batch = %q", got)
	}
	if got := mustPostState(t, app, replyID); got != moderationApproved {
		t.Fatalf("reply after batch = %q", got)
	}
	if c, last := mustTopicProjection(t, app, onTopic); c != 2 || last != replyID {
		t.Fatalf("topic after batch: count=%d last=%s", c, last)
	}

	// Player cannot open the queue.
	st, _ = doJSON(t, server.URL, http.MethodGet, "/api/aerun/admin/premoderation", tokens["player"], "", "")
	if st != http.StatusForbidden {
		t.Fatalf("player queue = %d, want 403", st)
	}

}

// TestPremoderationHiddenTopicWritesAndReads (phase-3 audit): a hidden topic
// (opener pending) is closed to everyone but its author and staff on EVERY
// surface, not only the topic feed — stats deep-link, post creation, draft
// upsert, subscribe, read-state, and the approved-reply deep links (post,
// profile, vote, reaction). Approving the REPLY first must not count the
// topic, make it public, or stamp the sort date; approving the opener then
// does all three exactly once.
func TestPremoderationHiddenTopicWritesAndReads(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	catID := getGeneralCategoryID(t, app)
	enablePremoderation(t, app)
	setCategoryApproval(t, app, catID, true)

	st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", tokens["player"], "pm3-topic", fmt.Sprintf(`{"category_id":%q,"title":"Hidden Topic","content":"queued opener"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("create topic: %d %v", st, payload)
	}
	topicID := payload["topic_id"].(string)
	openerID := firstPostIDOf(t, payload)
	if got := mustPostState(t, app, openerID); got != moderationPending {
		t.Fatalf("opener state = %q, want pending", got)
	}
	_, baseTopics := mustUserCounters(t, app, fixPlayerID)

	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics/"+topicID+"/posts", tokens["player"], "pm3-reply", `{"content":"queued reply body"}`)
	if st != http.StatusCreated {
		t.Fatalf("author reply in hidden topic: %d %v", st, payload)
	}
	replyID := payload["post_id"].(string)
	if got := mustPostState(t, app, replyID); got != moderationPending {
		t.Fatalf("reply state = %q, want pending", got)
	}

	// A stranger who knows the id gets "not found" everywhere: stats (title
	// leak), post create, draft upsert, subscribe, read-state. Batch
	// read-state skips the hidden id instead of aborting.
	st, body := doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics/"+topicID+"/stats", tokens["spectator"], "", "")
	if st != http.StatusOK || bodyContains(body, "Hidden Topic") {
		t.Fatalf("spectator stats leaked the hidden topic: %d %v", st, body)
	}
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics/"+topicID+"/posts", tokens["spectator"], "pm3-spec-post", `{"content":"intruder reply"}`)
	if st != http.StatusNotFound {
		t.Fatalf("spectator reply in hidden topic = %d, want 404", st)
	}
	st, _ = doJSON(t, server.URL, http.MethodPut, "/api/aerun/topics/"+topicID+"/draft", tokens["spectator"], "pm3-spec-draft", `{"content":"intruder draft"}`)
	if st != http.StatusNotFound {
		t.Fatalf("spectator draft in hidden topic = %d, want 404", st)
	}
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics/"+topicID+"/subscribe", tokens["spectator"], "pm3-spec-sub", `{}`)
	if st != http.StatusNotFound {
		t.Fatalf("spectator subscribe to hidden topic = %d, want 404", st)
	}
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics/"+topicID+"/read", tokens["spectator"], "", `{}`)
	if st != http.StatusNotFound {
		t.Fatalf("spectator read-state on hidden topic = %d, want 404", st)
	}
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/me/topics/read-all", tokens["spectator"], "", fmt.Sprintf(`{"topic_ids":[%q]}`, topicID))
	if st != http.StatusOK {
		t.Fatalf("mark-all with hidden id = %d, want 200 (skip)", st)
	}
	// Approve the REPLY first: approved, but the topic stays hidden — no
	// topic counter, no sort stamp, and the approved reply itself answers
	// 404 to a stranger (deep link, profile, vote, reaction).
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+replyID+"/approve", tokens["moderator"], "pm3-approve-reply", `{}`)
	if st != http.StatusOK {
		t.Fatalf("approve reply first: %d", st)
	}
	if got := mustPostState(t, app, replyID); got != moderationApproved {
		t.Fatalf("reply state after approval = %q, want approved", got)
	}
	if _, topics := mustUserCounters(t, app, fixPlayerID); topics != baseTopics {
		t.Fatalf("topics_count moved when a reply was approved ahead of the opener: %d -> %d", baseTopics, topics)
	}
	topicRec, _ := app.FindRecordById(topicsCollectionName, topicID)
	if !topicRec.GetDateTime("approved_at").IsZero() {
		t.Fatalf("approved_at stamped before the opener was approved: %v", topicRec.GetDateTime("approved_at"))
	}
	st, _ = doJSON(t, server.URL, http.MethodGet, "/api/aerun/posts/"+replyID, tokens["spectator"], "", "")
	if st != http.StatusNotFound {
		t.Fatalf("spectator deep-link to approved reply in hidden topic = %d, want 404", st)
	}
	_, profBody := doJSON(t, server.URL, http.MethodGet, "/api/aerun/users/"+fixPlayerID+"/posts", tokens["spectator"], "", "")
	if bodyContains(profBody, "queued reply body") || bodyContains(profBody, "Hidden Topic") {
		t.Fatal("spectator saw the approved reply (or its topic title) on the profile")
	}
	// Vote: a second player (the spectator role lacks use_reputation, so the
	// route would 403 before the handler — a permission outcome, not a
	// visibility one). With the permission in hand the hidden gate answers.
	otherToken := createTestUser(t, app, "userother000001", "other@example.com", "OtherOne", auth.RolePlayer, auth.StatusActive)
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+replyID+"/vote", otherToken, "pm3-vote", `{"value":1}`)
	if st != http.StatusNotFound {
		t.Fatalf("other-player vote on hidden-topic reply = %d, want 404", st)
	}
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+replyID+"/reactions", tokens["spectator"], "pm3-react", `{"reaction_key":"like"}`)
	if st != http.StatusNotFound {
		t.Fatalf("spectator reaction on hidden-topic reply = %d, want 404", st)
	}

	// Approve the opener: the topic becomes public exactly once and the sort
	// date is stamped (§3).
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+openerID+"/approve", tokens["moderator"], "pm3-approve-opener", `{}`)
	if st != http.StatusOK {
		t.Fatalf("approve opener: %d", st)
	}
	if _, topics := mustUserCounters(t, app, fixPlayerID); topics != baseTopics+1 {
		t.Fatalf("topics_count after opener approval = %d, want %d (exactly once)", topics, baseTopics+1)
	}
	topicRec, _ = app.FindRecordById(topicsCollectionName, topicID)
	if topicRec.GetDateTime("approved_at").IsZero() {
		t.Fatal("approved_at not stamped on opener approval")
	}
	_, listBody := doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics?category_id="+catID, tokens["spectator"], "", "")
	if !bodyContains(listBody, "Hidden Topic") {
		t.Fatal("topic still hidden after opener approval")
	}
	st, _ = doJSON(t, server.URL, http.MethodGet, "/api/aerun/posts/"+replyID, tokens["spectator"], "", "")
	if st != http.StatusOK {
		t.Fatalf("spectator deep-link after opener approval = %d, want 200", st)
	}
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics/"+topicID+"/subscribe", tokens["player"], "pm3-author-sub", `{}`)
	if st != http.StatusOK {
		t.Fatalf("author subscribe: %d", st)
	}
	_, subsBody := doJSON(t, server.URL, http.MethodGet, "/api/aerun/me/subscriptions", tokens["player"], "", "")
	if !bodyContains(subsBody, "Hidden Topic") {
		t.Fatal("author lost their topic from subscriptions after approval")
	}

}

// TestPremoderationSortByApprovalDate (§3): a topic approved out of the
// queue sorts by its APPROVAL date in the recency list, not by when its
// opener was written. A staff topic created just before the approval (with
// a later last_post_created than the pending opener's created) must rank
// BELOW the just-approved one.
func TestPremoderationSortByApprovalDate(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	catID := getGeneralCategoryID(t, app)
	enablePremoderation(t, app)
	setCategoryApproval(t, app, catID, true)

	// Pending topic written first.
	st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", tokens["player"], "pm4-pending", fmt.Sprintf(`{"category_id":%q,"title":"Queued Old Topic","content":"old opener"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("create pending topic: %d %v", st, payload)
	}
	queuedID := payload["topic_id"].(string)
	queuedOpener := firstPostIDOf(t, payload)

	// A public staff topic written a moment later: its last_post_created is
	// strictly after the pending opener's created.
	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", tokens["moderator"], "pm4-public", fmt.Sprintf(`{"category_id":%q,"title":"Public Newer Topic","content":"newer opener"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("create public topic: %d %v", st, payload)
	}
	publicID := payload["topic_id"].(string)

	// Approve the queued opener LAST: by creation order it still carries the
	// older timestamp, by approval date it must win the recency order.
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+queuedOpener+"/approve", tokens["moderator"], "pm4-approve", `{}`)
	if st != http.StatusOK {
		t.Fatalf("approve queued opener: %d", st)
	}

	st, listBody := doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics?category_id="+catID, tokens["spectator"], "", "")
	if st != http.StatusOK {
		t.Fatalf("list topics: %d", st)
	}
	items, ok := listBody["items"].([]any)
	if !ok {
		t.Fatalf("list payload has no items: %v", listBody)
	}
	posOf := func(id string) int {
		for i, raw := range items {
			if m, ok := raw.(map[string]any); ok && m["id"] == id {
				return i
			}
		}
		return -1
	}
	q, p := posOf(queuedID), posOf(publicID)
	if q == -1 || p == -1 {
		t.Fatalf("topics missing from list: queued=%d public=%d body=%v", q, p, listBody)
	}
	if q > p {
		t.Fatalf("just-approved topic must sort above the older public one: queued idx=%d public idx=%d", q, p)
	}
	_ = publicID
}

// TestPremoderationGuestAuthorSeesOwnPendingPost: a guest author is
// recognised by the verified guest principal stamped on their post at
// creation. Their own pending reply must stay visible to THEM in the feed
// and by deep link (the optimistic card must not vanish on the next
// re-read), while another guest — no cookie, a different principal, or a
// tampered one — sees nothing, exactly like an anonymous reader. The
// guest's own hidden topic (pending opener) likewise stays in THEIR
// topic list with pending_approval, and nowhere else.
func TestPremoderationGuestAuthorSeesOwnPendingPost(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	// A guest-zone category: guests may view/create/reply there
	// (seedGuestCategory), and category-level approval queues their posts.
	catID := seedGuestCategory(t, app)
	enablePremoderation(t, app)
	setCategoryApproval(t, app, catID, true)

	// Approved topic the guest replies into: root is exempt from
	// premoderation (opener born approved) and named in the guest zone's
	// allowed_roles. A player's opener here would be born pending and
	// the whole topic hidden — a guest could not reply into it at all.
	st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", tokens["root"], "pm5-staff-topic", fmt.Sprintf(`{"category_id":%q,"title":"Staff Room","content":"staff opener"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("staff topic: %d %v", st, payload)
	}
	topicID := payload["topic_id"].(string)

	ownCookie := mintGuestPrincipalCookie(t, server.URL, "pm5-own")
	otherCookie := mintGuestPrincipalCookie(t, server.URL, "pm5-other")

	st, payload = doJSONWithCookie(t, server.URL, http.MethodPost, "/api/aerun/topics/"+topicID+"/posts", ownCookie, "pm5-guest-reply", `{"content":"my queued guest reply","guest_nickname":"GuestOne"}`)
	if st != http.StatusCreated {
		t.Fatalf("guest reply: %d %v", st, payload)
	}
	postID := payload["post_id"].(string)
	if got := mustPostState(t, app, postID); got != moderationPending {
		t.Fatalf("guest reply state = %q, want pending", got)
	}
	postRec, err := app.FindRecordById(postsCollectionName, postID)
	if err != nil || postRec == nil {
		t.Fatalf("guest reply row missing: %v", err)
	}
	if postRec.GetString("guest_principal_id") == "" {
		t.Fatal("guest reply must carry guest_principal_id (the author arm keys on it)")
	}

	path := "/api/aerun/topics/" + topicID + "/posts"
	_, ownFeed := doJSONWithCookie(t, server.URL, http.MethodGet, path, ownCookie, "", "")
	if !bodyContains(ownFeed, "my queued guest reply") {
		t.Fatal("guest author lost their own pending reply in the feed")
	}
	_, otherFeed := doJSONWithCookie(t, server.URL, http.MethodGet, path, otherCookie, "", "")
	if bodyContains(otherFeed, "my queued guest reply") {
		t.Fatal("another guest saw the pending guest reply")
	}
	_, anonFeed := doJSONWithCookie(t, server.URL, http.MethodGet, path, "", "", "")
	if bodyContains(anonFeed, "my queued guest reply") {
		t.Fatal("anonymous guest saw the pending guest reply")
	}
	tampered := ownCookie[:len(ownCookie)-2] + "xx"
	_, tamperedFeed := doJSONWithCookie(t, server.URL, http.MethodGet, path, tampered, "", "")
	if bodyContains(tamperedFeed, "my queued guest reply") {
		t.Fatal("tampered cookie saw the pending guest reply")
	}

	st, _ = doJSONWithCookie(t, server.URL, http.MethodGet, "/api/aerun/posts/"+postID, ownCookie, "", "")
	if st != http.StatusOK {
		t.Fatalf("guest author deep-link = %d, want 200", st)
	}
	st, _ = doJSONWithCookie(t, server.URL, http.MethodGet, "/api/aerun/posts/"+postID, otherCookie, "", "")
	if st != http.StatusNotFound {
		t.Fatalf("other guest deep-link = %d, want 404", st)
	}

	// The guest's own hidden topic: pending opener, visible only to them
	// (with pending_approval) in the category list.
	st, payload = doJSONWithCookie(t, server.URL, http.MethodPost, "/api/aerun/topics", ownCookie, "pm5-guest-topic", fmt.Sprintf(`{"category_id":%q,"title":"Guest Queued Topic","content":"queued guest opener","guest_nickname":"GuestOne"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("guest topic: %d %v", st, payload)
	}
	guestTopicID := payload["topic_id"].(string)
	if got := mustPostState(t, app, firstPostIDOf(t, payload)); got != moderationPending {
		t.Fatalf("guest opener state = %q, want pending", got)
	}

	listPath := "/api/aerun/topics?category_id=" + catID
	_, ownList := doJSONWithCookie(t, server.URL, http.MethodGet, listPath, ownCookie, "", "")
	if !bodyContains(ownList, "Guest Queued Topic") {
		t.Fatal("guest author lost their hidden topic from the list")
	}
	_, otherList := doJSONWithCookie(t, server.URL, http.MethodGet, listPath, otherCookie, "", "")
	if bodyContains(otherList, "Guest Queued Topic") {
		t.Fatal("another guest saw the hidden guest topic in the list")
	}
	_, ownTopic := doJSONWithCookie(t, server.URL, http.MethodGet, "/api/aerun/topics/"+guestTopicID, ownCookie, "", "")
	if !bodyContains(ownTopic, "Guest Queued Topic") {
		t.Fatal("guest author lost their hidden topic by direct link")
	}
	st, _ = doJSONWithCookie(t, server.URL, http.MethodGet, "/api/aerun/topics/"+guestTopicID, otherCookie, "", "")
	if st != http.StatusOK {
		t.Fatalf("other guest topic read = %d, want deleted-shape 200", st)
	}
	_ = otherCookie
}

// TestPremoderationPublicationOrderIsApprovalOrder: a queued post's
// publication time is the moment the moderator publishes it, and the
// feed order follows that choice — not the authorship order. Two
// pending replies are approved in REVERSE authorship order; the feed
// must show them in approval order, the topic's last_post must be the
// last PUBLISHED one (its approval moment stamped into
// last_post_created), and a batch approval later in the same test
// must publish in submitted order. A rejected→resubmitted→approved
// post proves the axis keys on the approval, not on the older
// rejection stamp sitting in moderated_at.
func TestPremoderationPublicationOrderIsApprovalOrder(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	catID := getGeneralCategoryID(t, app)
	enablePremoderation(t, app)
	setCategoryApproval(t, app, catID, true)

	// Staff opener: born approved, the topic is public from the start.
	st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", tokens["moderator"], "pm6-topic", fmt.Sprintf(`{"category_id":%q,"title":"Pub Order Topic","content":"staff opener"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("staff topic: %d %v", st, payload)
	}
	topicID := payload["topic_id"].(string)
	openerID := firstPostIDOf(t, payload)

	// Two queued replies, authored A then B.
	postReply := func(key, content string) string {
		st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics/"+topicID+"/posts", tokens["player"], key, fmt.Sprintf(`{"content":%q}`, content))
		if st != http.StatusCreated {
			t.Fatalf("reply %s: %d %v", key, st, payload)
		}
		return payload["post_id"].(string)
	}
	idA := postReply("pm6-a", "reply A written first")
	idB := postReply("pm6-b", "reply B written second")
	idC := postReply("pm6-c", "reply C will be rejected then resubmitted")

	// Reject C (moderated_at now holds the rejection moment), author
	// edits it back into the queue, then approve B BEFORE A.
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+idC+"/reject", tokens["moderator"], "pm6-reject-c", `{"reason":"fix it"}`)
	if st != http.StatusOK {
		t.Fatalf("reject C: %d", st)
	}
	st, _ = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/posts/"+idC, tokens["player"], "pm6-resubmit-c", `{"content":"reply C fixed"}`)
	if st != http.StatusOK {
		t.Fatalf("resubmit C: %d", st)
	}

	approve := func(key, id string) {
		st, body := doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+id+"/approve", tokens["moderator"], key, `{}`)
		if st != http.StatusOK {
			t.Fatalf("approve %s: %d %v", id, st, body)
		}
	}
	approve("pm6-approve-b", idB)
	approve("pm6-approve-a", idA)

	feedIDs := func() []string {
		_, body := doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics/"+topicID+"/posts", tokens["spectator"], "", "")
		items, _ := body["items"].([]any)
		ids := make([]string, 0, len(items))
		for _, raw := range items {
			if m, ok := raw.(map[string]any); ok {
				if id, _ := m["id"].(string); id != "" {
					ids = append(ids, id)
				}
			}
		}
		return ids
	}
	posOf := func(ids []string, id string) int {
		for i, x := range ids {
			if x == id {
				return i
			}
		}
		return -1
	}

	ids := feedIDs()
	if posOf(ids, openerID) != 0 {
		t.Fatalf("opener must stay first: %v", ids)
	}
	if posOf(ids, idB) == -1 || posOf(ids, idA) == -1 || posOf(ids, idB) > posOf(ids, idA) {
		t.Fatalf("feed must follow APPROVAL order (B before A), got %v (opener %s A %s B %s)", ids, openerID, idA, idB)
	}
	// C is still pending: invisible to the spectator.
	if posOf(ids, idC) != -1 {
		t.Fatalf("pending C leaked into the public feed: %v", ids)
	}

	// last_post is the last PUBLISHED post (A, approved second) and its
	// stamp is the approval moment, not A's authorship `created`.
	if _, last := mustTopicProjection(t, app, topicID); last != idA {
		t.Fatalf("last_post_id = %s, want %s (last published)", last, idA)
	}
	topicRec, _ := app.FindRecordById(topicsCollectionName, topicID)
	postARec, _ := app.FindRecordById(postsCollectionName, idA)
	if !topicRec.GetDateTime("last_post_created").Equal(postARec.GetDateTime("moderated_at")) {
		t.Fatalf("last_post_created = %v, want A's approval %v (not its created %v)",
			topicRec.GetDateTime("last_post_created"), postARec.GetDateTime("moderated_at"), postARec.GetDateTime("created"))
	}

	// Approve C last: despite carrying the OLDEST authorship time of
	// the three and a rejection stamp in between, it lands at the tail.
	approve("pm6-approve-c", idC)
	ids = feedIDs()
	if posOf(ids, idC) != len(ids)-1 {
		t.Fatalf("C approved last must sit at the feed tail, got %v", ids)
	}
	if _, last := mustTopicProjection(t, app, topicID); last != idC {
		t.Fatalf("last_post_id = %s, want %s after its approval", last, idC)
	}

	// Batch approval publishes in SUBMITTED order: D then E submitted
	// as [E, D] must land E before D even inside one transaction.
	idD := postReply("pm6-d", "reply D")
	idE := postReply("pm6-e", "reply E")
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/batch-approve", tokens["moderator"], "pm6-batch", fmt.Sprintf(`{"post_ids":[%q,%q]}`, idE, idD))
	if st != http.StatusOK {
		t.Fatalf("batch approve: %d", st)
	}
	ids = feedIDs()
	if posOf(ids, idE) == -1 || posOf(ids, idD) == -1 || posOf(ids, idE) > posOf(ids, idD) {
		t.Fatalf("batch must publish in submitted order (E before D), got %v", ids)
	}
	if _, last := mustTopicProjection(t, app, topicID); last != idD {
		t.Fatalf("last_post_id = %s, want %s (batch tail)", last, idD)
	}
}
