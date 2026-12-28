package pocketbase

import (
	"fmt"
	"net/http"
	"testing"
)

func TestGamePostCountInPosts(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()
	body := fmt.Sprintf(`{"category_id":%q,"title":"Game count","content":"hello"}`, getGeneralCategoryID(t, app))
	if status, _ := doJSON(t, ts.URL, http.MethodPost, "/api/aerun/topics", tokens["player"], "idem-game-count-topic", body); status != 201 {
		t.Fatal(status)
	}
	topic, err := app.FindFirstRecordByFilter(topicsCollectionName, "title = 'Game count'")
	if err != nil {
		t.Fatal(err)
	}
	check := func(want any) {
		t.Helper()
		status, payload := getJSON(t, ts.URL, "/api/aerun/topics/"+topic.Id+"/posts", tokens["spectator"])
		if status != 200 {
			t.Fatal(status)
		}
		author := payload["items"].([]any)[0].(map[string]any)["author"].(map[string]any)
		if got, ok := author["game_post_count"]; got != want || ok != (want != nil) {
			t.Fatalf("got %v (present %t), want %v", got, ok, want)
		}
	}
	patch := func(id, body string) {
		t.Helper()
		status, result := doJSON(t, ts.URL, http.MethodPatch, "/api/aerun/admin/settings", tokens["root"], "idem-game-count-"+id, body)
		if status != 200 {
			t.Fatalf("%d %v", status, result)
		}
	}
	patch("master", `{"enableGameTopics":true}`)
	check(nil)
	patch("both", `{"showGamePostCountInPosts":true}`)
	check(float64(0))
	user, err := app.FindRecordById("users", fixPlayerID)
	if err != nil {
		t.Fatal(err)
	}
	user.Set("game_post_count", 38)
	if err := app.Save(user); err != nil {
		t.Fatal(err)
	}
	check(float64(38))
	patch("off", `{"enableGameTopics":false}`)
	check(nil)
	patch("again", `{"enableGameTopics":true}`)
	check(float64(38))
}
