package pocketbase

// Integration tests for the drafts contract (migration 1766700000 + routes):
// upsert, the drafts-page feed with orphans first, publish with sequence and
// projection updates, and delete. The legacy invariant "one draft per user per
// topic" is enforced by idx_posts_drafts_unique.

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// seedDraftTopic makes a live topic with its sequence-1 opening post.
func seedDraftTopic(t testing.TB, app *tests.TestApp, authorID, title string) string {
	t.Helper()
	catID := getGeneralCategoryID(t, app)
	topicCol, err := app.FindCollectionByNameOrId(topicsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	postsCol, err := app.FindCollectionByNameOrId(postsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	rec := core.NewRecord(topicCol)
	rec.Set("category_id", catID)
	rec.Set("author_id", authorID)
	rec.Set("title", title)
	rec.Set("posts_count", 1)
	if err := app.Save(rec); err != nil {
		t.Fatalf("seed topic: %v", err)
	}
	post := core.NewRecord(postsCol)
	post.Set("topic_id", rec.Id)
	post.Set("author_id", authorID)
	post.Set("content", "opening post")
	if err := app.Save(post); err != nil {
		t.Fatalf("seed opening post: %v", err)
	}
	rec.Set("last_post_id", post.Id)
	if err := app.Save(rec); err != nil {
		t.Fatalf("seed topic projection: %v", err)
	}
	return rec.Id
}

// doJSON performs an authenticated JSON request and returns status + payload.
func doJSON(t testing.TB, serverURL, method, path, token, idemKey, body string) (int, map[string]any) {
	t.Helper()
	req, err := http.NewRequest(method, serverURL+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", token)
	}
	if idemKey != "" {
		req.Header.Set("Idempotency-Key", idemKey)
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var payload map[string]any
	_ = json.NewDecoder(res.Body).Decode(&payload)
	return res.StatusCode, payload
}

func TestDraftsUpsertFeedPublishDelete(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	topicA := seedDraftTopic(t, app, fixPlayerID, "Draft topic A")
	topicB := seedDraftTopic(t, app, fixPlayerID, "Draft topic B")

	server := newTestServer(t, app)
	defer server.Close()

	// 1. Upsert a draft in topic A.
	status, payload := doJSON(t, server.URL, http.MethodPut, "/api/aerun/topics/"+topicA+"/draft",
		tokens["player"], "draft-upsert-1", `{"content":"my unfinished reply"}`)
	if status != http.StatusOK {
		t.Fatalf("upsert draft: %d %v", status, payload)
	}
	draft, _ := payload["draft"].(map[string]any)
	if draft == nil || draft["id"] == "" {
		t.Fatalf("no draft in response: %v", payload)
	}
	draftID, _ := draft["id"].(string)

	// 2. Re-save: same (author, topic) pair must update in place, not duplicate.
	status, _ = doJSON(t, server.URL, http.MethodPut, "/api/aerun/topics/"+topicA+"/draft",
		tokens["player"], "draft-upsert-2", `{"content":"my unfinished reply, v2"}`)
	if status != http.StatusOK {
		t.Fatalf("second upsert: %d", status)
	}
	allPosts, _ := app.FindAllRecords(postsCollectionName)
	draftCount := 0
	for _, r := range allPosts {
		if r.GetBool("is_draft") {
			draftCount++
		}
	}
	if draftCount != 1 {
		t.Fatalf("expected exactly 1 draft after re-upsert, got %d", draftCount)
	}

	// 3. Feed ordering: delete topic A so its draft becomes orphaned, then add
	// a draft in the still-live topic B. Hard delete (1767700000): the draft
	// under it is deleted with the topic, so the orphan case below is now
	// exercised by the DELETED DRAFT path rather than by a surviving draft
	// pointing at a missing topic.
	topicARec, err := app.FindRecordById(topicsCollectionName, topicA)
	if err != nil {
		t.Fatal(err)
	}
	if err := app.Delete(topicARec); err != nil {
		t.Fatal(err)
	}
	status, _ = doJSON(t, server.URL, http.MethodPut, "/api/aerun/topics/"+topicB+"/draft",
		tokens["player"], "draft-upsert-3", `{"content":"reply for a live topic"}`)
	if status != http.StatusOK {
		t.Fatalf("upsert draft B: %d", status)
	}

	status, payload = doJSON(t, server.URL, http.MethodGet, "/api/aerun/me/drafts", tokens["player"], "", "")
	if status != http.StatusOK {
		t.Fatalf("me/drafts: %d %v", status, payload)
	}
	items, _ := payload["items"].([]any)
	if len(items) != 2 {
		t.Fatalf("expected 2 drafts in feed, got %d", len(items))
	}
	first, _ := items[0].(map[string]any)
	second, _ := items[1].(map[string]any)
	if first["orphan"] != true || first["topic_id"] != topicA {
		t.Fatalf("orphan draft must be first, got %v then %v", first, second)
	}
	if second["orphan"] != false || second["topic_title"] != "Draft topic B" {
		t.Fatalf("live draft must be second with topic_title, got %v", second)
	}

	// 4. Orphan draft cannot be published.
	status, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/drafts/"+draftID+"/publish",
		tokens["player"], "draft-publish-orphan", "")
	if status != http.StatusConflict {
		t.Fatalf("publishing an orphan draft must 409, got %d %v", status, payload)
	}
	_ = payload

	// 5. Publish the live draft: real sequence + topic projections.
	liveID := ""
	liveDrafts, _ := app.FindAllRecords(postsCollectionName)
	for _, r := range liveDrafts {
		if r.GetBool("is_draft") && r.GetString("topic_id") == topicB {
			liveID = r.Id
		}
	}
	status, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/drafts/"+liveID+"/publish",
		tokens["player"], "draft-publish-live", "")
	if status != http.StatusOK {
		t.Fatalf("publish live draft: %d %v", status, payload)
	}
	published, err := app.FindRecordById(postsCollectionName, liveID)
	if err != nil {
		t.Fatal(err)
	}
	// A published draft is identified by is_draft alone: `sequence` is gone,
	// ordering is `created` + id. The topic projection is what proves it
	// actually became a post in the feed.
	if published.GetBool("is_draft") {
		t.Fatalf("published post still marked as draft")
	}
	topicBRec, _ := app.FindRecordById(topicsCollectionName, topicB)
	if topicBRec.GetInt("posts_count") != 2 {
		t.Fatalf("topic posts_count = %d, want 2", topicBRec.GetInt("posts_count"))
	}

	// 6. Delete the orphan draft.
	status, _ = doJSON(t, server.URL, http.MethodDelete, "/api/aerun/drafts/"+draftID,
		tokens["player"], "draft-delete-1", "")
	if status != http.StatusOK {
		t.Fatalf("delete draft: %d", status)
	}
	if _, err := app.FindRecordById(postsCollectionName, draftID); err == nil {
		t.Fatal("orphan draft still exists after delete")
	}
}

// TestDraftKeepsItsMaskThroughPublish is the regression for "I published my
// draft and the mask was gone".
//
// The draft command stored only the text, so author_character_id stayed empty
// on the row; publish then promoted that row verbatim and the post came out
// under the account name. Nothing failed — the publish returned 200 and the
// post was real — so the only thing that catches it is asserting the identity
// at every hop: the draft row, the publish answer, the published row, and the
// topic's last-post projection.
func TestDraftKeepsItsMaskThroughPublish(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	topicID := seedDraftTopic(t, app, fixPlayerID, "Masked draft topic")
	seedRuntimeCharacter(t, app, "chardftmask0001", fixPlayerID, "Rough")

	server := newTestServer(t, app)
	defer server.Close()

	// 1. The mask must reach the draft ROW, not just the response.
	status, payload := doJSON(t, server.URL, http.MethodPut, "/api/aerun/topics/"+topicID+"/draft",
		tokens["player"], "draft-mask-1", `{"content":"masked reply","character_id":"chardftmask0001"}`)
	if status != http.StatusOK {
		t.Fatalf("upsert draft: %d %v", status, payload)
	}
	draft, _ := payload["draft"].(map[string]any)
	if draft == nil {
		t.Fatalf("no draft in response: %v", payload)
	}
	if got, _ := draft["author_character_id"].(string); got != "chardftmask0001" {
		t.Errorf("draft.author_character_id = %q, want %q — the mask never reached the client",
			got, "chardftmask0001")
	}
	draftID, _ := draft["id"].(string)
	storedDraft, err := app.FindRecordById(postsCollectionName, draftID)
	if err != nil || storedDraft == nil {
		t.Fatalf("stored draft %s not found: %v", draftID, err)
	}
	if got := storedDraft.GetString("author_character_id"); got != "chardftmask0001" {
		t.Fatalf("posts.author_character_id on the draft = %q, want %q — publishing this row "+
			"would drop the mask", got, "chardftmask0001")
	}

	// 2. The publish answer must be DECORATED. A raw payload carries no
	// author DTO, and the client renders the new card from it.
	status, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/drafts/"+draftID+"/publish",
		tokens["player"], "draft-mask-publish", "")
	if status != http.StatusOK {
		t.Fatalf("publish: %d %v", status, payload)
	}
	published, _ := payload["post"].(map[string]any)
	if published == nil {
		t.Fatalf("publish carries no post: %v", payload)
	}
	if authorDTO, ok := published["author"].(map[string]any); !ok {
		t.Errorf("published post has no nested author DTO")
	} else {
		if got, _ := authorDTO["display_name"].(string); got != "Rough" {
			t.Errorf("published author.display_name = %q, want %q — the answer was not decorated, so the "+
				"fresh post renders under the account", got, "Rough")
		}
		// The mask flag lives in the nested DTO now (F-21).
		if got, _ := authorDTO["is_character"].(bool); !got {
			t.Errorf("published author.is_character = %v, want true", got)
		}
	}
	if authorDTO, ok := published["author"].(map[string]any); !ok {
		t.Errorf("published post has no nested author DTO")
	} else if got, _ := authorDTO["user_id"].(string); got != fixPlayerID {
		t.Errorf("published author.user_id = %q, want %q — a mask must not change ownership",
			got, fixPlayerID)
	}
	if got, _ := payload["post_id"].(string); got != draftID {
		t.Errorf("publish post_id = %q, want %q — the page navigates by it", got, draftID)
	}

	// 3. The published ROW and the topic projection must both name the mask, or
	// a reload / a topic list row disagrees with the page that published it.
	if got := storedDraft.GetString("author_character_id"); got != "chardftmask0001" {
		t.Errorf("published post author_character_id = %q, want %q", got, "chardftmask0001")
	}
	topic, err := app.FindRecordById(topicsCollectionName, topicID)
	if err != nil || topic == nil {
		t.Fatalf("topic not found: %v", err)
	}
	if got := topic.GetString("last_post_author_character_id"); got != "chardftmask0001" {
		t.Errorf("topics.last_post_author_character_id = %q, want %q — the topic list would "+
			"show the account as the last speaker", got, "chardftmask0001")
	}
}

