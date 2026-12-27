package pocketbase

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// Blacklist & content filters (CONCEPT_Blacklist.md + toggle decision
// 2026-12-17): add/list/remove, self and staff rules, DM blocking on
// create and reply, notification muting, hidden topic/category feed
// filtering, and the master toggle (off = endpoints refuse, no
// enforcement, data survives).

const fixBobID = "userbob00000001"

func setBlacklistToggle(t testing.TB, app *tests.TestApp, on bool) {
	t.Helper()
	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		t.Fatalf("forum settings row: %v", err)
	}
	record.Set("enable_blacklist", on)
	if err := app.Save(record); err != nil {
		t.Fatalf("set enable_blacklist=%v: %v", on, err)
	}
}

func TestBlacklistAddListRemoveAndRules(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	createTestUser(t, app, fixBobID, "bob@example.com", "BobWizard", auth.RolePlayer, auth.StatusActive)
	ts := newTestServer(t, app)
	defer ts.Close()

	// Default ON by migration: the endpoint answers without any admin
	// having touched the toggle.
	status, payload := doJSON(t, ts.URL, http.MethodGet, "/api/aerun/me/blacklist", tokens["player"], "", "")
	if status != http.StatusOK {
		t.Fatalf("list with default toggle: got %d %v", status, payload)
	}

	// Self-block refused, staff immune.
	status, _ = doJSON(t, ts.URL, http.MethodPost, "/api/aerun/me/blacklist", tokens["player"], "bl-self",
		fmt.Sprintf(`{"target_type":"user","target_id":"%s"}`, fixPlayerID))
	if status != http.StatusBadRequest {
		t.Fatalf("self block: want 400, got %d", status)
	}
	status, _ = doJSON(t, ts.URL, http.MethodPost, "/api/aerun/me/blacklist", tokens["player"], "bl-staff",
		fmt.Sprintf(`{"target_type":"user","target_id":"%s"}`, fixModeratorID))
	if status != http.StatusForbidden {
		t.Fatalf("staff block: want 403, got %d", status)
	}

	// Add Bob with a note; adding again is idempotent (200, same row).
	status, payload = doJSON(t, ts.URL, http.MethodPost, "/api/aerun/me/blacklist", tokens["player"], "bl-add",
		fmt.Sprintf(`{"target_type":"user","target_id":"%s","reason":"spoilers"}`, fixBobID))
	if status != http.StatusCreated {
		t.Fatalf("add bob: got %d %v", status, payload)
	}
	status, payload = doJSON(t, ts.URL, http.MethodPost, "/api/aerun/me/blacklist", tokens["player"], "bl-add-again",
		fmt.Sprintf(`{"target_type":"user","target_id":"%s"}`, fixBobID))
	if status != http.StatusOK {
		t.Fatalf("re-add bob must be idempotent 200, got %d %v", status, payload)
	}

	status, payload = doJSON(t, ts.URL, http.MethodGet, "/api/aerun/me/blacklist", tokens["player"], "", "")
	items, _ := payload["items"].([]any)
	if status != http.StatusOK || len(items) != 1 {
		t.Fatalf("list after add: %d items=%v", status, payload)
	}
	item, _ := items[0].(map[string]any)
	if item["nickname"] != "BobWizard" || item["reason"] != "spoilers" {
		t.Fatalf("payload must carry nickname and note, got %v", item)
	}

	// Remove by target; second remove is a clean 404.
	status, _ = doJSON(t, ts.URL, http.MethodDelete, "/api/aerun/me/blacklist/user/"+fixBobID, tokens["player"], "bl-del", "")
	if status != http.StatusOK {
		t.Fatalf("remove bob: got %d", status)
	}
	status, _ = doJSON(t, ts.URL, http.MethodDelete, "/api/aerun/me/blacklist/user/"+fixBobID, tokens["player"], "bl-del-again", "")
	if status != http.StatusNotFound {
		t.Fatalf("re-remove: want 404, got %d", status)
	}
}

