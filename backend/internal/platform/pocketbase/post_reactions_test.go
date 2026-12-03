package pocketbase

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

func seedReactionForumFixture(t *testing.T, app *tests.TestApp) (catID, privateCatID, topicID, privateTopicID, playerPostID, modPostID, guestPostID, draftPostID string) {
	t.Helper()

	catCol, err := app.FindCollectionByNameOrId(categoriesCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	pubCat := core.NewRecord(catCol)
	pubCat.Set("name", "Public Reactions")
	pubCat.Set("slug", "public-reactions")
	pubCat.Set("allowed_roles", []string{"guest", "spectator", "player", "moderator", "admin", "root"})
	if err := app.Save(pubCat); err != nil {
		t.Fatal(err)
	}
	catID = pubCat.Id

	privCat := core.NewRecord(catCol)
	privCat.Set("name", "Staff Only")
	privCat.Set("slug", "staff-only")
	privCat.Set("allowed_roles", []string{"moderator", "admin", "root"})
	if err := app.Save(privCat); err != nil {
		t.Fatal(err)
	}
	privateCatID = privCat.Id

	topicCol, err := app.FindCollectionByNameOrId(topicsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	pubTopic := core.NewRecord(topicCol)
	pubTopic.Set("category_id", catID)
	pubTopic.Set("title", "Public Thread")
	pubTopic.Set("author_id", fixPlayerID)
	pubTopic.Set("posts_count", 3)
	if err := app.Save(pubTopic); err != nil {
		t.Fatal(err)
	}
	topicID = pubTopic.Id

	privTopic := core.NewRecord(topicCol)
	privTopic.Set("category_id", privateCatID)
	privTopic.Set("title", "Private Thread")
	privTopic.Set("author_id", fixModeratorID)
	privTopic.Set("posts_count", 1)
	if err := app.Save(privTopic); err != nil {
		t.Fatal(err)
	}
	privateTopicID = privTopic.Id

	postCol, err := app.FindCollectionByNameOrId(postsCollectionName)
	if err != nil {
		t.Fatal(err)
	}

	// Use a fixed base time and add 1 second per post to ensure deterministic
	// ordering in isTopicOpeningPost (which uses ORDER BY created ASC, id ASC).
	// This prevents flakiness where posts created in the same millisecond
	// get randomly ordered by id tiebreaker.
	baseTime, _ := types.ParseDateTime("2026-01-01 12:00:00.000Z")

	p1 := core.NewRecord(postCol)
	p1.Set("topic_id", topicID)
	p1.Set("author_id", fixPlayerID)
	p1.Set("author_kind", authorKindAccount)
	p1.Set("content", "Opening post by player")
	p1.SetRaw("created", baseTime)
	if err := app.Save(p1); err != nil {
		t.Fatal(err)
	}
	playerPostID = p1.Id

	p2 := core.NewRecord(postCol)
	p2.Set("topic_id", topicID)
	p2.Set("author_id", fixModeratorID)
	p2.Set("author_kind", authorKindAccount)
	p2.Set("content", "Reply by mod")
	p2.SetRaw("created", baseTime.Add(1*time.Second))
	if err := app.Save(p2); err != nil {
		t.Fatal(err)
	}
	modPostID = p2.Id

	pGuest := core.NewRecord(postCol)
	pGuest.Set("topic_id", topicID)
	pGuest.Set("author_id", "")
	pGuest.Set("author_kind", authorKindGuest)
	pGuest.Set("guest_display_name", "AnonGuest")
	pGuest.Set("content", "Guest message")
	pGuest.SetRaw("created", baseTime.Add(2*time.Second))
	if err := app.Save(pGuest); err != nil {
		t.Fatal(err)
	}
	guestPostID = pGuest.Id

	pDraft := core.NewRecord(postCol)
	pDraft.Set("topic_id", topicID)
	pDraft.Set("author_id", fixModeratorID)
	pDraft.Set("author_kind", authorKindAccount)
	pDraft.Set("content", "Hidden draft")
	pDraft.Set("is_draft", true)
	pDraft.SetRaw("created", baseTime.Add(3*time.Second))
	if err := app.Save(pDraft); err != nil {
		t.Fatal(err)
	}
	draftPostID = pDraft.Id

	return
}

func mustJSONString(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func TestPostReactionsTogglePermissionsAndAntiSpam(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	_, _, topicID, privateTopicID, playerPostID, modPostID, guestPostID, draftPostID := seedReactionForumFixture(t, app)

	// Add a private post to privateTopicID
	postCol, _ := app.FindCollectionByNameOrId(postsCollectionName)
	privPost := core.NewRecord(postCol)
	privPost.Set("topic_id", privateTopicID)
	privPost.Set("author_id", fixModeratorID)
	privPost.Set("author_kind", authorKindAccount)
	privPost.Set("content", "Private staff post")
	if err := app.Save(privPost); err != nil {
		t.Fatal(err)
	}

	ts := newTestServer(t, app)
	defer ts.Close()

	// 1. Guests can read the catalog, cannot toggle reactions.
	status, catResp := doJSON(t, ts.URL, http.MethodGet, "/api/aerun/reactions/catalog", "", "", "")
	if status != http.StatusOK {
		t.Fatalf("guest GET catalog = %d: %v", status, catResp)
	}
	groups, _ := catResp["groups"].([]any)
	items, _ := catResp["items"].([]any)
	if len(groups) == 0 || len(items) == 0 {
		t.Fatalf("expected seeded groups & items in catalog, got %d / %d", len(groups), len(items))
	}

	status, _ = doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", modPostID), "", "idem-g1", `{"reaction_key":"u_1f525"}`)
	if status != http.StatusUnauthorized && status != http.StatusForbidden {
		t.Fatalf("guest toggle = %d, want 401 or 403", status)
	}

	// 2. Pending & banned cannot react.
	for _, actor := range []string{"pending", "banned"} {
		status, _ = doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", modPostID), tokens[actor], "idem-"+actor, `{"reaction_key":"u_1f525"}`)
		if status != http.StatusForbidden {
			t.Fatalf("%s toggle = %d, want 403", actor, status)
		}
	}

	// 3. Self-reaction is rejected with 403.
	status, _ = doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", playerPostID), tokens["player"], "idem-self", `{"reaction_key":"u_1f525"}`)
	if status != http.StatusForbidden {
		t.Fatalf("self reaction = %d, want 403", status)
	}

	// 4. Draft post is rejected with 404.
	status, _ = doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", draftPostID), tokens["player"], "idem-draft", `{"reaction_key":"u_1f525"}`)
	if status != http.StatusNotFound {
		t.Fatalf("draft reaction = %d, want 404", status)
	}

	// 5. Private category post is rejected for player with 403.
	status, _ = doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", privPost.Id), tokens["player"], "idem-priv", `{"reaction_key":"u_1f525"}`)
	if status != http.StatusForbidden {
		t.Fatalf("private category reaction = %d, want 403", status)
	}

	// 6. Spectator CAN react!
	status, raw := doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", modPostID), tokens["spectator"], "idem-spec-1", `{"reaction_key":"u_1f525"}`)
	if status != http.StatusOK {
		t.Fatalf("spectator react = %d: %v", status, raw)
	}

	// 7. Player reacts to mod's post with 🔥 -> creates 1 notification.
	status, raw = doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", modPostID), tokens["player"], "idem-p1", `{"reaction_key":"u_1f525"}`)
	if status != http.StatusOK {
		t.Fatalf("player react fire = %d: %v", status, raw)
	}
	// Replay same idempotency key -> stays added, does not remove!
	status, replayRaw := doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", modPostID), tokens["player"], "idem-p1", `{"reaction_key":"u_1f525"}`)
	if status != http.StatusOK || replayRaw["action"] != "added" {
		t.Fatalf("idempotency replay failed: status=%d body=%v", status, replayRaw)
	}

	notifCount, err := app.CountRecords(notificationsCollectionName, dbx.HashExp{"recipient_id": fixModeratorID, "type": "post_reaction"})
	if err != nil || notifCount != 2 {
		t.Fatalf("expected 2 post_reaction notifications (spectator + player), got %d (err=%v)", notifCount, err)
	}

	// 8. Anti-spam: Player removes 🔥, archives notification, re-adds 🔥 -> STILL 2 notifications (0 new!).
	status, raw = doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", modPostID), tokens["player"], "idem-p2", `{"reaction_key":"u_1f525"}`)
	if status != http.StatusOK || raw["action"] != "removed" {
		t.Fatalf("remove fire failed: %d %v", status, raw)
	}
	// Archive all moderator notifications
	_, _ = app.DB().NewQuery("UPDATE " + notificationsCollectionName + " SET archived = true WHERE recipient_id = {:uid}").Bind(dbx.Params{"uid": fixModeratorID}).Execute()

	status, raw = doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", modPostID), tokens["player"], "idem-p3", `{"reaction_key":"u_1f525"}`)
	if status != http.StatusOK || raw["action"] != "added" {
		t.Fatalf("re-add fire failed: %d %v", status, raw)
	}
	notifCount, _ = app.CountRecords(notificationsCollectionName, dbx.HashExp{"recipient_id": fixModeratorID, "type": "post_reaction"})
	if notifCount != 2 {
		t.Fatalf("anti-spam violated: expected 2 notifications after re-toggle, got %d", notifCount)
	}

	// 9. Player adds a DIFFERENT reaction ❤️ on the same post -> creates 1 new notification (total 3).
	status, _ = doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", modPostID), tokens["player"], "idem-p4", `{"reaction_key":"u_2764"}`)
	if status != http.StatusOK {
		t.Fatalf("player add heart = %d", status)
	}
	notifCount, _ = app.CountRecords(notificationsCollectionName, dbx.HashExp{"recipient_id": fixModeratorID, "type": "post_reaction"})
	if notifCount != 3 {
		t.Fatalf("expected 3 notifications after new reaction key, got %d", notifCount)
	}

	// 10. Guest post reactions are allowed and emit 0 notifications.
	status, raw = doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", guestPostID), tokens["player"], "idem-guest-post", `{"reaction_key":"u_1f44d"}`)
	if status != http.StatusOK || raw["action"] != "added" {
		t.Fatalf("guest post reaction failed: %d %v", status, raw)
	}

	// 11. Feed decoration & modal endpoint reflect reactions & count order.
	status, listResp := doJSON(t, ts.URL, http.MethodGet, fmt.Sprintf("/api/aerun/topics/%s/posts", topicID), tokens["player"], "", "")
	if status != http.StatusOK {
		t.Fatalf("list posts = %d: %v", status, listResp)
	}
	listJSON := mustJSONString(listResp)
	if !strings.Contains(listJSON, `"u_1f525"`) || !strings.Contains(listJSON, `"u_1f44d"`) {
		t.Fatalf("decorated feed missing expected reaction keys: %s", listJSON)
	}

	status, modalResp := doJSON(t, ts.URL, http.MethodGet, fmt.Sprintf("/api/aerun/posts/%s/reactions", modPostID), tokens["player"], "", "")
	if status != http.StatusOK {
		t.Fatalf("get post reactions = %d: %v", status, modalResp)
	}
	modalTotal, _ := modalResp["total"].(float64)
	modalReactions, _ := modalResp["reactions"].([]any)
	if int(modalTotal) != 3 || len(modalReactions) != 2 {
		t.Fatalf("unexpected modal response: %v", modalResp)
	}
	firstGrp, _ := modalReactions[0].(map[string]any)
	if firstGrp["key"] != "u_1f525" {
		t.Fatalf("expected u_1f525 first (count 2), got %v", firstGrp)
	}

	// 12. Counter isolation: reputation did not change from reactions.
	modRec, _ := app.FindRecordById(usersCollectionName, fixModeratorID)
	postRec, _ := app.FindRecordById(postsCollectionName, modPostID)
	if modRec.GetInt("reputation") != 0 || postRec.GetInt("reputation") != 0 {
		t.Fatalf("reactions moved reputation! mod=%d post=%d", modRec.GetInt("reputation"), postRec.GetInt("reputation"))
	}

	// 13. Realtime signal: topic.reaction written for public topic.
	sigCount, _ := app.CountRecords(realtimeSignalsCollection, dbx.HashExp{"topic": realtimeSignalTopicReaction, "entity_id": topicID})
	if sigCount == 0 {
		t.Fatalf("expected at least one %s signal for public topic %s", realtimeSignalTopicReaction, topicID)
	}
}

func TestPostReactionsNotificationPreference(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	_, _, _, _, _, modPostID, _, _ := seedReactionForumFixture(t, app)

	// Opt moderator out of post_reaction in-app notifications.
	modUser, err := app.FindRecordById(usersCollectionName, fixModeratorID)
	if err != nil {
		t.Fatal(err)
	}
	modUser.Set("settings", map[string]any{
		"notifications": map[string]any{
			"post_reaction": map[string]any{"in_app": false},
		},
	})
	if err := app.Save(modUser); err != nil {
		t.Fatal(err)
	}

	ts := newTestServer(t, app)
	defer ts.Close()

	status, _ := doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", modPostID), tokens["player"], "idem-pref-1", `{"reaction_key":"u_1f525"}`)
	if status != http.StatusOK {
		t.Fatalf("toggle = %d", status)
	}
	cnt, _ := app.CountRecords(notificationsCollectionName, dbx.HashExp{"recipient_id": fixModeratorID, "type": "post_reaction"})
	if cnt != 0 {
		t.Fatalf("expected 0 notifications when opted out, got %d", cnt)
	}
}

func TestPostReactionsMoveAndDeleteSettlement(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	catID, _, topicID, _, _, modPostID, guestPostID, _ := seedReactionForumFixture(t, app)

	// Create a second topic in the same category to move posts into.
	topicCol, _ := app.FindCollectionByNameOrId(topicsCollectionName)
	targetTopic := core.NewRecord(topicCol)
	targetTopic.Set("category_id", catID)
	targetTopic.Set("title", "Target Thread")
	targetTopic.Set("author_id", fixRootID)
	targetTopic.Set("posts_count", 1)
	if err := app.Save(targetTopic); err != nil {
		t.Fatal(err)
	}
	postCol, _ := app.FindCollectionByNameOrId(postsCollectionName)
	targetOpener := core.NewRecord(postCol)
	targetOpener.Set("topic_id", targetTopic.Id)
	targetOpener.Set("author_id", fixRootID)
	targetOpener.Set("author_kind", authorKindAccount)
	targetOpener.Set("content", "Target opener")
	if err := app.Save(targetOpener); err != nil {
		t.Fatal(err)
	}

	ts := newTestServer(t, app)
	defer ts.Close()

	// React on modPostID and guestPostID.
	if status, _ := doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", modPostID), tokens["player"], "idem-m1", `{"reaction_key":"u_1f525"}`); status != http.StatusOK {
		t.Fatal(status)
	}
	if status, _ := doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", guestPostID), tokens["player"], "idem-m2", `{"reaction_key":"u_1f44d"}`); status != http.StatusOK {
		t.Fatal(status)
	}

	notifsBefore, _ := app.CountRecords(notificationsCollectionName, dbx.HashExp{"type": "post_reaction"})

	// Move modPostID to targetTopic -> reactions preserved, topic_id synced, 0 new notifications.
	moveBody := fmt.Sprintf(`{"target_topic_id":%q,"post_ids":[%q]}`, targetTopic.Id, modPostID)
	status, raw := doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/topics/%s/posts/move", topicID), tokens["root"], "idem-move-posts", moveBody)
	if status != http.StatusOK {
		t.Fatalf("move posts = %d: %v", status, raw)
	}
	movedRx, _ := app.FindFirstRecordByFilter(postReactionsCollectionName, "post_id = {:p}", dbx.Params{"p": modPostID})
	if movedRx == nil || movedRx.GetString("topic_id") != targetTopic.Id {
		t.Fatalf("moved reaction topic_id not synced: %+v", movedRx)
	}
	movedNotif, _ := app.FindFirstRecordByFilter(postReactionNotificationsCollectionName, "post_id = {:p}", dbx.Params{"p": modPostID})
	if movedNotif == nil || movedNotif.GetString("topic_id") != targetTopic.Id {
		t.Fatalf("moved reaction notification topic_id not synced: %+v", movedNotif)
	}

	// Delete guestPostID directly -> its reactions and notification rows gone, 0 notifications.
	status, raw = doJSON(t, ts.URL, http.MethodDelete, fmt.Sprintf("/api/aerun/posts/%s", guestPostID), tokens["root"], "idem-del-guest-post", "")
	if status != http.StatusOK {
		t.Fatalf("delete post = %d: %v", status, raw)
	}
	if cnt, _ := app.CountRecords(postReactionsCollectionName, dbx.HashExp{"post_id": guestPostID}); cnt != 0 {
		t.Fatalf("post_reactions left after post delete: %d", cnt)
	}

	// Delete targetTopic -> cleans up moved modPostID's reactions and anti-spam rows.
	status, raw = doJSON(t, ts.URL, http.MethodDelete, fmt.Sprintf("/api/aerun/topics/%s", targetTopic.Id), tokens["root"], "idem-del-target-topic", "")
	if status != http.StatusOK {
		t.Fatalf("delete topic = %d: %v", status, raw)
	}
	if cnt, _ := app.CountRecords(postReactionsCollectionName, dbx.HashExp{"post_id": modPostID}); cnt != 0 {
		t.Fatalf("post_reactions left after topic delete: %d", cnt)
	}
	if cnt, _ := app.CountRecords(postReactionNotificationsCollectionName, dbx.HashExp{"post_id": modPostID}); cnt != 0 {
		t.Fatalf("post_reaction_notifications left after topic delete: %d", cnt)
	}

	notifsAfter, _ := app.CountRecords(notificationsCollectionName, dbx.HashExp{"type": "post_reaction"})
	if notifsAfter != notifsBefore {
		t.Fatalf("move/delete emitted unexpected reaction notifications: before=%d after=%d", notifsBefore, notifsAfter)
	}
}

func TestAdminReactionsCRUDAndDisabledReactionBehavior(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	_, _, _, _, _, modPostID, _, _ := seedReactionForumFixture(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	// Non-admin (player, moderator) cannot access admin reactions.
	for _, actor := range []string{"player", "moderator"} {
		status, _ := doJSON(t, ts.URL, http.MethodGet, "/api/aerun/admin/reactions", tokens[actor], "", "")
		if status != http.StatusForbidden {
			t.Fatalf("%s GET /admin/reactions = %d, want 403", actor, status)
		}
	}

	// Admin creates a group.
	status, grpResp := doJSON(t, ts.URL, http.MethodPost, "/api/aerun/admin/reaction-groups", tokens["root"], "idem-rg-1", `{"slug":"rpg","name":{"en":"RPG","ru":"НРИ"},"icon":"🐉"}`)
	if status != http.StatusOK {
		t.Fatalf("create group = %d: %v", status, grpResp)
	}
	grpObj, _ := grpResp["group"].(map[string]any)
	groupID, _ := grpObj["id"].(string)
	if groupID == "" {
		t.Fatalf("missing group id: %v", grpResp)
	}

	// Multipart upload custom image reaction.
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	part, _ := w.CreateFormFile("image", "custom.png")
	pngBytes := []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82}
	_, _ = part.Write(pngBytes)
	_ = w.WriteField("group_id", groupID)
	_ = w.WriteField("key", "c_dragon")
	_ = w.WriteField("label", `{"en":"Dragon","ru":"Дракон"}`)
	_ = w.WriteField("keywords", "dragon rpg")
	_ = w.Close()

	req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/aerun/admin/reaction-items", &buf)
	req.Header.Set("Content-Type", w.FormDataContentType())
	req.Header.Set("Authorization", tokens["root"])
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	itemRaw, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("upload reaction image = %d: %s", res.StatusCode, itemRaw)
	}
	var itemResp struct {
		Item map[string]any `json:"item"`
	}
	_ = json.Unmarshal(itemRaw, &itemResp)
	itemID, _ := itemResp.Item["id"].(string)

	// Player adds c_dragon, then admin disables c_dragon.
	if st, r := doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", modPostID), tokens["player"], "idem-cd1", `{"reaction_key":"c_dragon"}`); st != http.StatusOK {
		t.Fatalf("add c_dragon = %d: %v", st, r)
	}
	if st, r := doJSON(t, ts.URL, http.MethodPatch, fmt.Sprintf("/api/aerun/admin/reaction-items/%s", itemID), tokens["root"], "", `{"enabled":false}`); st != http.StatusOK {
		t.Fatalf("disable c_dragon = %d: %v", st, r)
	}

	// Disabled reaction disappears from catalog...
	_, catResp := doJSON(t, ts.URL, http.MethodGet, "/api/aerun/reactions/catalog", tokens["player"], "", "")
	if strings.Contains(mustJSONString(catResp), `"c_dragon"`) {
		t.Fatalf("disabled reaction leaked into catalog: %v", catResp)
	}
	// ...spectator CANNOT add disabled reaction...
	if st, _ := doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", modPostID), tokens["spectator"], "idem-cd2", `{"reaction_key":"c_dragon"}`); st != http.StatusBadRequest {
		t.Fatalf("expected 400 when adding disabled reaction, got %d", st)
	}
	// ...but player CAN remove their own disabled reaction!
	if st, r := doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", modPostID), tokens["player"], "idem-cd3", `{"reaction_key":"c_dragon"}`); st != http.StatusOK || r["action"] != "removed" {
		t.Fatalf("failed to remove disabled reaction: %d %v", st, r)
	}

	// Deleting reaction item cleans up & records audit log.
	if st, r := doJSON(t, ts.URL, http.MethodDelete, fmt.Sprintf("/api/aerun/admin/reaction-items/%s", itemID), tokens["root"], "idem-del-item", ""); st != http.StatusOK {
		t.Fatalf("delete reaction item = %d: %v", st, r)
	}
	auditCount, _ := app.CountRecords(auditLogsCollectionName, dbx.HashExp{"action_type": "reaction_item_deleted"})
	if auditCount != 1 {
		t.Fatalf("expected 1 reaction_item_deleted audit row, got %d", auditCount)
	}
	var _ = auth.PermManageReactions
}