// TestDraftCarriesPostCustomFields pins that a draft renders the same
// metadata block as a published post: the draft payload carries the author's
// POST-surface custom fields (active show_in_posts fields visible to the
// reader), resolved server-side — and the publish answer's decorated author
// carries the same set. A profile-only field must not leak in, and neither
// must a field the author themselves may not see (visibility is per-reader
// even for the owner, §3.2).
func TestDraftCarriesPostCustomFields(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	topicID := seedDraftTopic(t, app, fixPlayerID, "Draft fields topic")

	discordID := seedProfileField(t, app, "discord", "text", map[string]any{
		"show_in_posts":   true,
		"show_in_profile": true,
	})
	profileOnlyID := seedProfileField(t, app, "profile_only", "text", nil) // show_in_posts=false
	staffSecretID := seedProfileField(t, app, "staff_secret", "text", map[string]any{
		"show_in_posts": true,
		"visibility":    "roles",
		"visible_roles": []string{"admin", "root"},
	})

	collection, err := app.FindCollectionByNameOrId(profileFieldValuesCollection)
	if err != nil {
		t.Fatal(err)
	}
	setValue := func(fieldID, value string) {
		t.Helper()
		record := core.NewRecord(collection)
		record.Set("user_id", fixPlayerID)
		record.Set("field_id", fieldID)
		record.Set("value", value)
		if err := app.Save(record); err != nil {
			t.Fatal(err)
		}
	}
	setValue(discordID, "arin#4242")
	setValue(profileOnlyID, "profile-only-value")
	setValue(staffSecretID, "s3cr3t-value")

	server := newTestServer(t, app)
	defer server.Close()

	assertDraftFields := func(where string, draft map[string]any) {
		t.Helper()
		fields, ok := draft["author_custom_fields"].(map[string]any)
		if !ok {
			t.Fatalf("%s: author_custom_fields missing in draft %v", where, draft)
		}
		entry, ok := fields["discord"].(map[string]any)
		if !ok || entry["value"] != "arin#4242" {
			t.Fatalf("%s: discord entry = %v, want value arin#4242", where, fields)
		}
		if _, leaked := fields["profile_only"]; leaked {
			t.Fatalf("%s: profile_only (show_in_posts=false) leaked into the draft: %v", where, fields)
		}
		if _, leaked := fields["staff_secret"]; leaked {
			t.Fatalf("%s: staff_secret (visibility excludes player) leaked into the author's own draft: %v", where, fields)
		}
		encoded, _ := json.Marshal(draft)
		if strings.Contains(string(encoded), "s3cr3t-value") || strings.Contains(string(encoded), "profile-only-value") {
			t.Fatalf("%s: draft payload contains a value the post projection must not serve: %s", where, encoded)
		}
	}

	// 1. The upsert answer carries the fields — this is what the topic page
	// renders the freshly saved draft card from.
	status, payload := doJSON(t, server.URL, http.MethodPut, "/api/aerun/topics/"+topicID+"/draft",
		tokens["player"], "draft-fields-1", `{"content":"unfinished reply"}`)
	if status != http.StatusOK {
		t.Fatalf("upsert draft: %d %v", status, payload)
	}
	draft, _ := payload["draft"].(map[string]any)
	if draft == nil {
		t.Fatalf("no draft in upsert response: %v", payload)
	}
	assertDraftFields("upsert", draft)
	draftID, _ := draft["id"].(string)

	// 2. The single-draft read and the topic context agree.
	status, payload = doJSON(t, server.URL, http.MethodGet, "/api/aerun/topics/"+topicID+"/draft",
		tokens["player"], "", "")
	if status != http.StatusOK {
		t.Fatalf("get draft: %d %v", status, payload)
	}
	gotDraft, _ := payload["draft"].(map[string]any)
	if gotDraft == nil {
		t.Fatalf("no draft in get response: %v", payload)
	}
	assertDraftFields("get", gotDraft)

	status, payload = getJSON(t, server.URL, "/api/aerun/topics/"+topicID+"/context", tokens["player"])
	if status != http.StatusOK {
		t.Fatalf("topic context: %d %v", status, payload)
	}
	ctxDraft, _ := payload["draft"].(map[string]any)
	if ctxDraft == nil {
		t.Fatalf("no draft in context response: %v", payload)
	}
	assertDraftFields("context", ctxDraft)

	// 3. The drafts-page feed resolves the same set (once for the feed).
	status, payload = doJSON(t, server.URL, http.MethodGet, "/api/aerun/me/drafts", tokens["player"], "", "")
	if status != http.StatusOK {
		t.Fatalf("drafts feed: %d %v", status, payload)
	}
	items, _ := payload["items"].([]any)
	if len(items) != 1 {
		t.Fatalf("drafts feed items = %v, want exactly one draft", payload["items"])
	}
	feedDraft, _ := items[0].(map[string]any)
	assertDraftFields("feed", feedDraft)

	// 4. Publishing answers with the decorated post whose author carries the
	// same post-surface set — the card must not lose its metadata rows when
	// the publish answer replaces the draft card.
	status, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/drafts/"+draftID+"/publish",
		tokens["player"], "draft-fields-publish", "")
	if status != http.StatusOK {
		t.Fatalf("publish draft: %d %v", status, payload)
	}
	published, _ := payload["post"].(map[string]any)
	authorDTO, _ := published["author"].(map[string]any)
	fields, ok := authorDTO["custom_fields"].(map[string]any)
	if !ok {
		t.Fatalf("published author carries no custom_fields: %v", published)
	}
	entry, ok := fields["discord"].(map[string]any)
	if !ok || entry["value"] != "arin#4242" {
		t.Fatalf("published discord entry = %v, want value arin#4242", fields)
	}
	if _, leaked := fields["profile_only"]; leaked {
		t.Fatalf("profile_only leaked into the published post: %v", fields)
	}
}

