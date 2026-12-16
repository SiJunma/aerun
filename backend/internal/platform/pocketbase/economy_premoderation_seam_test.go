package pocketbase

// Economy×premoderation seam (new-features integration): approval is the
// publication moment for a premoderated post. A pending post earns no
// automation event and activates no widget; approval enqueues/activates
// exactly once; rejection settles pending widgets (holds released) and
// drops a carried draft spec without ever placing a hold.

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

func seamCount(t *testing.T, app *tests.TestApp, table, where string, params dbx.Params) int {
	t.Helper()
	var row struct {
		Cnt int `db:"cnt"`
	}
	if err := app.DB().NewQuery("SELECT COUNT(*) AS cnt FROM " + table + " WHERE " + where).Bind(params).One(&row); err != nil {
		t.Fatalf("count %s: %v", table, err)
	}
	return row.Cnt
}

func seamEventsForPost(t *testing.T, app *tests.TestApp, postID, typ string) int {
	t.Helper()
	return seamCount(t, app, economyEventsCollection, "post_id = {:p} AND type = {:ty}", dbx.Params{"p": postID, "ty": typ})
}

func seamWidgetsForPost(t *testing.T, app *tests.TestApp, postID string) []*core.Record {
	t.Helper()
	rows, err := app.FindAllRecords(economyWidgetsCollection, dbx.HashExp{"post_id": postID})
	if err != nil {
		t.Fatalf("post widgets: %v", err)
	}
	return rows
}

func seamActiveHolds(t *testing.T, app *tests.TestApp, userID string) int {
	t.Helper()
	return seamCount(t, app, economyHoldsCollection, "user_id = {:u} AND status = 'active'", dbx.Params{"u": userID})
}

