package pocketbase

import "testing"

func TestNotificationResources(t *testing.T) {
	f := forumResources(t)
	cases := commandCases(t, "notifications")
	path := "me/notifications?limit=100"
	guest := cases["guest"].send(t, f.url, "", "GET", path, "", 403)
	if _, ok := guest["items"]; ok || guest["data"].(map[string]any)["kind"] != "forbidden" {
		t.Fatal(guest)
	}
	f.read(cases["empty"], "player", path)
	tid, pid := seedTopicAndPost(t, f.app, fixModeratorID)
	payload := map[string]any{"topic_id": tid, "post_id": pid}
	quote, err := createNotification(f.app, fixPlayerID, fixModeratorID, "post_quoted", "Quote", payload)
	if err != nil || quote == nil {
		t.Fatal(err)
	}
	check := func(path string) {
		t.Helper()
		row := f.read(cases["quote"], "player", path)["items"].([]any)[0].(map[string]any)
		sender := row["sender"].(map[string]any)
		if row["id"] != quote.Id || row["recipient_id"] != fixPlayerID || row["type"] != "post_quoted" ||
			row["read"] != false || row["archived"] != false || row["payload"].(map[string]any)["topic_id"] != tid ||
			sender["kind"] != "account" || sender["user_id"] != fixModeratorID || sender["display_name"] != "ModOne" {
			t.Fatal(row)
		}
	}
	check(path)
	check("me/notifications?unread=true&type=topic&topic_id=" + tid + "&limit=100")
	f.read(cases["empty"], "moderator", path)
	quote.Set("sender_id", "")
	quote.Set("type", "topic_reply")
	quote.Set("read", true)
	quote.Set("title", "Reply")
	if err := f.app.Save(quote); err != nil {
		t.Fatal(err)
	}
	row := f.read(cases["legacy"], "player", path)["items"].([]any)[0].(map[string]any)
	if row["read"] != true || row["type"] != "topic_reply" {
		t.Fatal(row)
	}
}