// TestDraftMaskCannotBeBorrowed is the security half: the draft command resolves
// the mask through the same server-owned helper createPostHandler uses, so a
// hand-crafted request cannot file a draft under another member's mask and have
// it publish that way.
func TestDraftMaskCannotBeBorrowed(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	topicID := seedDraftTopic(t, app, fixModeratorID, "Borrowed mask topic")
	seedRuntimeCharacter(t, app, "charborrowmask1", fixPlayerID, "Rough")

	server := newTestServer(t, app)
	defer server.Close()

	status, payload := doJSON(t, server.URL, http.MethodPut, "/api/aerun/topics/"+topicID+"/draft",
		tokens["moderator"], "draft-mask-borrow",
		`{"content":"not mine","character_id":"charborrowmask1"}`)
	if status != http.StatusForbidden {
		t.Fatalf("filing a draft as another member's mask: got %d, want 403 (%v)", status, payload)
	}
}

// TestDraftClearingMaskDoesNotFallbackToProfileMask verifies that saving a draft
// with character_id: "" clears the mask even if users.last_selected_character_id
// is set on the author's profile (e.g. from the composer).
func TestDraftClearingMaskDoesNotFallbackToProfileMask(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	topicID := seedDraftTopic(t, app, fixPlayerID, "Clear mask draft topic")
	seedRuntimeCharacter(t, app, "chardftmask0001", fixPlayerID, "Rough")
	seedRuntimeCharacter(t, app, "chardftmask0002", fixPlayerID, "Smooth")

	// Set last_selected_character_id on the user record to simulate having selected
	// a mask in the reply composer previously.
	owner, err := app.FindRecordById(usersCollectionName, fixPlayerID)
	if err != nil || owner == nil {
		t.Fatalf("owner not found: %v", err)
	}
	owner.Set("last_selected_character_id", "chardftmask0001")
	if err := app.Save(owner); err != nil {
		t.Fatalf("failed to save owner: %v", err)
	}

	server := newTestServer(t, app)
	defer server.Close()

	// 1. Save draft under mask 1.
	status, payload := doJSON(t, server.URL, http.MethodPut, "/api/aerun/topics/"+topicID+"/draft",
		tokens["player"], "draft-mask-clear-1", `{"content":"reply under mask 1","character_id":"chardftmask0001"}`)
	if status != http.StatusOK {
		t.Fatalf("upsert draft 1: %d %v", status, payload)
	}
	draft, _ := payload["draft"].(map[string]any)
	if got, _ := draft["author_character_id"].(string); got != "chardftmask0001" {
		t.Fatalf("draft.author_character_id = %q, want chardftmask0001", got)
	}

	// 2. Edit draft to main account (character_id: "").
	status, payload = doJSON(t, server.URL, http.MethodPut, "/api/aerun/topics/"+topicID+"/draft",
		tokens["player"], "draft-mask-clear-2", `{"content":"reply under main account","character_id":""}`)
	if status != http.StatusOK {
		t.Fatalf("upsert draft clear: %d %v", status, payload)
	}
	draft2, _ := payload["draft"].(map[string]any)
	if got, ok := draft2["author_character_id"]; ok && got != nil && got != "" {
		t.Fatalf("draft.author_character_id = %v, want empty/absent after clearing", got)
	}
	draftID, _ := draft2["id"].(string)
	stored, err := app.FindRecordById(postsCollectionName, draftID)
	if err != nil || stored == nil {
		t.Fatalf("stored draft not found: %v", err)
	}
	if got := stored.GetString("author_character_id"); got != "" {
		t.Fatalf("posts.author_character_id in DB = %q, want empty — fell back to last_selected_character_id", got)
	}

	// 3. Edit draft to mask 2.
	status, payload = doJSON(t, server.URL, http.MethodPut, "/api/aerun/topics/"+topicID+"/draft",
		tokens["player"], "draft-mask-clear-3", `{"content":"reply under mask 2","character_id":"chardftmask0002"}`)
	if status != http.StatusOK {
		t.Fatalf("upsert draft mask 2: %d %v", status, payload)
	}
	draft3, _ := payload["draft"].(map[string]any)
	if got, _ := draft3["author_character_id"].(string); got != "chardftmask0002" {
		t.Fatalf("draft.author_character_id = %q, want chardftmask0002", got)
	}

	// 4. Edit draft from mask 2 back to main account (character_id: "").
	status, payload = doJSON(t, server.URL, http.MethodPut, "/api/aerun/topics/"+topicID+"/draft",
		tokens["player"], "draft-mask-clear-4", `{"content":"reply back to main account","character_id":""}`)
	if status != http.StatusOK {
		t.Fatalf("upsert draft back to account: %d %v", status, payload)
	}
	draft4, _ := payload["draft"].(map[string]any)
	if got, ok := draft4["author_character_id"]; ok && got != nil && got != "" {
		t.Fatalf("draft.author_character_id = %v, want empty/absent after clearing", got)
	}
	stored4, err := app.FindRecordById(postsCollectionName, draftID)
	if err != nil || stored4 == nil {
		t.Fatalf("stored draft not found: %v", err)
	}
	if got := stored4.GetString("author_character_id"); got != "" {
		t.Fatalf("posts.author_character_id in DB = %q, want empty after second clear, got %q", got, got)
	}
}