// TestEconomyPremoderationSeamStrandedSpecRetry is the seam-1 recovery test
// (new-features остаточный шов 1): activation failure at approval time must
// not strand the carried spec — approval stands, spec stays, and a repeated
// approve activates it exactly once (one widget, one hold, never doubled).
func TestEconomyPremoderationSeamStrandedSpecRetry(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)
	enablePremoderation(t, app)
	catID := getGeneralCategoryID(t, app)
	setCategorySpecialSettings(t, app, catID)

	player, moderator, root := tokens["player"], tokens["moderator"], tokens["root"]
	seamGrant(t, server.URL, root, fixPlayerID, 300, "seamr-seed")

	st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", player, "seamr-topic",
		fmt.Sprintf(`{"category_id":%q,"title":"SeamR Topic","content":"opening post body long enough"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("create topic: %d %v", st, payload)
	}
	topicID := payload["topic_id"].(string)
	st, _ = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/topics/"+topicID, player, "seamr-enable", `{"require_post_approval":true}`)
	if st != http.StatusOK {
		t.Fatalf("enable approval: %d", st)
	}

	offerSpec := fmt.Sprintf(`{"kind":"offer","amount":200,"recipient_id":%q,"caption":"for you"}`, fixModeratorID)
	st, payload = doJSON(t, server.URL, http.MethodPut, "/api/aerun/topics/"+topicID+"/draft", player, "seamr-draft",
		`{"content":"reply with offer","economy_widget":`+offerSpec+`}`)
	if st != http.StatusOK {
		t.Fatalf("save draft: %d %v", st, payload)
	}
	draft, _ := payload["draft"].(map[string]any)
	draftID, _ := draft["id"].(string)
	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/drafts/"+draftID+"/publish", player, "seamr-publish", "")
	if st != http.StatusOK {
		t.Fatalf("publish draft: %d %v", st, payload)
	}
	postID := payload["post_id"].(string)
	if got := mustPostState(t, app, postID); got != moderationPending {
		t.Fatalf("state = %q, want pending", got)
	}

	// Activation must fail now: zero the player's available balance
	// directly (the existing hold-free projection), so the affordability
	// check inside activateWidgetSpec refuses the 200 offer.
	setPlayerBalance(t, app, fixPlayerID, 0)

	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+postID+"/approve", moderator, "seamr-approve-1", `{}`)
	if st != http.StatusOK {
		t.Fatalf("approve with stranded spec: %d", st)
	}
	if got := mustPostState(t, app, postID); got != moderationApproved {
		t.Fatalf("state = %q, want approved (approval must not roll back)", got)
	}
	if rows := seamWidgetsForPost(t, app, postID); len(rows) != 0 {
		t.Fatalf("failed activation created %d widgets, want 0", len(rows))
	}
	if n := seamActiveHolds(t, app, fixPlayerID); n != 0 {
		t.Fatalf("failed activation placed %d holds, want 0", n)
	}
	rec, _ := app.FindRecordById(postsCollectionName, postID)
	if spec, _ := decodeWidgetSpec(rec.Get("economy_widget_spec")); spec == nil {
		t.Fatal("stranded spec cleared despite failed activation — recovery impossible")
	}

	// Restore funds, retry by re-approving: exactly one activation.
	setPlayerBalance(t, app, fixPlayerID, 300)
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+postID+"/approve", moderator, "seamr-approve-2", `{}`)
	if st != http.StatusOK {
		t.Fatalf("retry approve: %d", st)
	}
	rows := seamWidgetsForPost(t, app, postID)
	if len(rows) != 1 || rows[0].GetString("status") != economyLedgerStatusPending {
		t.Fatalf("after retry widgets = %d, want one pending", len(rows))
	}
	if n := seamActiveHolds(t, app, fixPlayerID); n != 1 {
		t.Fatalf("after retry holds = %d, want exactly 1", n)
	}
	rec, _ = app.FindRecordById(postsCollectionName, postID)
	if spec, _ := decodeWidgetSpec(rec.Get("economy_widget_spec")); spec != nil {
		t.Fatal("spec not cleared after successful retry")
	}

	// Third approve is a no-op: still one widget, one hold.
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+postID+"/approve", moderator, "seamr-approve-3", `{}`)
	if st != http.StatusOK {
		t.Fatalf("third approve: %d", st)
	}
	if rows := seamWidgetsForPost(t, app, postID); len(rows) != 1 {
		t.Fatalf("after third approve widgets = %d, want 1", len(rows))
	}
	if n := seamActiveHolds(t, app, fixPlayerID); n != 1 {
		t.Fatalf("after third approve holds = %d, want 1", n)
	}
}

// setPlayerBalance overwrites the wallet projection in tests only (the seam
// retry test needs activation to fail on affordability on demand).
func setPlayerBalance(t *testing.T, app *tests.TestApp, userID string, balance int) {
	t.Helper()
	u, err := app.FindRecordById(usersCollectionName, userID)
	if err != nil || u == nil {
		t.Fatalf("balance target %s: %v", userID, err)
	}
	u.Set("economy_balance", balance)
	if err := app.Save(u); err != nil {
		t.Fatalf("set balance: %v", err)
	}
}

// TestEconomyPremoderationSeamStartupSweep covers the other half of seam-1
// recovery: a stranded spec nobody re-approves converges through the
// startup sweep (retryStrandedWidgetSpecs), exactly once.
func TestEconomyPremoderationSeamStartupSweep(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)
	enablePremoderation(t, app)
	catID := getGeneralCategoryID(t, app)
	setCategorySpecialSettings(t, app, catID)

	player, moderator, root := tokens["player"], tokens["moderator"], tokens["root"]
	seamGrant(t, server.URL, root, fixPlayerID, 300, "seams-seed")

	st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", player, "seams-topic",
		fmt.Sprintf(`{"category_id":%q,"title":"SeamS Topic","content":"opening post body long enough"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("create topic: %d %v", st, payload)
	}
	topicID := payload["topic_id"].(string)
	st, _ = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/topics/"+topicID, player, "seams-enable", `{"require_post_approval":true}`)
	if st != http.StatusOK {
		t.Fatalf("enable approval: %d", st)
	}

	offerSpec := fmt.Sprintf(`{"kind":"offer","amount":200,"recipient_id":%q,"caption":"for you"}`, fixModeratorID)
	st, payload = doJSON(t, server.URL, http.MethodPut, "/api/aerun/topics/"+topicID+"/draft", player, "seams-draft",
		`{"content":"reply with offer","economy_widget":`+offerSpec+`}`)
	if st != http.StatusOK {
		t.Fatalf("save draft: %d %v", st, payload)
	}
	draft, _ := payload["draft"].(map[string]any)
	draftID, _ := draft["id"].(string)
	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/drafts/"+draftID+"/publish", player, "seams-publish", "")
	if st != http.StatusOK {
		t.Fatalf("publish draft: %d %v", st, payload)
	}
	postID := payload["post_id"].(string)

	setPlayerBalance(t, app, fixPlayerID, 0)
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+postID+"/approve", moderator, "seams-approve", `{}`)
	if st != http.StatusOK {
		t.Fatalf("approve: %d", st)
	}
	if rows := seamWidgetsForPost(t, app, postID); len(rows) != 0 {
		t.Fatalf("failed activation created %d widgets, want 0", len(rows))
	}

	setPlayerBalance(t, app, fixPlayerID, 300)
	retryStrandedWidgetSpecs(app)

	rows := seamWidgetsForPost(t, app, postID)
	if len(rows) != 1 || rows[0].GetString("status") != economyLedgerStatusPending {
		t.Fatalf("after sweep widgets = %d, want one pending", len(rows))
	}
	if n := seamActiveHolds(t, app, fixPlayerID); n != 1 {
		t.Fatalf("after sweep holds = %d, want exactly 1", n)
	}
	rec, _ := app.FindRecordById(postsCollectionName, postID)
	if spec, _ := decodeWidgetSpec(rec.Get("economy_widget_spec")); spec != nil {
		t.Fatal("sweep left the spec on the post")
	}

	// A second sweep is a no-op.
	retryStrandedWidgetSpecs(app)
	if rows := seamWidgetsForPost(t, app, postID); len(rows) != 1 {
		t.Fatalf("after second sweep widgets = %d, want 1", len(rows))
	}
	if n := seamActiveHolds(t, app, fixPlayerID); n != 1 {
		t.Fatalf("after second sweep holds = %d, want 1", n)
	}
}

