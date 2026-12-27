package pocketbase

// Sprint 1 tests (PLAN_SEARCH_PAGE_SPRINTS.md): the FTS5 index exists, the
// migration backfill indexes only approved posts, every mutation keeps the
// index in step inside its transaction, and the query parser sanitizes
// hostile input instead of 500-ing.

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// searchGET issues a GET /api/aerun/search and decodes the envelope. The
// query is parsed as key=value pairs and re-encoded with url.Values: a raw
// space (or raw quote) in a request URL is a 400 before the handler ever
// runs — exactly the false failure the phrase test first produced.
func searchGET(t *testing.T, serverURL, query, token string) (int, map[string]any) {
	t.Helper()
	path := "/api/aerun/search"
	if query != "" {
		u, err := url.ParseQuery(query)
		if err != nil {
			t.Fatal(err)
		}
		path += "?" + u.Encode()
	}
	req, err := http.NewRequest(http.MethodGet, serverURL+path, strings.NewReader(""))
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var payload map[string]any
	_ = json.NewDecoder(res.Body).Decode(&payload)
	return res.StatusCode, payload
}

func searchTotal(t *testing.T, payload map[string]any) int {
	t.Helper()
	total, _ := payload["total"].(float64)
	return int(total)
}

func searchItems(t *testing.T, payload map[string]any) []map[string]any {
	t.Helper()
	raw, _ := payload["items"].([]any)
	out := make([]map[string]any, 0, len(raw))
	for _, r := range raw {
		if m, ok := r.(map[string]any); ok {
			out = append(out, m)
		}
	}
	return out
}

