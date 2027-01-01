package pocketbase

import (
	"bytes"
	"maps"
	"reflect"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/tests"
)

// Use the same command for the guest opener and its queued counterpart.
// Only the generated category id replaces a synthetic value in the body.
type forumScenario struct {
	t        *testing.T
	app      *tests.TestApp
	url, cat string
	tokens   map[string]string
}

func forumResources(t *testing.T) forumScenario {
	app := newAerunTestApp(t)
	t.Cleanup(app.Cleanup)
	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	t.Cleanup(ts.Close)
	return forumScenario{t, app, ts.URL, seedGuestCategory(t, app), tokens}
}

func (f forumScenario) create(kind string) (string, string) {
	f.t.Helper()
	role := ""
	if kind == "pending" {
		enablePremoderation(f.t, f.app)
		setCategoryApproval(f.t, f.app, f.cat, true)
		role = "player"
	}
	sample := commandCases(f.t, "forum-create")[kind]
	sample.Body = bytes.Replace(sample.Body, []byte(`"c"`), []byte(`"`+f.cat+`"`), 1)
	result := sample.send(f.t, f.url, f.tokens[role], "POST", "topics", "forum-"+kind, 201)
	id := result["topic_id"].(string)
	post := result["first_post"].(map[string]any)
	if id == "" || result["topic"].(map[string]any)["id"] != id || post["topic_id"] != id {
		f.t.Fatal("inconsistent topic id", result)
	}
	wantState := sample.Reply["post"].(map[string]any)["moderation_state"]
	if !reflect.DeepEqual(post, result["post"]) || post["moderation_state"] != wantState {
		f.t.Fatal(result)
	}
	return id, firstPostIDOf(f.t, result)
}

func (f forumScenario) read(sample commandSample, role, path string) map[string]any {
	f.t.Helper()
	result := sample.send(f.t, f.url, f.tokens[role], "GET", path, "", 200)
	for _, key := range []string{"deleted", "restricted", "enabled", "can_schedule", "count", "total", "posts_count", "page", "per_page", "total_pages"} {
		if v, ok := sample.Reply[key]; ok && result[key] != v {
			f.t.Fatal(path, key, result)
		}
	}
	for _, key := range []string{"deleted", "restricted", "queued_posts", "pinned_post"} {
		_, want := sample.Reply[key]
		if _, got := result[key]; want != got {
			f.t.Fatal(path, "unexpected key presence", key, result)
		}
	}
	if sample.Reply["deleted"] == true && len(result) != len(sample.Reply) {
		f.t.Fatal("unexpected private fields", result)
	}
	if rows, ok := sample.Reply["items"].([]any); ok && len(result["items"].([]any)) != len(rows) {
		f.t.Fatal(path, result)
	}
	return result
}

func TestForumResourceTopic(t *testing.T) {
	f := forumResources(t)
	c := commandCases(t, "forum-topic")
	id, _ := f.create("guest")
	path := "topics/" + id
	row := f.read(c["guest"], "", path)["topic"].(map[string]any)
	if row["title"] != "Title" || row["author"].(map[string]any)["display_name"] != "Visitor" {
		t.Fatal(row)
	}
	f.read(c["restricted"], "spectator", path)
	id, _ = f.create("pending")
	path = "topics/" + id
	f.read(c["deleted"], "", path)
	row = f.read(c["pending"], "player", path)["topic"].(map[string]any)
	if row["pending_approval"] != true || row["posts_count"] != float64(0) {
		t.Fatal(row)
	}
}

func TestForumResourcePost(t *testing.T) {
	f := forumResources(t)
	c := commandCases(t, "forum-post")
	id, opener := f.create("pending")
	path := "topics/" + id + "/posts?limit=20&page=1"
	check := func() {
		f.read(c["hidden"], "", path)
		row := f.read(c["pending"], "player", path)["queued_posts"].([]any)[0].(map[string]any)
		if row["id"] != opener || row["moderation_state"] != "pending" {
			t.Fatal(row)
		}
	}
	check()
	status, res := doJSON(t, f.url, "POST", "/api/aerun/posts/"+opener+"/reject", f.tokens["moderator"], "reject-opener", `{"reason":"revise"}`)
	if status != 200 {
		t.Fatal(status, res)
	}
	returned := f.read(c["rejected"], "player", "me/drafts")["items"].([]any)[0].(map[string]any)
	if returned["id"] != opener || returned["moderation_state"] != "rejected" || returned["moderation_reason"] != "revise" {
		t.Fatal(returned)
	}
	status, res = doJSON(t, f.url, "POST", "/api/aerun/drafts/"+opener+"/publish", f.tokens["player"], "republish-opener", "{}")
	if status != 200 {
		t.Fatal(status, res)
	}
	check()
	status, res = doJSON(t, f.url, "POST", "/api/aerun/posts/"+opener+"/approve", f.tokens["moderator"], "approve-opener", "{}")
	if status != 200 {
		t.Fatal(status, res)
	}
	feed := f.read(c["guest"], "", path)
	row := feed["items"].([]any)[0].(map[string]any)
	if _, ok := feed["queued_posts"]; ok || row["id"] != opener || row["moderation_state"] != "approved" || bodyContains(feed, "revise") {
		t.Fatal(feed)
	}
}