// earns nothing, approval pays exactly once (double approval included),
// rejection pays nothing.
func TestEconomyPremoderationSeamAccrual(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)
	enablePremoderation(t, app)
	catID := getGeneralCategoryID(t, app)
	setCategorySpecialSettings(t, app, catID)
	setCategoryApproval(t, app, catID, true)
	seedRule(t, app, "post_created",
		map[string]any{"min_signs": 10},
		map[string]any{"currency_fixed": 40}, 5)

	player, moderator := tokens["player"], tokens["moderator"]
	st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", player, "seam-topic",
		fmt.Sprintf(`{"category_id":%q,"title":"Seam Topic","content":"opening post body long enough"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("create topic: %d %v", st, payload)
	}
	openerID := firstPostIDOf(t, payload)
	topicID := payload["topic_id"].(string)
	if got := mustPostState(t, app, openerID); got != moderationPending {
		t.Fatalf("opener state = %q, want pending", got)
	}
	if n := seamEventsForPost(t, app, openerID, "post_created"); n != 0 {
		t.Fatalf("pending opener enqueued %d events, want 0", n)
	}
	processEvents(t, app)
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 0 {
		t.Fatalf("pending opener paid %d, want 0", bal)
	}

	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+openerID+"/approve", moderator, "seam-approve-opener", `{}`)
	if st != http.StatusOK {
		t.Fatalf("approve opener: %d", st)
	}
	if n := seamEventsForPost(t, app, openerID, "post_created"); n != 1 {
		t.Fatalf("approved opener enqueued %d events, want 1", n)
	}
	processEvents(t, app)
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 40 {
		t.Fatalf("balance after opener approval = %d, want 40", bal)
	}
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+openerID+"/approve", moderator, "seam-approve-opener-2", `{}`)
	if st != http.StatusOK {
		t.Fatalf("double approve opener: %d", st)
	}
	if n := seamEventsForPost(t, app, openerID, "post_created"); n != 1 {
		t.Fatalf("double approval enqueued %d events total, want 1", n)
	}
	processEvents(t, app)
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 40 {
		t.Fatalf("balance after double approval = %d, want still 40", bal)
	}

	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics/"+topicID+"/posts", player, "seam-reply-1",
		`{"content":"a quite long enough pending reply body"}`)
	if st != http.StatusCreated {
		t.Fatalf("pending reply: %d %v", st, payload)
	}
	replyID := payload["post_id"].(string)
	if got := mustPostState(t, app, replyID); got != moderationPending {
		t.Fatalf("reply state = %q, want pending", got)
	}
	if n := seamEventsForPost(t, app, replyID, "post_created"); n != 0 {
		t.Fatalf("pending reply enqueued %d events, want 0", n)
	}
	processEvents(t, app)
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 40 {
		t.Fatalf("pending reply paid: balance = %d, want still 40", bal)
	}

	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+replyID+"/approve", moderator, "seam-approve-reply", `{}`)
	if st != http.StatusOK {
		t.Fatalf("approve reply: %d", st)
	}
	if n := seamEventsForPost(t, app, replyID, "post_created"); n != 1 {
		t.Fatalf("approved reply enqueued %d events, want 1", n)
	}
	processEvents(t, app)
	if bal, earned := economyBalanceOf(t, app, fixPlayerID); bal != 80 || earned != 80 {
		t.Fatalf("balance after reply approval = %d/%d, want 80/80", bal, earned)
	}
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+replyID+"/approve", moderator, "seam-approve-reply-2", `{}`)
	if st != http.StatusOK {
		t.Fatalf("double approve reply: %d", st)
	}
	processEvents(t, app)
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 80 {
		t.Fatalf("balance after double reply approval = %d, want still 80", bal)
	}

	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics/"+topicID+"/posts", player, "seam-reply-2",
		`{"content":"another quite long enough reply body"}`)
	if st != http.StatusCreated {
		t.Fatalf("second pending reply: %d %v", st, payload)
	}
	rejectedID := payload["post_id"].(string)
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+rejectedID+"/reject", moderator, "seam-reject-reply", `{"reason":"no"}`)
	if st != http.StatusOK {
		t.Fatalf("reject reply: %d", st)
	}
	if n := seamEventsForPost(t, app, rejectedID, "post_created"); n != 0 {
		t.Fatalf("rejected reply enqueued %d events, want 0", n)
	}
	processEvents(t, app)
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 80 {
		t.Fatalf("rejected reply paid: balance = %d, want still 80", bal)
	}
}

func seamGrant(t *testing.T, serverURL string, rootToken, userID string, amount int, key string) {
	t.Helper()
	st, _ := doJSON(t, serverURL, http.MethodPost, "/api/aerun/admin/economy/grant", rootToken, key,
		fmt.Sprintf(`{"user_id":%q,"amount":%d,"reason":"seed"}`, userID, amount))
	if st != http.StatusOK {
		t.Fatalf("seed grant: %d", st)
	}
}

// TestEconomyPremoderationSeamWidgetLifecycle covers the widget half: a
// draft-carried offer spec stays inert while pending (no widget row, no
// hold), activates on approval (hold placed, exactly once), rejection
// settles with the hold released / spec dropped, and outsiders get 404
// on widgets of an invisible post.
func TestEconomyPremoderationSeamWidgetLifecycle(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)
	enablePremoderation(t, app)
	catID := getGeneralCategoryID(t, app)
	setCategorySpecialSettings(t, app, catID)

	player, moderator, root, spectator := tokens["player"], tokens["moderator"], tokens["root"], tokens["spectator"]
	seamGrant(t, server.URL, root, fixPlayerID, 300, "seam-seed")

	st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", player, "seamw-topic",
		fmt.Sprintf(`{"category_id":%q,"title":"SeamW Topic","content":"opening"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("create topic: %d %v", st, payload)
	}
	topicID := payload["topic_id"].(string)
	st, _ = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/topics/"+topicID, player, "seamw-enable", `{"require_post_approval":true}`)
	if st != http.StatusOK {
		t.Fatalf("enable approval: %d", st)
	}

	offerSpec := fmt.Sprintf(`{"kind":"offer","amount":200,"recipient_id":%q,"caption":"for you"}`, fixModeratorID)
	st, payload = doJSON(t, server.URL, http.MethodPut, "/api/aerun/topics/"+topicID+"/draft", player, "seamw-draft",
		`{"content":"reply with offer","economy_widget":`+offerSpec+`}`)
	if st != http.StatusOK {
		t.Fatalf("save draft: %d %v", st, payload)
	}
	draft, _ := payload["draft"].(map[string]any)
	draftID, _ := draft["id"].(string)
	if draftID == "" {
		t.Fatalf("no draft id: %v", payload)
	}
	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/drafts/"+draftID+"/publish", player, "seamw-publish", "")
	if st != http.StatusOK {
		t.Fatalf("publish draft: %d %v", st, payload)
	}
	postID := payload["post_id"].(string)
	if got := mustPostState(t, app, postID); got != moderationPending {
		t.Fatalf("published draft state = %q, want pending", got)
	}
	if rows := seamWidgetsForPost(t, app, postID); len(rows) != 0 {
		t.Fatalf("pending post activated %d widgets, want 0", len(rows))
	}
	if n := seamActiveHolds(t, app, fixPlayerID); n != 0 {
		t.Fatalf("pending post placed %d holds, want 0", n)
	}
	rec, _ := app.FindRecordById(postsCollectionName, postID)
	if rec.Get("economy_widget_spec") == nil {
		t.Fatal("pending post lost its carried widget spec")
	}

	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+postID+"/economy-widgets", spectator, "seamw-outsider",
		fmt.Sprintf(`{"kind":"offer","amount":10,"recipient_id":%q}`, fixPlayerID))
	if st != http.StatusNotFound {
		t.Fatalf("outsider widget on pending post = %d, want 404", st)
	}

	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+postID+"/approve", moderator, "seamw-approve", `{}`)
	if st != http.StatusOK {
		t.Fatalf("approve: %d", st)
	}
	rows := seamWidgetsForPost(t, app, postID)
	if len(rows) != 1 || rows[0].GetString("status") != economyLedgerStatusPending {
		t.Fatalf("after approval widgets = %d rows, want one pending", len(rows))
	}
	if n := seamActiveHolds(t, app, fixPlayerID); n != 1 {
		t.Fatalf("after approval active holds = %d, want 1", n)
	}
	rec, _ = app.FindRecordById(postsCollectionName, postID)
	if spec, _ := decodeWidgetSpec(rec.Get("economy_widget_spec")); spec != nil {
		t.Fatal("spec column not cleared after approval activation")
	}
	widgetID := rows[0].Id

	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+postID+"/approve", moderator, "seamw-approve-2", `{}`)
	if st != http.StatusOK {
		t.Fatalf("double approve: %d", st)
	}
	if rows := seamWidgetsForPost(t, app, postID); len(rows) != 1 {
		t.Fatalf("after double approval widgets = %d, want 1", len(rows))
	}
	if n := seamActiveHolds(t, app, fixPlayerID); n != 1 {
		t.Fatalf("after double approval holds = %d, want 1", n)
	}

	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/economy-widgets/"+widgetID+"/cancel", player, "seamw-cancel", `{}`)
	if st != http.StatusOK {
		t.Fatalf("creator cancel: %d", st)
	}
	if n := seamActiveHolds(t, app, fixPlayerID); n != 0 {
		t.Fatalf("after cancel active holds = %d, want 0", n)
	}

	// Reject path: second draft+spec published pending, then rejected —
	// no widget, no hold, spec cleared, balance untouched.
	st, payload = doJSON(t, server.URL, http.MethodPut, "/api/aerun/topics/"+topicID+"/draft", player, "seamw-draft-2",
		`{"content":"reply to reject","economy_widget":`+offerSpec+`}`)
	if st != http.StatusOK {
		t.Fatalf("save draft 2: %d %v", st, payload)
	}
	draft2, _ := payload["draft"].(map[string]any)
	draft2ID, _ := draft2["id"].(string)
	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/drafts/"+draft2ID+"/publish", player, "seamw-publish-2", "")
	if st != http.StatusOK {
		t.Fatalf("publish draft 2: %d %v", st, payload)
	}
	post2ID := payload["post_id"].(string)
	if got := mustPostState(t, app, post2ID); got != moderationPending {
		t.Fatalf("second post state = %q, want pending", got)
	}
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+post2ID+"/reject", moderator, "seamw-reject", `{"reason":"no"}`)
	if st != http.StatusOK {
		t.Fatalf("reject: %d", st)
	}
	if rows := seamWidgetsForPost(t, app, post2ID); len(rows) != 0 {
		t.Fatalf("rejected post has %d widgets, want 0", len(rows))
	}
	if n := seamActiveHolds(t, app, fixPlayerID); n != 0 {
		t.Fatalf("rejected post left %d holds, want 0", n)
	}
	rec, _ = app.FindRecordById(postsCollectionName, post2ID)
	if spec, _ := decodeWidgetSpec(rec.Get("economy_widget_spec")); spec != nil {
		t.Fatal("rejected post kept its carried spec")
	}
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 300 {
		t.Fatalf("player balance = %d, want untouched 300", bal)
	}
	if bal, _ := economyBalanceOf(t, app, fixModeratorID); bal != 0 {
		t.Fatalf("moderator balance = %d, want 0", bal)
	}
}