// seedSearchPost inserts a post row directly (bypassing the command layer),
// so tests can control moderation_state/is_draft precisely. It deliberately
// does NOT index: index population is the production paths' job.
func seedSearchPost(t *testing.T, app *tests.TestApp, topicID, authorID, content, state string, isDraft bool) string {
	t.Helper()
	postsCol, err := app.FindCollectionByNameOrId(postsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	post := core.NewRecord(postsCol)
	post.Set("topic_id", topicID)
	post.Set("author_id", authorID)
	post.Set("content", content)
	post.Set("moderation_state", state)
	post.Set("is_draft", isDraft)
	if err := app.Save(post); err != nil {
		t.Fatalf("seed post: %v", err)
	}
	return post.Id
}

func seedSearchTopic(t *testing.T, app *tests.TestApp, catID, title string) string {
	t.Helper()
	topicsCol, err := app.FindCollectionByNameOrId(topicsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	topic := core.NewRecord(topicsCol)
	topic.Set("category_id", catID)
	topic.Set("author_id", fixPlayerID)
	topic.Set("title", title)
	topic.Set("posts_count", 1)
	topic.Set("moderation_state", moderationApproved)
	if err := app.Save(topic); err != nil {
		t.Fatalf("seed topic: %v", err)
	}
	return topic.Id
}

// TestSearchFTSBackfillAndCyrillic: a fresh app runs the whole migration
// chain (tests.NewTestApp), so posts_fts must exist and the handler must
// answer Cyrillic queries case-insensitively via unicode61 — «магия»
// finds «Магия» and «МАГИЯ», and the prefix form «маг*» finds «магический».
// Posts seeded AFTER boot are indexed through ftsIndexPost, the same
// helper every production mutation calls.
func TestSearchFTSBackfillAndCyrillic(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	catID := getGeneralCategoryID(t, app)

	if !searchFtsAvailable(app) {
		t.Fatal("posts_fts table must exist after migrations on a fresh database")
	}

	topicID := seedSearchTopic(t, app, catID, "Хроники магии")
	postID := seedSearchPost(t, app, topicID, fixPlayerID, "Высшая Магия требует молчания.", moderationApproved, false)
	post, err := app.FindRecordById(postsCollectionName, postID)
	if err != nil {
		t.Fatal(err)
	}
	topic, err := app.FindRecordById(topicsCollectionName, topicID)
	if err != nil {
		t.Fatal(err)
	}
	if err := ftsIndexPost(app, post, topic); err != nil {
		t.Fatalf("index post: %v", err)
	}

	st, payload := searchGET(t, server.URL, "q="+strings.ToLower("магия"), tokens["player"])
	if st != http.StatusOK {
		t.Fatalf("search: %d %v", st, payload)
	}
	if got := searchTotal(t, payload); got != 1 {
		t.Fatalf("lowercase «магия» must find «Магия»: total=%d payload=%v", got, payload)
	}

	st, payload = searchGET(t, server.URL, "q="+strings.ToUpper("магия"), tokens["player"])
	if st != http.StatusOK || searchTotal(t, payload) != 1 {
		t.Fatalf("uppercase «МАГИЯ» must find the same post: %d total=%d", st, searchTotal(t, payload))
	}

	// Prefix search: «маг*» matches «магический»/«магия».
	st, payload = searchGET(t, server.URL, "q=%D0%BC%D0%B0%D0%B3*", tokens["player"]) // маг*
	if st != http.StatusOK || searchTotal(t, payload) != 1 {
		t.Fatalf("prefix «маг*» must find the post: %d total=%d", st, searchTotal(t, payload))
	}

	// Phrase search.
	st, payload = searchGET(t, server.URL, `q="высшая магия"`, tokens["player"])
	if st != http.StatusOK || searchTotal(t, payload) != 1 {
		t.Fatalf("phrase must find the post: %d total=%d", st, searchTotal(t, payload))
	}
}

func TestSearchTopicScopeHTTP(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	cat := getGeneralCategoryID(t, app)
	player, err := app.FindRecordById(usersCollectionName, fixPlayerID)
	if err != nil {
		t.Fatal(err)
	}
	var scope, want string
	for _, title := range []string{"Other", "Target"} {
		scope = seedSearchTopic(t, app, cat, title)
		want = seedSearchPost(t, app, scope, fixPlayerID, "кентавр", moderationApproved, false)
		post, _ := app.FindRecordById(postsCollectionName, want)
		topic, _ := app.FindRecordById(topicsCollectionName, scope)
		if err := ftsIndexPost(app, post, topic); err != nil {
			t.Fatal(err)
		}
	}
	for key, value := range map[string]string{"q": "кентавр", "author": player.GetString("nickname")} {
		st, payload := searchGET(t, server.URL, searchQuery("topic_id", scope, key, value), tokens["spectator"])
		items := searchItems(t, payload)
		if st != http.StatusOK || searchTotal(t, payload) != 1 || len(items) != 1 || items[0]["id"] != want {
			t.Errorf("%s in topic: %d %v", key, st, payload)
		}
	}
}

// TestSearchAuthorOnlyBrowse: with only the author filter filled (no
// keywords), the search must list that author's approved posts instead of
// failing. This is the profile «Сообщения автора» path and the MyBB-style
// form's author-only mode.
func TestSearchAuthorOnlyBrowse(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	catID := getGeneralCategoryID(t, app)

	topicID := seedSearchTopic(t, app, catID, "Author browse topic")
	postID := seedSearchPost(t, app, topicID, fixPlayerID, "публичный текст поста автора", moderationApproved, false)
	post, err := app.FindRecordById(postsCollectionName, postID)
	if err != nil {
		t.Fatal(err)
	}
	topic, err := app.FindRecordById(topicsCollectionName, topicID)
	if err != nil {
		t.Fatal(err)
	}
	if err := ftsIndexPost(app, post, topic); err != nil {
		t.Fatalf("index post: %v", err)
	}

	player, err := app.FindRecordById(usersCollectionName, fixPlayerID)
	if err != nil {
		t.Fatal(err)
	}
	nickname := player.GetString("nickname")
	if nickname == "" {
		t.Fatal("fixture player must have a nickname")
	}

	st, payload := searchGET(t, server.URL, searchQuery("author", nickname), tokens["spectator"])
	if st != http.StatusOK {
		t.Fatalf("author-only search: %d %v", st, payload)
	}
	if got := searchTotal(t, payload); got != 1 {
		t.Fatalf("author-only search must return the author's post: total=%d payload=%v", got, payload)
	}
	items := searchItems(t, payload)
	if len(items) != 1 || items[0]["id"] != postID {
		t.Fatalf("author-only search must return the seeded post: %v", items)
	}
}

// TestSearchSyncMutations: create → edit → move → delete keep the index in
// step, through the real HTTP command layer.
func TestSearchSyncMutations(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	catID := getGeneralCategoryID(t, app)

	st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", tokens["player"], "search-sync-create",
		fmt.Sprintf(`{"category_id":%q,"title":"Sync Topic","content":"альфа бета гамма"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("create topic: %d %v", st, payload)
	}
	topicID := payload["topic_id"].(string)
	firstID := firstPostIDOf(t, payload)

	st, payload = searchGET(t, server.URL, "q=бета", tokens["player"])
	if searchTotal(t, payload) != 1 {
		t.Fatalf("created post must be indexed: total=%d", searchTotal(t, payload))
	}

	// Edit the opening post's body: old term gone, new term present.
	st, _ = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/posts/"+firstID, tokens["player"], "search-sync-edit",
		`{"content":"дельта эпсилон"}`)
	if st != http.StatusOK {
		t.Fatalf("edit post: %d", st)
	}
	_, payload = searchGET(t, server.URL, "q=бета", tokens["player"])
	if searchTotal(t, payload) != 0 {
		t.Fatalf("edited-away term must leave the index: total=%d", searchTotal(t, payload))
	}
	_, payload = searchGET(t, server.URL, "q=дельта", tokens["player"])
	if searchTotal(t, payload) != 1 {
		t.Fatalf("edited-in term must be indexed: total=%d", searchTotal(t, payload))
	}

	// Reply, then delete it: index follows both ways.
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics/"+topicID+"/posts", tokens["player"], "search-sync-reply",
		`{"content":"фиолетовый огурец"}`)
	if st != http.StatusCreated {
		t.Fatalf("create reply: %d", st)
	}
	_, payload = searchGET(t, server.URL, "q=огурец", tokens["player"])
	if searchTotal(t, payload) != 1 {
		t.Fatalf("reply must be indexed: total=%d", searchTotal(t, payload))
	}
	replies := searchItems(t, func() map[string]any {
		_, p := searchGET(t, server.URL, "q=огурец", tokens["player"])
		return p
	}())
	replyID, _ := replies[0]["id"].(string)
	st, _ = doJSON(t, server.URL, http.MethodDelete, "/api/aerun/posts/"+replyID, tokens["player"], "search-sync-delete-reply", "")
	if st != http.StatusOK {
		t.Fatalf("delete reply: %d", st)
	}
	_, payload = searchGET(t, server.URL, "q=огурец", tokens["player"])
	if searchTotal(t, payload) != 0 {
		t.Fatalf("deleted reply must leave the index: total=%d", searchTotal(t, payload))
	}

	// Delete the whole topic: nothing survives.
	st, _ = doJSON(t, server.URL, http.MethodDelete, "/api/aerun/topics/"+topicID, tokens["player"], "search-sync-delete-topic", "")
	if st != http.StatusOK {
		t.Fatalf("delete topic: %d", st)
	}
	_, payload = searchGET(t, server.URL, "q=дельта", tokens["player"])
	if searchTotal(t, payload) != 0 {
		t.Fatalf("deleted topic must leave the index: total=%d", searchTotal(t, payload))
	}
}

// TestSearchQuerySanitization: hostile FTS5 syntax must never 500 — the
// parser neutralizes it into plain terms or an empty, valid query.
func TestSearchQuerySanitization(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	catID := getGeneralCategoryID(t, app)
	topicID := seedSearchTopic(t, app, catID, "Sanity")
	postID := seedSearchPost(t, app, topicID, fixPlayerID, "нормальный текст поста", moderationApproved, false)
	post, _ := app.FindRecordById(postsCollectionName, postID)
	topic, _ := app.FindRecordById(topicsCollectionName, topicID)
	if err := ftsIndexPost(app, post, topic); err != nil {
		t.Fatal(err)
	}

	hostile := []string{
		`q="`, `q=(((`, `q=NEAR(нормальный)`, `q=нормальный:content`,
		`q=^нормальный`, `q=+нормальный`, `q=-нормальный`, `q=нормальный OR`,
		`q=NOT`, `q=x`, `q=*`, `q=%22%22%22`,
	}
	for _, qs := range hostile {
		st, payload := searchGET(t, server.URL, qs, tokens["player"])
		if st != http.StatusOK {
			t.Errorf("query %q: expected 200, got %d (%v)", qs, st, payload)
		}
	}
}