func TestPostReactionsUserDeletionCleanup(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	_, _, _, _, playerPostID, modPostID, _, _ := seedReactionForumFixture(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	// Spectator reacts to player's post; player reacts to mod's post.
	if st, _ := doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", playerPostID), tokens["spectator"], "idem-ud-1", `{"reaction_key":"u_1f525"}`); st != http.StatusOK {
		t.Fatalf("spectator react = %d", st)
	}
	if st, _ := doJSON(t, ts.URL, http.MethodPost, fmt.Sprintf("/api/aerun/posts/%s/reactions", modPostID), tokens["player"], "idem-ud-2", `{"reaction_key":"u_2764"}`); st != http.StatusOK {
		t.Fatalf("player react = %d", st)
	}

	// Delete player account with delete_posts=true.
	if st, r := doJSON(t, ts.URL, http.MethodDelete, fmt.Sprintf("/api/aerun/admin/users/%s?delete_posts=true", fixPlayerID), tokens["root"], "idem-del-player", ""); st != http.StatusOK {
		t.Fatalf("admin delete user = %d: %v", st, r)
	}

	// Both reactions on player's deleted post and reactions cast by player must be gone.
	if cnt, _ := app.CountRecords(postReactionsCollectionName, dbx.HashExp{"post_id": playerPostID}); cnt != 0 {
		t.Fatalf("reactions left on deleted user's post: %d", cnt)
	}
	if cnt, _ := app.CountRecords(postReactionsCollectionName, dbx.HashExp{"user_id": fixPlayerID}); cnt != 0 {
		t.Fatalf("reactions cast by deleted user still remain: %d", cnt)
	}
	if cnt, _ := app.CountRecords(postReactionNotificationsCollectionName, dbx.HashExp{"actor_id": fixPlayerID}); cnt != 0 {
		t.Fatalf("reaction notification log rows for deleted actor still remain: %d", cnt)
	}
}
