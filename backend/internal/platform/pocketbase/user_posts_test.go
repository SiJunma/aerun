package pocketbase

import (
	"net/http"
	"testing"
)

// TestUserPosts_GameFilter covers the `filter=game` axis of the profile Posts
// tab: only posts in topics flagged as game topics are listed, the pager
// counts the filtered set, and the privacy scope is the same as the
// unfiltered list — a game post in a category the viewer may not read stays
// invisible (and uncounted) to that viewer.
func TestUserPosts_GameFilter(t *testing.T) {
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

	// Player's plain topic A and game topic B (flagged by a moderator).
	topicAID, _ := createTopicWithDiceAndID(t, server, tokens["player"], catID, "Plain topic", "opening post A", "")
	topicBID, _ := createTopicWithDiceAndID(t, server, tokens["player"], catID, "Game topic", "opening post B", "")
	resFlagB := requestJSON(t, server, http.MethodPatch, "/api/aerun/topics/"+topicBID,
		`{"is_game_topic":true}`,
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-gamefilter-flag-b"})
	if resFlagB.StatusCode != http.StatusOK {
		t.Fatalf("flag B as game topic = %d, body %s", resFlagB.StatusCode, readBody(t, resFlagB))
	}
	resFlagB.Body.Close()

	// Player replies in both topics.
	for i, tc := range []struct{ topic, body, idem string }{
		{topicAID, `{"content":"plain reply"}`, "idem-gamefilter-reply-a"},
		{topicBID, `{"content":"game reply"}`, "idem-gamefilter-reply-b"},
	} {
		res := requestJSON(t, server, http.MethodPost, "/api/aerun/topics/"+tc.topic+"/posts",
			tc.body,
			map[string]string{"Authorization": tokens["player"], "Idempotency-Key": tc.idem})
		if res.StatusCode != http.StatusOK && res.StatusCode != http.StatusCreated {
			t.Fatalf("reply %d = %d, body %s", i, res.StatusCode, readBody(t, res))
		}
		res.Body.Close()
	}

	// Moderator-only category with a game topic C the guest may not read.
	modCat := newTestCategory(t, app, "mod-only", []string{"moderator"})
	topicCID, _ := createTopicWithDiceAndID(t, server, tokens["moderator"], modCat.Id, "Hidden game topic", "opening post C", "")
	resFlagC := requestJSON(t, server, http.MethodPatch, "/api/aerun/topics/"+topicCID,
		`{"is_game_topic":true}`,
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-gamefilter-flag-c"})
	if resFlagC.StatusCode != http.StatusOK {
		t.Fatalf("flag C as game topic = %d, body %s", resFlagC.StatusCode, readBody(t, resFlagC))
	}
	resFlagC.Body.Close()
	resModReply := requestJSON(t, server, http.MethodPost, "/api/aerun/topics/"+topicCID+"/posts",
		`{"content":"hidden game reply"}`,
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-gamefilter-reply-c"})
	if resModReply.StatusCode != http.StatusOK && resModReply.StatusCode != http.StatusCreated {
		t.Fatalf("moderator reply in C = %d, body %s", resModReply.StatusCode, readBody(t, resModReply))
	}
	resModReply.Body.Close()

	getPosts := func(t *testing.T, uid, filter string, headers map[string]string) (int64, []map[string]any) {
		t.Helper()
		res := requestJSON(t, server, http.MethodGet, "/api/aerun/users/"+uid+"/posts?filter="+filter, "", headers)
		if res.StatusCode != http.StatusOK {
			t.Fatalf("GET posts filter=%s = %d, body %s", filter, res.StatusCode, readBody(t, res))
		}
		var body struct {
			Total int64            `json:"total"`
			Items []map[string]any `json:"items"`
		}
		decodeJSON(t, res, &body)
		return body.Total, body.Items
	}

	// 1. Guest sees only the player's game-topic posts: B's opening post and
	// reply. The opening post counts for the filter (it is a message in a
	// game topic), unlike the game-post counter, which counts replies only.
	total, items := getPosts(t, fixPlayerID, "game", nil)
	if total != 2 || len(items) != 2 {
		t.Fatalf("guest game filter for player: total=%d items=%d, want 2", total, len(items))
	}
	for _, item := range items {
		if item["topic_id"] != topicBID {
			t.Fatalf("guest game filter returned a post from topic %v, want only %s", item["topic_id"], topicBID)
		}
	}

	// 2. The unfiltered list still shows all four of the player's posts.
	total, _ = getPosts(t, fixPlayerID, "all", nil)
	if total != 4 {
		t.Fatalf("guest all filter for player: total=%d, want 4", total)
	}

	// 3. Privacy: the guest sees none of the moderator's game posts — both
	// sit in a category the guest may not read, so the filter must not leak
	// them or their count.
	total, _ = getPosts(t, fixModeratorID, "game", nil)
	if total != 0 {
		t.Fatalf("guest game filter for moderator: total=%d, want 0 (hidden category)", total)
	}

	// 4. The moderator, who may read that category, sees both of them.
	modHeaders := map[string]string{"Authorization": tokens["moderator"]}
	total, items = getPosts(t, fixModeratorID, "game", modHeaders)
	if total != 2 || len(items) != 2 {
		t.Fatalf("moderator game filter for self: total=%d items=%d, want 2", total, len(items))
	}

	// 5. An unknown filter is a 400, not a silent "everything".
	resBad := requestJSON(t, server, http.MethodGet, "/api/aerun/users/"+fixPlayerID+"/posts?filter=bogus", "", nil)
	if resBad.StatusCode != http.StatusBadRequest {
		t.Fatalf("unknown filter = %d, want 400, body %s", resBad.StatusCode, readBody(t, resBad))
	}
	resBad.Body.Close()
}

// TestUserPosts_TopicsFilter covers filter=topics (profile menu Темы):
// only opening posts are listed, replies are not, and total counts the
// filtered set.
func TestUserPosts_TopicsFilter(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	server := newTestServer(t, app)
	defer server.Close()

	tokens := seedIdentityFixtures(t, app)
	catID := getGeneralCategoryID(t, app)

	topicAID, _ := createTopicWithDiceAndID(t, server, tokens["player"], catID, "Topic A", "opening A", "")
	topicBID, _ := createTopicWithDiceAndID(t, server, tokens["player"], catID, "Topic B", "opening B", "")
	for i, tc := range []struct{ topic, body, idem string }{
		{topicAID, `{"content":"reply A"}`, "idem-topicsfilter-reply-a"},
		{topicBID, `{"content":"reply B"}`, "idem-topicsfilter-reply-b"},
	} {
		res := requestJSON(t, server, http.MethodPost, "/api/aerun/topics/"+tc.topic+"/posts",
			tc.body,
			map[string]string{"Authorization": tokens["player"], "Idempotency-Key": tc.idem})
		if res.StatusCode != http.StatusOK && res.StatusCode != http.StatusCreated {
			t.Fatalf("reply %d = %d, body %s", i, res.StatusCode, readBody(t, res))
		}
		res.Body.Close()
	}

	res := requestJSON(t, server, http.MethodGet, "/api/aerun/users/"+fixPlayerID+"/posts?filter=topics", "", nil)
	if res.StatusCode != http.StatusOK {
		t.Fatalf("GET posts filter=topics = %d, body %s", res.StatusCode, readBody(t, res))
	}
	var body struct {
		Total int64            `json:"total"`
		Items []map[string]any `json:"items"`
	}
	decodeJSON(t, res, &body)
	if body.Total != 2 || len(body.Items) != 2 {
		t.Fatalf("topics filter: total=%d items=%d, want 2 opening posts", body.Total, len(body.Items))
	}
	seen := map[string]bool{}
	for _, item := range body.Items {
		seen[item["topic_id"].(string)] = true
		// The Темы card is title, section, timestamp (owner,
		// 2026-12-31): the section rides on the topic, so the
		// payload must carry its category_id — a post row has none.
		if item["category_id"] != catID {
			t.Fatalf("topics filter item category_id = %v, want %s", item["category_id"], catID)
		}
		if item["topic_title"] == "" || item["topic_title"] == nil {
			t.Fatalf("topics filter item missing topic_title: %v", item)
		}
	}
	if !seen[topicAID] || !seen[topicBID] {
		t.Fatalf("topics filter topics = %v, want both %s and %s", seen, topicAID, topicBID)
	}
}