func TestBlacklistBlocksDMsAndMutesNotifications(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	bobToken := createTestUser(t, app, fixBobID, "bob@example.com", "BobWizard", auth.RolePlayer, auth.StatusActive)
	ts := newTestServer(t, app)
	defer ts.Close()

	// Bob opens a thread with the player first (allowed), then the
	// player blocks Bob: Bob's reply into the existing thread and a
	// fresh conversation are both refused.
	status, payload := doJSON(t, ts.URL, http.MethodPost, "/api/aerun/dms", bobToken, "bl-dm-open",
		fmt.Sprintf(`{"recipient_ids":["%s"],"title":"Hi","text":"hello"}`, fixPlayerID))
	if status != http.StatusOK && status != http.StatusCreated {
		t.Fatalf("bob opens DM before block: %d %v", status, payload)
	}
	convID, _ := payload["conversation_id"].(string)

	status, _ = doJSON(t, ts.URL, http.MethodPost, "/api/aerun/me/blacklist", tokens["player"], "bl-dm-block",
		fmt.Sprintf(`{"target_type":"user","target_id":"%s"}`, fixBobID))
	if status != http.StatusCreated {
		t.Fatalf("block bob: %d", status)
	}

	status, payload = doJSON(t, ts.URL, http.MethodPost, "/api/aerun/dms/"+convID+"/messages", bobToken, "bl-dm-reply",
		`{"text":"still there?"}`)
	if status != http.StatusForbidden {
		t.Fatalf("blocked reply must be 403, got %d %v", status, payload)
	}

	// The blocker writing TO Bob is not refused (incoming-only rule).
	status, payload = doJSON(t, ts.URL, http.MethodPost, "/api/aerun/dms/"+convID+"/messages", tokens["player"], "bl-dm-own",
		`{"text":"last word"}`)
	if status != http.StatusOK {
		t.Fatalf("blocker's own message must pass, got %d %v", status, payload)
	}

	// Notification muting follows the same row and the member switch.
	if !notificationMutedByBlacklist(app, fixPlayerID, fixBobID) {
		t.Fatal("post notifications from a blocked actor must be muted")
	}
	player, err := app.FindRecordById(usersCollectionName, fixPlayerID)
	if err != nil {
		t.Fatal(err)
	}
	player.Set("settings", map[string]any{"blacklist": map[string]any{"mute_notifications": false}})
	if err := app.Save(player); err != nil {
		t.Fatal(err)
	}
	if notificationMutedByBlacklist(app, fixPlayerID, fixBobID) {
		t.Fatal("muting switch off must restore notifications")
	}

	// Staff immunity even with a pre-existing row (blocked before
	// joining staff): a moderator's DM still lands.
	col, err := app.FindCollectionByNameOrId(userBlocksCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	row := core.NewRecord(col)
	row.Set("user_id", fixPlayerID)
	row.Set("target_type", blockTargetUser)
	row.Set("target_id", fixModeratorID)
	if err := app.Save(row); err != nil {
		t.Fatal(err)
	}
	status, payload = doJSON(t, ts.URL, http.MethodPost, "/api/aerun/dms", tokens["moderator"], "bl-dm-staff",
		fmt.Sprintf(`{"recipient_ids":["%s"],"title":"Mod","text":"official"}`, fixPlayerID))
	if status != http.StatusOK && status != http.StatusCreated {
		t.Fatalf("staff DM must bypass blacklist, got %d %v", status, payload)
	}
	if notificationMutedByBlacklist(app, fixPlayerID, fixModeratorID) {
		t.Fatal("staff notifications must never be muted")
	}
}

func TestBlacklistToggleOffRefusesAndPreservesData(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	bobToken := createTestUser(t, app, fixBobID, "bob@example.com", "BobWizard", auth.RolePlayer, auth.StatusActive)
	ts := newTestServer(t, app)
	defer ts.Close()

	status, _ := doJSON(t, ts.URL, http.MethodPost, "/api/aerun/me/blacklist", tokens["player"], "bl-toggle-add",
		fmt.Sprintf(`{"target_type":"user","target_id":"%s"}`, fixBobID))
	if status != http.StatusCreated {
		t.Fatalf("add bob: %d", status)
	}

	setBlacklistToggle(t, app, false)

	// Endpoints refuse while off.
	status, _ = doJSON(t, ts.URL, http.MethodGet, "/api/aerun/me/blacklist", tokens["player"], "", "")
	if status != http.StatusForbidden {
		t.Fatalf("list while off: want 403, got %d", status)
	}
	status, _ = doJSON(t, ts.URL, http.MethodPost, "/api/aerun/me/blacklist", tokens["player"], "bl-toggle-off-add",
		fmt.Sprintf(`{"target_type":"user","target_id":"%s"}`, fixSpectatorID))
	if status != http.StatusForbidden {
		t.Fatalf("add while off: want 403, got %d", status)
	}

	// Enforcement stops: Bob can write again, notifications unmuted.
	status, payload := doJSON(t, ts.URL, http.MethodPost, "/api/aerun/dms", bobToken, "bl-toggle-dm",
		fmt.Sprintf(`{"recipient_ids":["%s"],"title":"Hi","text":"toggle off"}`, fixPlayerID))
	if status != http.StatusOK && status != http.StatusCreated {
		t.Fatalf("DM while toggle off must pass, got %d %v", status, payload)
	}
	if isUserBlockedBy(app, fixPlayerID, fixBobID) {
		t.Fatal("isUserBlockedBy must be false while toggle off")
	}
	if sets := loadUserFilters(app, fixPlayerID); len(sets.BlockedUsers) != 0 {
		t.Fatal("filter sets must be empty while toggle off")
	}

	// Data survives: re-enabling restores the list as it was.
	setBlacklistToggle(t, app, true)
	status, payload = doJSON(t, ts.URL, http.MethodGet, "/api/aerun/me/blacklist", tokens["player"], "", "")
	items, _ := payload["items"].([]any)
	if status != http.StatusOK || len(items) != 1 {
		t.Fatalf("list after re-enable must restore the row: %d %v", status, payload)
	}
	if !isUserBlockedBy(app, fixPlayerID, fixBobID) {
		t.Fatal("block must enforce again after re-enable")
	}
}

func TestBlacklistHiddenTopicAndCategoryFeedFiltering(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	catID := getGeneralCategoryID(t, app)
	topicID, _ := seedTopicInCategory(t, app, catID, fixModeratorID)
	otherTopicID, _ := seedTopicInCategory(t, app, catID, fixModeratorID)

	feedHas := func(id string) bool {
		status, payload := doJSON(t, ts.URL, http.MethodGet, "/api/aerun/topics?page=1&limit=50", tokens["player"], "", "")
		if status != http.StatusOK {
			t.Fatalf("global feed: %d %v", status, payload)
		}
		items, _ := payload["items"].([]any)
		for _, raw := range items {
			if item, _ := raw.(map[string]any); item["id"] == id {
				return true
			}
		}
		return false
	}
	if !feedHas(topicID) || !feedHas(otherTopicID) {
		t.Fatal("both topics must start visible in the global feed")
	}

	// Hide one topic: gone from the global feed, sibling stays, and
	// the category page list still returns it (stub rendering there).
	status, _ := doJSON(t, ts.URL, http.MethodPost, "/api/aerun/me/blacklist", tokens["player"], "bl-hide-topic",
		fmt.Sprintf(`{"target_type":"topic","target_id":"%s"}`, topicID))
	if status != http.StatusCreated {
		t.Fatalf("hide topic: %d", status)
	}
	if feedHas(topicID) {
		t.Fatal("hidden topic must leave the global feed")
	}
	if !feedHas(otherTopicID) {
		t.Fatal("sibling topic must stay in the global feed")
	}
	status, payload := doJSON(t, ts.URL, http.MethodGet,
		"/api/aerun/topics?category_id="+catID+"&page=1&limit=50", tokens["player"], "", "")
	if status != http.StatusOK {
		t.Fatalf("category feed: %d %v", status, payload)
	}
	found := false
	if items, _ := payload["items"].([]any); items != nil {
		for _, raw := range items {
			if item, _ := raw.(map[string]any); item["id"] == topicID {
				found = true
			}
		}
	}
	if !found {
		t.Fatal("category page must still receive the hidden topic (stub)")
	}

	// Hide the whole category: its topics leave the global feed.
	status, _ = doJSON(t, ts.URL, http.MethodPost, "/api/aerun/me/blacklist", tokens["player"], "bl-hide-cat",
		fmt.Sprintf(`{"target_type":"category","target_id":"%s"}`, catID))
	if status != http.StatusCreated {
		t.Fatalf("hide category: %d", status)
	}
	if feedHas(otherTopicID) {
		t.Fatal("topics of a hidden category must leave the global feed")
	}

	// The management payload carries human labels, never raw ids: the
	// category name lives in name/name_i18n, and reading a nonexistent
	// title column shipped empty labels the UI replaced with record ids.
	status, payload = doJSON(t, ts.URL, http.MethodGet, "/api/aerun/me/blacklist", tokens["player"], "", "")
	if status != http.StatusOK {
		t.Fatalf("list hidden: %d %v", status, payload)
	}
	labelOf := func(raw any) string {
		m, _ := raw.(map[string]any)
		for _, lang := range []string{"ru", "en"} {
			if v, _ := m[lang].(string); v != "" {
				return v
			}
		}
		return ""
	}
	seenTopic, seenCategory := false, false
	if items, _ := payload["items"].([]any); items != nil {
		for _, raw := range items {
			item, _ := raw.(map[string]any)
			switch item["target_type"] {
			case "topic":
				seenTopic = true
				if item["title"] != "Test Topic" || labelOf(item["category_title"]) == "" {
					t.Fatalf("hidden topic payload must carry title + category label, got %v", item)
				}
			case "category":
				seenCategory = true
				if labelOf(item["title"]) == "" {
					t.Fatalf("hidden category payload must carry its name label, got %v", item)
				}
			}
		}
	}
	if !seenTopic || !seenCategory {
		t.Fatalf("list must carry the hidden topic and category, got %v", payload)
	}

	// Toggle off restores the feed without deleting rows.
	setBlacklistToggle(t, app, false)
	if !feedHas(topicID) || !feedHas(otherTopicID) {
		t.Fatal("toggle off must stop feed filtering")
	}
}
