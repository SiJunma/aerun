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

// TestEconomyPremoderationSeamAccrual covers the automation half: pending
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