// TestTopicListPaginationSkipsHiddenTopics is the seam-2 test (new-features
// остаточный шов 2): with hidden topics interleaved among public ones, a
// public reader's first page must be FULL (the filter runs in the query,
// before LIMIT) and `total` must count only visible topics. The author and
// staff keep seeing their hidden topics with pending_approval.
func TestTopicListPaginationSkipsHiddenTopics(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enablePremoderation(t, app)
	catID := getGeneralCategoryID(t, app)
	setCategorySpecialSettings(t, app, catID)
	setCategoryApproval(t, app, catID, true)

	player, spectator, moderator := tokens["player"], tokens["spectator"], tokens["moderator"]

	// 6 public staff topics, then 3 hidden player topics interleaved by
	// creation time (latest). Page size 5.
	for i := 0; i < 6; i++ {
		st, _ := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", moderator,
			fmt.Sprintf("pm2-pub-%d", i), fmt.Sprintf(`{"category_id":%q,"title":"Public %d","content":"public opener %d"}`, catID, i, i))
		if st != http.StatusCreated {
			t.Fatalf("create public %d: %d", i, st)
		}
	}
	hiddenIDs := make([]string, 0, 3)
	for i := 0; i < 3; i++ {
		st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", player,
			fmt.Sprintf("pm2-hid-%d", i), fmt.Sprintf(`{"category_id":%q,"title":"Hidden %d","content":"hidden opener %d"}`, catID, i, i))
		if st != http.StatusCreated {
			t.Fatalf("create hidden %d: %d %v", i, st, payload)
		}
		hiddenIDs = append(hiddenIDs, payload["topic_id"].(string))
	}

	list := func(token, extra string) (int, map[string]any) {
		return doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics?category_id="+catID+"&limit=5"+extra, token, "", "")
	}

	// Public reader (spectator): page 1 is full, total excludes hidden.
	st, body := list(spectator, "")
	if st != http.StatusOK {
		t.Fatalf("list spectator: %d %v", st, body)
	}
	items, _ := body["items"].([]any)
	if len(items) != 5 {
		t.Fatalf("spectator page1 items = %d, want 5 (full page, no short turn)", len(items))
	}
	if body["total"] != float64(6) {
		t.Fatalf("spectator total = %v, want 6 (hidden excluded)", body["total"])
	}
	for _, raw := range items {
		m, _ := raw.(map[string]any)
		for _, hid := range hiddenIDs {
			if m["id"] == hid {
				t.Fatalf("spectator page1 leaked hidden topic %s", hid)
			}
		}
	}

	// Page 2 (offset mode): the remaining visible topic, still full math.
	st, body = list(spectator, "&page=2")
	if st != http.StatusOK {
		t.Fatalf("list page2: %d", st)
	}
	if items2, _ := body["items"].([]any); len(items2) != 1 {
		t.Fatalf("spectator page2 items = %d, want 1", len(items2))
	}

	// Author: still sees own hidden topics (they sort last — a hidden topic
	// has no approved last post, so its sort key sits at the bottom), flagged
	// pending_approval, and total counts them.
	st, body = list(player, "&page=2")
	if st != http.StatusOK {
		t.Fatalf("list author page2: %d", st)
	}
	items, _ = body["items"].([]any)
	if len(items) != 4 {
		t.Fatalf("author page2 items = %d, want 4 (1 public + 3 own hidden)", len(items))
	}
	foundPending := 0
	for _, raw := range items {
		m, _ := raw.(map[string]any)
		if m["pending_approval"] == true {
			foundPending++
		}
	}
	if foundPending != 3 {
		t.Fatalf("author page2 pending_approval rows = %d, want 3", foundPending)
	}
	if body["total"] != float64(9) {
		t.Fatalf("author total = %v, want 9 (6 public + 3 own hidden)", body["total"])
	}

	// Staff (moderator): sees hidden topics too, total includes them.
	st, body = list(moderator, "")
	if st != http.StatusOK {
		t.Fatalf("list moderator: %d", st)
	}
	if body["total"] != float64(9) {
		t.Fatalf("moderator total = %v, want 9", body["total"])
	}
}