func TestForumResourceTopics(t *testing.T) {
	f := forumResources(t)
	c := commandCases(t, "forum-topics")
	path := "topics?category_id=" + f.cat + "&pinned_first=1&page=1&limit=20"
	f.read(c["empty"], "", path)
	id, _ := f.create("guest")
	f.read(c["restricted"], "spectator", path)
	for p, limit := range map[string]int{
		path:                                     20,
		"topics?page=1&limit=20":                 20,
		"topics?sort_by=replies&page=1&limit=20": 20,
		"topics?category_id=" + f.cat + "&limit=1":   1,
		"topics?category_id=" + f.cat + "&limit=100": 100,
	} {
		sample := c["guest"]
		sample.Reply = maps.Clone(sample.Reply)
		sample.Reply["per_page"] = float64(limit)
		result := f.read(sample, "", p)
		if _, ok := result["restricted"]; ok || result["items"].([]any)[0].(map[string]any)["id"] != id {
			t.Fatal(result)
		}
	}
	// The unread predicate compares whole seconds. Give the reader a fixed earlier registration.
	const backdate = "UPDATE users SET created = '2020-01-01 00:00:00.000Z' WHERE id = {:id}"
	if _, err := f.app.DB().NewQuery(backdate).Bind(dbx.Params{"id": fixPlayerID}).Execute(); err != nil {
		t.Fatal(err)
	}
	feed := f.read(c["unread"], "player", "topics?unread=1&page=1&limit=20")
	item := feed["items"].([]any)[0].(map[string]any)
	if item["unread"] != true || item["id"] != id {
		t.Fatal(feed)
	}

	// The same visible topic is unread for the member. A guest has no read state.
	for _, query := range []string{"topics?unread=1&page=1&limit=20", path + "&unread=1"} {
		guest := f.read(c["empty"], "", query)
		if guest["next_cursor"] != "" {
			t.Fatal(query, guest)
		}
	}
	page := c["empty"]
	page.Reply = maps.Clone(page.Reply)
	page.Reply["page"], page.Reply["per_page"] = float64(2), float64(7)
	f.read(page, "", "topics?unread=1&page=2&limit=7")
	f.read(c["restricted"], "spectator", path+"&unread=1")
}

func TestForumResourcePosts(t *testing.T) {
	f := forumResources(t)
	c := commandCases(t, "forum-posts")
	id, _ := f.create("guest")
	player := f.tokens["player"]
	if code, out := createScheduledViaAPI(t, f.url, player, id, "draft", "scheduled-test"); code != 201 {
		t.Fatal(code, out)
	}
	if code, out := doJSON(t, f.url, "PUT", "/api/aerun/topics/"+id+"/draft", player, "draft-test", `{"content":"draft"}`); code != 200 {
		t.Fatal(code, out)
	}
	f.read(c["drafts"], "player", "me/drafts")
	f.read(c["scheduled"], "player", "me/scheduled-posts")
	_, opener := f.create("pending")
	profile := f.read(c["profile"], "player", "users/"+fixPlayerID+"/posts?page=1&limit=20")
	if profile["items"].([]any)[0].(map[string]any)["moderation_state"] != "pending" {
		t.Fatal(profile)
	}
	q := f.read(c["moderation"], "moderator", "admin/premoderation?page=1")
	group := q["groups"].([]any)[0].(map[string]any)
	if group["items"].([]any)[0].(map[string]any)["id"] != opener || group["category_name"] != "guest-cat" {
		t.Fatal(q)
	}
	count := f.read(c["count"], "moderator", "admin/premoderation?count_only=1")
	if len(count["groups"].([]any)) != 0 || len(count["pending_topics"].([]any)) != 0 {
		t.Fatal(count)
	}
}

func TestForumResourceStats(t *testing.T) {
	f := forumResources(t)
	c := commandCases(t, "forum-stats")
	id, opener := f.create("guest")
	path := "topics/" + id + "/stats"
	stats := f.read(c["guest"], "", path)
	if stats["title"] != "Title" || stats["last_post_id"] != opener {
		t.Fatal(stats)
	}
	f.read(c["restricted"], "spectator", path)
	f.read(c["deleted"], "", "topics/missing/stats")
	id, _ = f.create("pending")
	f.read(c["deleted"], "", "topics/"+id+"/stats")
}

func TestForumResourceCreate(t *testing.T) {
	f := forumResources(t)
	for _, kind := range []string{"guest", "pending"} {
		id, opener := f.create(kind)
		topic, err := f.app.FindRecordById(topicsCollectionName, id)
		if err != nil || topic.GetString("title") != "Title" || topic.GetString("category_id") != f.cat {
			t.Fatal(err, topic)
		}
		post, err := f.app.FindRecordById(postsCollectionName, opener)
		if err != nil || post.GetString("topic_id") != id || post.GetString("content") != "First" {
			t.Fatal(err, post)
		}
	}
	sample := commandCases(t, "forum-create")["refused"]
	sample.Body = bytes.Replace(sample.Body, []byte(`"c"`), []byte(`"`+f.cat+`"`), 1)
	sample.send(t, f.url, f.tokens["spectator"], "POST", "topics", "refused-topic", 403)
}
