package pocketbase

import (
	"net/http"
	"testing"
)

// TestPostSettings_GatesAndGameExclusion covers the per-post settings
// (migration 1797400000):
//
//   - hide_edited_note / hide_char_count_chip / exclude_from_game_count are
//     moderation-only: a plain author sending them gets 403, on edit,
//     create and draft save alike.
//   - exclude_from_game_count only works in a game topic: setting it
//     elsewhere is a 400.
//   - Excluding a reply drops the author's game_post_count by one and
//     removes the post from the "game only" profile filter; un-excluding
//     restores both.
//   - A draft saved with the exclusion publishes without moving the counter.
func TestPostSettings_GatesAndGameExclusion(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	server := newTestServer(t, app)
	defer server.Close()

	tokens := seedIdentityFixtures(t, app)
	catID := getGeneralCategoryID(t, app)

	// Enable game topics globally.
	fs, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || fs == nil {
		t.Fatalf("forum_settings missing: %v", err)
	}
	fs.Set("enable_game_topics", true)
	if err := app.Save(fs); err != nil {
		t.Fatalf("save forum_settings: %v", err)
	}

	gameCount := func(uid string) int {
		t.Helper()
		u, err := app.FindRecordById(usersCollectionName, uid)
		if err != nil || u == nil {
			t.Fatalf("user %s missing: %v", uid, err)
		}
		return u.GetInt("game_post_count")
	}

	// Game topic B, flagged by a moderator (chips on too).
	topicBID, firstPostID := createTopicWithDiceAndID(t, server, tokens["player"], catID, "Game topic", "opening post B", "")
	resFlagB := requestJSON(t, server, http.MethodPatch, "/api/aerun/topics/"+topicBID,
		`{"is_game_topic":true,"show_char_count_chips":true}`,
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-postset-flag-b"})
	if resFlagB.StatusCode != http.StatusOK {
		t.Fatalf("flag B as game topic = %d, body %s", resFlagB.StatusCode, readBody(t, resFlagB))
	}
	resFlagB.Body.Close()

	// Player replies in the game topic.
	resReply := requestJSON(t, server, http.MethodPost, "/api/aerun/topics/"+topicBID+"/posts",
		`{"content":"game reply"}`,
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-postset-reply-b"})
	if resReply.StatusCode != http.StatusCreated {
		t.Fatalf("player reply = %d, body %s", resReply.StatusCode, readBody(t, resReply))
	}
	var replyCreated struct {
		Post map[string]any `json:"post"`
	}
	decodeJSON(t, resReply, &replyCreated)
	replyID, _ := replyCreated.Post["id"].(string)
	if replyID == "" {
		t.Fatalf("reply has no id: %#v", replyCreated.Post)
	}
	if got := gameCount(fixPlayerID); got != 1 {
		t.Fatalf("player game_post_count after reply = %d, want 1", got)
	}

	// 1. Plain author CANNOT set post settings on edit.
	resDenied := requestJSON(t, server, http.MethodPatch, "/api/aerun/posts/"+replyID,
		`{"content":"game reply","hide_edited_note":true}`,
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-postset-denied-edit"})
	if resDenied.StatusCode != http.StatusForbidden {
		t.Fatalf("author hide_edited_note = %d, want 403, body %s", resDenied.StatusCode, readBody(t, resDenied))
	}
	resDenied.Body.Close()

	// 2. Plain author CANNOT create a post with the exclusion.
	resDeniedCreate := requestJSON(t, server, http.MethodPost, "/api/aerun/topics/"+topicBID+"/posts",
		`{"content":"sneaky reply","exclude_from_game_count":true}`,
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-postset-denied-create"})
	if resDeniedCreate.StatusCode != http.StatusForbidden {
		t.Fatalf("author create with exclusion = %d, want 403, body %s", resDeniedCreate.StatusCode, readBody(t, resDeniedCreate))
	}
	resDeniedCreate.Body.Close()

	// 3. Moderator excludes the reply: counter drops to 0, filter loses it.
	resExclude := requestJSON(t, server, http.MethodPatch, "/api/aerun/posts/"+replyID,
		`{"content":"game reply","exclude_from_game_count":true}`,
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-postset-exclude"})
	if resExclude.StatusCode != http.StatusOK {
		t.Fatalf("moderator exclude = %d, body %s", resExclude.StatusCode, readBody(t, resExclude))
	}
	var excluded struct {
		Post map[string]any `json:"post"`
	}
	decodeJSON(t, resExclude, &excluded)
	if excluded.Post["exclude_from_game_count"] != true {
		t.Fatalf("excluded post flag = %#v, want true", excluded.Post["exclude_from_game_count"])
	}
	if got := gameCount(fixPlayerID); got != 0 {
		t.Fatalf("player game_post_count after exclusion = %d, want 0", got)
	}
	resFilter := requestJSON(t, server, http.MethodGet, "/api/aerun/users/"+fixPlayerID+"/posts?filter=game", "", nil)
	if resFilter.StatusCode != http.StatusOK {
		t.Fatalf("game filter = %d, body %s", resFilter.StatusCode, readBody(t, resFilter))
	}
	var filtered struct {
		Total int64 `json:"total"`
	}
	decodeJSON(t, resFilter, &filtered)
	if filtered.Total != 1 {
		t.Fatalf("game filter total after exclusion = %d, want 1 (opening post only)", filtered.Total)
	}

	// 4. Moderator un-excludes: counter and filter are restored.
	resInclude := requestJSON(t, server, http.MethodPatch, "/api/aerun/posts/"+replyID,
		`{"content":"game reply","exclude_from_game_count":false}`,
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-postset-include"})
	if resInclude.StatusCode != http.StatusOK {
		t.Fatalf("moderator un-exclude = %d, body %s", resInclude.StatusCode, readBody(t, resInclude))
	}
	resInclude.Body.Close()
	if got := gameCount(fixPlayerID); got != 1 {
		t.Fatalf("player game_post_count after un-exclusion = %d, want 1", got)
	}

	// 5. Moderator sets the display flags; they round-trip on a fresh read.
	resDisplay := requestJSON(t, server, http.MethodPatch, "/api/aerun/posts/"+replyID,
		`{"content":"game reply","hide_edited_note":true,"hide_char_count_chip":true}`,
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-postset-display"})
	if resDisplay.StatusCode != http.StatusOK {
		t.Fatalf("moderator display flags = %d, body %s", resDisplay.StatusCode, readBody(t, resDisplay))
	}
	resDisplay.Body.Close()
	resGet := requestJSON(t, server, http.MethodGet, "/api/aerun/posts/"+replyID, "", nil)
	if resGet.StatusCode != http.StatusOK {
		t.Fatalf("GET post = %d, body %s", resGet.StatusCode, readBody(t, resGet))
	}
	var gotPost struct {
		Post map[string]any `json:"post"`
	}
	decodeJSON(t, resGet, &gotPost)
	if gotPost.Post["hide_edited_note"] != true || gotPost.Post["hide_char_count_chip"] != true {
		t.Fatalf("display flags on read = %#v, want both true", gotPost.Post)
	}

	// 6. Exclusion in a NON-game topic is a 400, for moderator create and edit.
	topicAID, _ := createTopicWithDiceAndID(t, server, tokens["player"], catID, "Plain topic", "opening post A", "")
	resBadCreate := requestJSON(t, server, http.MethodPost, "/api/aerun/topics/"+topicAID+"/posts",
		`{"content":"plain reply","exclude_from_game_count":true}`,
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-postset-bad-create"})
	if resBadCreate.StatusCode != http.StatusBadRequest {
		t.Fatalf("moderator exclude in plain topic (create) = %d, want 400, body %s", resBadCreate.StatusCode, readBody(t, resBadCreate))
	}
	resBadCreate.Body.Close()
	resReplyA := requestJSON(t, server, http.MethodPost, "/api/aerun/topics/"+topicAID+"/posts",
		`{"content":"plain reply"}`,
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-postset-reply-a"})
	if resReplyA.StatusCode != http.StatusCreated {
		t.Fatalf("player plain reply = %d, body %s", resReplyA.StatusCode, readBody(t, resReplyA))
	}
	var replyA struct {
		Post map[string]any `json:"post"`
	}
	decodeJSON(t, resReplyA, &replyA)
	replyAID, _ := replyA.Post["id"].(string)
	resBadEdit := requestJSON(t, server, http.MethodPatch, "/api/aerun/posts/"+replyAID,
		`{"content":"plain reply","exclude_from_game_count":true}`,
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-postset-bad-edit"})
	if resBadEdit.StatusCode != http.StatusBadRequest {
		t.Fatalf("moderator exclude in plain topic (edit) = %d, want 400, body %s", resBadEdit.StatusCode, readBody(t, resBadEdit))
	}
	resBadEdit.Body.Close()

	// 7. A draft saved with the exclusion publishes without moving the counter.
	resDraft := requestJSON(t, server, http.MethodPut, "/api/aerun/topics/"+topicBID+"/draft",
		`{"content":"excluded draft reply","exclude_from_game_count":true,"hide_char_count_chip":true}`,
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-postset-draft"})
	if resDraft.StatusCode != http.StatusOK {
		t.Fatalf("moderator draft with exclusion = %d, body %s", resDraft.StatusCode, readBody(t, resDraft))
	}
	var draftSaved struct {
		Draft map[string]any `json:"draft"`
	}
	decodeJSON(t, resDraft, &draftSaved)
	draftID, _ := draftSaved.Draft["id"].(string)
	if draftID == "" {
		t.Fatalf("draft has no id: %#v", draftSaved.Draft)
	}
	if draftSaved.Draft["exclude_from_game_count"] != true || draftSaved.Draft["hide_char_count_chip"] != true {
		t.Fatalf("draft flags = %#v, want both true", draftSaved.Draft)
	}
	resPublish := requestJSON(t, server, http.MethodPost, "/api/aerun/drafts/"+draftID+"/publish", "",
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-postset-publish"})
	if resPublish.StatusCode != http.StatusOK {
		t.Fatalf("publish excluded draft = %d, body %s", resPublish.StatusCode, readBody(t, resPublish))
	}
	resPublish.Body.Close()
	if got := gameCount(fixModeratorID); got != 0 {
		t.Fatalf("moderator game_post_count after publishing excluded draft = %d, want 0", got)
	}

	// 8. A plain author cannot save a draft with the flags either.
	resDraftDenied := requestJSON(t, server, http.MethodPut, "/api/aerun/topics/"+topicBID+"/draft",
		`{"content":"sneaky draft","exclude_from_game_count":true}`,
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-postset-draft-denied"})
	if resDraftDenied.StatusCode != http.StatusForbidden {
		t.Fatalf("author draft with exclusion = %d, want 403, body %s", resDraftDenied.StatusCode, readBody(t, resDraftDenied))
	}
	resDraftDenied.Body.Close()

	// 9. Excluding the opening post stores the flag but moves no counter:
	// the opener never counted.
	resOpenExclude := requestJSON(t, server, http.MethodPatch, "/api/aerun/posts/"+firstPostID,
		`{"content":"opening post B","exclude_from_game_count":true}`,
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-postset-open-exclude"})
	if resOpenExclude.StatusCode != http.StatusOK {
		t.Fatalf("moderator exclude opening post = %d, body %s", resOpenExclude.StatusCode, readBody(t, resOpenExclude))
	}
	resOpenExclude.Body.Close()
	if got := gameCount(fixPlayerID); got != 1 {
		t.Fatalf("player game_post_count after opening-post exclusion = %d, want 1", got)
	}
}
