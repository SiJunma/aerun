package pocketbase

import (
	"bytes"
	"fmt"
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

func TestPresenceHeartbeatContract(t *testing.T) {
	f := forumResources(t)
	guestLimiter.reset()
	defer guestLimiter.reset()
	clearMemberOnlineForTest(fixPlayerID)
	defer clearMemberOnlineForTest(fixPlayerID)
	endpoint := f.url + "/api/aerun/presence/heartbeat"
	token := f.tokens["player"]
	post := func(t *testing.T, body, auth string, want int) {
		t.Helper()
		code, data := postAerun(t, endpoint, body, auth)
		if code != want {
			t.Fatalf("heartbeat %s got %d, want %d: %s", body, code, want, data)
		}
	}
	member := func() (userPresence, bool) {
		presenceMu.RLock()
		defer presenceMu.RUnlock()
		m, ok := onlineMembers[fixPlayerID]
		return m, ok
	}
	t.Run("no interaction", func(t *testing.T) {
		defer clearMemberOnlineForTest(fixPlayerID)
		before := storedLastSeen(t, f.app, fixPlayerID)
		for _, field := range []string{`,"last_active_at":0`, "", `,"last_active_at":null`, `,"last_active_at":"bad"`} {
			post(t, `{"focused":true`+field+"}", token, 200)
			post(t, `{"guest_id":"idlevisitor"`+field+"}", "", 200)
			if isMemberOnline(fixPlayerID, time.Now()) || !storedLastSeen(t, f.app, fixPlayerID).Equal(before) || countGuests(t, f.app) != 0 {
				t.Fatalf("transport created activity for field %q", field)
			}
		}
		now := time.Now()
		if !isMemberRecentlyFocused(fixPlayerID, now) {
			t.Fatal("a visible idle tab must still report focus")
		}
		for _, user := range activeMembersAt(now, f.app) {
			if user["id"] == fixPlayerID {
				t.Fatal("focus without a click appeared in the public list")
			}
		}
		activeMembersAt(now.Add(focusWindow+time.Second), f.app)
		if _, ok := member(); ok || !storedLastSeen(t, f.app, fixPlayerID).Equal(before) {
			t.Fatal("expired focus must disappear without writing last_seen")
		}
		click := time.Now().UTC().Add(-time.Minute).Truncate(time.Second)
		guestBeatAt(t, f.url, "idlevisitor", click)
		post(t, `{"guest_id":"idlevisitor","last_active_at":0}`, "", 200)
		if !findGuest(t, f.app, "idlevisitor").GetDateTime("last_seen").Time().Equal(click) {
			t.Fatal("an idle tab changed a guest's earlier click")
		}
	})
	t.Run("character id only", func(t *testing.T) {
		character := seedCharacter(t, f.app, fixPlayerID, "Mask", "")
		click := time.Now().Add(-time.Minute).UnixMilli()
		post(t, fmt.Sprintf(`{"last_active_at":%d,"active_character":%q}`, click, character.Id), token, 200)
		check := func() {
			t.Helper()
			m, ok := member()
			if !ok || m.ActiveCharacter["id"] != character.Id || m.LastActiveAt.UnixMilli() != click {
				t.Fatalf("lost selection or moved click: %+v", m)
			}
		}
		check()
		post(t, fmt.Sprintf(`{"last_active_at":%d,"active_character":{"id":%q}}`, click, character.Id), token, 400)
		check()
		post(t, `{"last_active_at":0,"active_character":null}`, token, 200)
		check()
		post(t, fmt.Sprintf(`{"last_active_at":%d,"active_character":null}`, click), token, 200)
		if m, ok := member(); !ok || len(m.ActiveCharacter) != 0 {
			t.Fatal("null must clear the choice")
		}
	})
}
