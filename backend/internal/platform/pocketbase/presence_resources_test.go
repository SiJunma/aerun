package pocketbase

import (
	"bytes"
	"reflect"
	"testing"
	"time"
)

func TestPresenceResources(t *testing.T) {
	f := forumResources(t)
	presenceMu.Lock()
	prev := onlineMembers
	onlineMembers = make(map[string]userPresence)
	presenceMu.Unlock()
	defer func() {
		presenceMu.Lock()
		onlineMembers = prev
		presenceMu.Unlock()
	}()
	guestLimiter.reset()
	defer guestLimiter.reset()
	status := commandCases(t, "presence-status")
	empty := f.read(status["empty"], "", "status")
	if !reflect.DeepEqual(empty["presence"], status["empty"].Reply["presence"]) {
		t.Fatal(empty)
	}
	click := time.Now().UTC().Add(-5 * time.Minute).Truncate(time.Second)
	beats := commandCases(t, "presence-beat")
	beat := func(kind, role string) map[string]any {
		sample := beats[kind]
		sample.Body = bytes.Replace(sample.Body, []byte("1800000000000"), []byte(itoa(click.UnixMilli())), 1)
		var first map[string]any
		for i := range 2 {
			res := sample.send(t, f.url, f.tokens[role], "POST", "presence/heartbeat", "presence-"+kind+itoa(int64(i)), 200)
			snapshot := res["presence"].(map[string]any)
			if res["ok"] != true || snapshot["window_seconds"] != float64(900) || (i == 1 && !reflect.DeepEqual(first, snapshot)) {
				t.Fatal(res)
			}
			first = snapshot
		}
		return first
	}
	member := beat("member", "player")["users"].([]any)[0].(map[string]any)
	if member["id"] != fixPlayerID || member["last_seen"] != click.Format(time.RFC3339) {
		t.Fatal(member)
	}
	both := beat("guest", "")
	guest := both["guests"].([]any)[0].(map[string]any)
	if guest["id"] != "guest1234567890" || !findGuest(t, f.app, "guest1234567890").GetDateTime("last_seen").Time().Equal(click) {
		t.Fatal(guest)
	}
	public := f.read(status["public"], "", "status")
	if !reflect.DeepEqual(public["presence"], both) || both["total_online"] != float64(2) || public["status"] != "pass" {
		t.Fatal(public)
	}
	setGateFlags(t, f.app, true, false, true)
	gated := f.read(status["gated"], "", "status")
	if _, present := gated["presence"]; present || gated["ok"] != true {
		t.Fatal(gated)
	}
}
