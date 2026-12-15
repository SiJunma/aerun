package pocketbase

// Sprint 2 security tests (PLAN_SEARCH_PAGE_SPRINTS.md): RBAC category
// isolation, [hide] Zero Leakage (a match only inside an inaccessible
// hide block returns neither the post nor a `total` bump, and the hidden
// text never reaches a snippet), and the premoderation seam — pending is
// unfindable and uncounted, approval publishes it into the index, rejection
// keeps it out, and a hidden topic stays invisible to strangers in search.

import (
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// searchQuery builds an encoded query string from key/value pairs.
func searchQuery(pairs ...string) string {
	v := url.Values{}
	for i := 0; i+1 < len(pairs); i += 2 {
		v.Set(pairs[i], pairs[i+1])
	}
	return v.Encode()
}

// seedSearchCategory creates a category row with an explicit allowed_roles
// list (ADR-1: empty means root-only).
func seedSearchCategory(t *testing.T, app *tests.TestApp, name string, roles []string) string {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(categoriesCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	cat := core.NewRecord(col)
	cat.Set("name", name)
	cat.Set("slug", name)
	cat.Set("allowed_roles", roles)
	if err := app.Save(cat); err != nil {
		t.Fatalf("seed category: %v", err)
	}
	return cat.Id
}

// TestSearchSecurityRBACCategories: a vip-only category's posts are
// invisible to a player and a guest — in global search, in a direct
// category_id search (refused), and uncounted in total.
func TestSearchSecurityRBACCategories(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	vipCat := seedSearchCategory(t, app, "vip-only", []string{"moderator", "admin", "root"})
	topicID := seedSearchTopic(t, app, vipCat, "Vip topic")
	postID := seedSearchPost(t, app, topicID, fixModeratorID, "секретный вайбкод", moderationApproved, false)
	post, _ := app.FindRecordById(postsCollectionName, postID)
	topic, _ := app.FindRecordById(topicsCollectionName, topicID)
	if err := ftsIndexPost(app, post, topic); err != nil {
		t.Fatal(err)
	}

	for _, actor := range []string{"player", ""} {
		token := tokens[actor]
		_, payload := searchGET(t, server.URL, searchQuery("q", "вайбкод"), token)
		if got := searchTotal(t, payload); got != 0 {
			t.Fatalf("actor %q must not find vip-category posts: total=%d", actor, got)
		}
		st, _ := searchGET(t, server.URL, searchQuery("q", "вайбкод", "category_id", vipCat), token)
		if st != http.StatusBadRequest {
			t.Fatalf("actor %q direct category search must be refused: %d", actor, st)
		}
	}

	// A moderator (in the allowed list) finds it.
	_, payload := searchGET(t, server.URL, searchQuery("q", "вайбкод"), tokens["moderator"])
	if got := searchTotal(t, payload); got != 1 {
		t.Fatalf("moderator must find the vip post: total=%d", got)
	}
}

// TestSearchHideZeroLeakage is the Sprint 2 core: the word «дракон» lives
// ONLY inside [hide] — a guest and an ordinary player get total=0 and no
// item; the author and a bypass holder (moderator) find it, and the
// moderator's snippet may contain the hidden text. A public word finds
// the post for everyone, but the snippet never contains the hidden body.
func TestSearchHideZeroLeakage(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	catID := getGeneralCategoryID(t, app)

	topicID := seedSearchTopic(t, app, catID, "Hide topic")
	postID := seedSearchPost(t, app, topicID, fixPlayerID,
		"Публичный текст [hide]секретный пароль дракон внутри[/hide] продолжение", moderationApproved, false)
	post, _ := app.FindRecordById(postsCollectionName, postID)
	topic, _ := app.FindRecordById(topicsCollectionName, topicID)
	if err := ftsIndexPost(app, post, topic); err != nil {
		t.Fatal(err)
	}

	for _, actor := range []string{"", "spectator"} {
		_, payload := searchGET(t, server.URL, searchQuery("q", "дракон"), tokens[actor])
		if got := searchTotal(t, payload); got != 0 {
			t.Fatalf("actor %q: hidden-only match must not leak: total=%d payload=%v", actor, got, payload)
		}
		if len(searchItems(t, payload)) != 0 {
			t.Fatalf("actor %q: hidden-only match must return no items", actor)
		}
	}

	// Author finds it.
	_, payload := searchGET(t, server.URL, searchQuery("q", "дракон"), tokens["player"])
	if got := searchTotal(t, payload); got != 1 {
		t.Fatalf("author must find own hide content: total=%d", got)
	}
	// Moderator holds bypass_hide_tags: finds it, snippet may show it.
	_, payload = searchGET(t, server.URL, searchQuery("q", "дракон"), tokens["moderator"])
	if got := searchTotal(t, payload); got != 1 {
		t.Fatalf("bypass holder must find hide content: total=%d", got)
	}

	// Public word: everyone finds the post, snippet has no hidden body.
	_, payload = searchGET(t, server.URL, searchQuery("q", "публичный"), tokens["spectator"])
	if got := searchTotal(t, payload); got != 1 {
		t.Fatalf("public word must find the post for a spectator: total=%d", got)
	}
	items := searchItems(t, payload)
	if len(items) == 1 {
		snippet, _ := items[0]["snippet"].(string)
		if strings.Contains(snippet, "дракон") || strings.Contains(snippet, "пароль") {
			t.Fatalf("snippet must not contain hidden text: %q", snippet)
		}
		if !strings.Contains(snippet, `<mark class="search-highlight">`) {
			t.Fatalf("snippet must highlight the matched term: %q", snippet)
		}
	}
}

// TestSearchHideThresholdAndAddressee covers [hide=N] (needs N published
// posts) and [hide=@uid] (addressee only): below the threshold / for a
// stranger the post is invisible to search; at/above it, visible.
func TestSearchHideThresholdAndAddressee(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	catID := getGeneralCategoryID(t, app)

	topicID := seedSearchTopic(t, app, catID, "Threshold topic")
	p1 := seedSearchPost(t, app, topicID, fixPlayerID, "Видимый текст [hide=10]десять сообщений нужно[/hide]", moderationApproved, false)
	p2 := seedSearchPost(t, app, topicID, fixPlayerID, "Адресный текст [hide=@"+fixPlayerID+"]только для тебя[/hide]", moderationApproved, false)
	topic, _ := app.FindRecordById(topicsCollectionName, topicID)
	for _, pid := range []string{p1, p2} {
		post, _ := app.FindRecordById(postsCollectionName, pid)
		if err := ftsIndexPost(app, post, topic); err != nil {
			t.Fatal(err)
		}
	}

	_, payload := searchGET(t, server.URL, searchQuery("q", "десять"), tokens["spectator"])
	if got := searchTotal(t, payload); got != 0 {
		t.Fatalf("[hide=10] must hide from a 0-post viewer: total=%d", got)
	}
	_, payload = searchGET(t, server.URL, searchQuery("q", "тебя"), tokens["spectator"])
	if got := searchTotal(t, payload); got != 0 {
		t.Fatalf("[hide=@uid] must hide from strangers: total=%d", got)
	}
	_, payload = searchGET(t, server.URL, searchQuery("q", "тебя"), tokens["player"])
	if got := searchTotal(t, payload); got != 1 {
		t.Fatalf("[hide=@uid] must be findable by the addressee: total=%d", got)
	}

	specUser, err := app.FindRecordById(usersCollectionName, fixSpectatorID)
	if err != nil {
		t.Fatal(err)
	}
	specUser.Set("posts_count", 25)
	if err := app.Save(specUser); err != nil {
		t.Fatal(err)
	}
	_, payload = searchGET(t, server.URL, searchQuery("q", "десять"), tokens["spectator"])
	if got := searchTotal(t, payload); got != 1 {
		t.Fatalf("[hide=10] must open at 25 posts: total=%d", got)
	}
}

// TestSearchPremoderationSeam: pending is unfindable and uncounted;
// approval indexes it in the same transaction; rejection keeps it out;
// a hidden topic (pending opener) is invisible to strangers in search
// even though its title word would match the indexed replies.
func TestSearchPremoderationSeam(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	catID := getGeneralCategoryID(t, app)
	enablePremoderation(t, app)
	setCategoryApproval(t, app, catID, true)

	st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", tokens["player"], "pm-search-topic",
		fmt.Sprintf(`{"category_id":%q,"title":"Скрытая тема","content":"опенерсекретноеслово"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("create topic: %d %v", st, payload)
	}
	topicID := payload["topic_id"].(string)
	openerID := firstPostIDOf(t, payload)

	_, payload = searchGET(t, server.URL, searchQuery("q", "опенерсекретноеслово"), tokens["spectator"])
	if got := searchTotal(t, payload); got != 0 {
		t.Fatalf("pending opener must be unfindable: total=%d", got)
	}
	_, payload = searchGET(t, server.URL, searchQuery("q", "скрытая"), tokens["spectator"])
	if got := searchTotal(t, payload); got != 0 {
		t.Fatalf("hidden topic title must not leak to strangers: total=%d", got)
	}

	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+openerID+"/approve", tokens["moderator"], "pm-search-approve", "")
	if st != http.StatusOK {
		t.Fatalf("approve opener: %d", st)
	}
	_, payload = searchGET(t, server.URL, searchQuery("q", "опенерсекретноеслово"), tokens["spectator"])
	if got := searchTotal(t, payload); got != 1 {
		t.Fatalf("approved opener must be findable: total=%d", got)
	}

	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics/"+topicID+"/posts", tokens["player"], "pm-search-reply",
		`{"content":"ответныйпендикслово"}`)
	if st != http.StatusCreated {
		t.Fatalf("create reply: %d %v", st, payload)
	}
	replyID, _ := payload["post_id"].(string)
	if replyID == "" {
		if p, ok := payload["post"].(map[string]any); ok {
			replyID, _ = p["id"].(string)
		}
	}
	if replyID == "" {
		t.Fatalf("no reply id in response: %v", payload)
	}
	_, payload = searchGET(t, server.URL, searchQuery("q", "пендикслово"), tokens["spectator"])
	if got := searchTotal(t, payload); got != 0 {
		t.Fatalf("pending reply must be unfindable and uncounted: total=%d", got)
	}

	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+replyID+"/reject", tokens["moderator"], "pm-search-reject", `{"reason":"no"}`)
	if st != http.StatusOK {
		t.Fatalf("reject reply: %d", st)
	}
	_, payload = searchGET(t, server.URL, searchQuery("q", "пендикслово"), tokens["spectator"])
	if got := searchTotal(t, payload); got != 0 {
		t.Fatalf("rejected reply must stay out of the index: total=%d", got)
	}
}
