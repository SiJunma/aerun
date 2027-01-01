package pocketbase

import "testing"

func TestDMResources(t *testing.T) {
	f := forumResources(t)
	inbox := commandCases(t, "dm-inbox")
	if got := f.read(inbox["empty"], "player", "dms"); len(got["items"].([]any)) != 0 {
		t.Fatal(got)
	}
	peer := subscribeAsSignalClient(t, f.app, authRecordFor(t, f.app, fixModeratorID))
	start := commandCases(t, "dm-start")["member"].send(t, f.url, f.tokens["player"], "POST", "dms", "dm-contract-create", 200)
	cid := start["conversation_id"].(string)
	msg := start["message"].(map[string]any)
	mid := msg["id"].(string)
	if cid == mid || cid == "" || mid == "" || msg["conversation_id"] != cid {
		t.Fatal(start)
	}
	expectNudges(t, peer, map[string]string{realtimeSignalDMPost: cid})
	row := f.read(inbox["member"], "player", "dms")["items"].([]any)[0].(map[string]any)
	if row["id"] != cid || row["last_message"] != "Test" || row["participants"].([]any)[0] != fixModeratorID {
		t.Fatal(row)
	}
	counts := f.read(commandCases(t, "dm-counts")["recipient"], "moderator", "me/unread-counts")
	if counts["total_unread_messages"] != float64(1) || counts["unread_conversations"] != float64(1) {
		t.Fatal(counts)
	}
	path := "dms/" + cid + "/messages?limit=15"
	thread := commandCases(t, "dm-thread")
	guest := thread["guest"].send(t, f.url, "", "GET", path, "", 403)
	if _, ok := guest["items"]; ok || guest["data"].(map[string]any)["kind"] != "forbidden" {
		t.Fatal(guest)
	}
	check := func(kind string, deleted bool) {
		t.Helper()
		got := f.read(thread[kind], "moderator", path)
		m := got["items"].([]any)[0].(map[string]any)
		_, text := m["text"]
		_, stamp := m["deleted_at"]
		if m["id"] != mid || m["conversation_id"] != cid || m["sender_id"] != fixPlayerID || m["sequence"] != float64(1) ||
			m["deleted"] != deleted || text == deleted || stamp != deleted || got["has_more"] != false {
			t.Fatal(got)
		}
	}
	check("live", false)
	(commandSample{}).send(t, f.url, f.tokens["player"], "DELETE", "dm-messages/"+mid, "dm-contract-delete", 200)
	expectNudges(t, peer, map[string]string{realtimeSignalDMPost: cid})
	check("deleted", true)
}
