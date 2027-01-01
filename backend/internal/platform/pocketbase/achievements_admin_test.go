package pocketbase

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// Achievements admin parity (owner, 2026-12-31): sparse enabled
// toggle, cascade delete, category edit/delete, holders admin +
// public with the secret rule, short text round-trip, and a
// notification on every fresh unlock (manual and secret included).
func TestAchievementsAdminParity(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	root, player, spectator := tokens["root"], tokens["player"], tokens["spectator"]
	setAchievements(t, app, true)

	// Create with short text + a level carrying its own short text,
	// description and image: all of it round-trips in the payload.
	code, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/admin/achievements/defs", root, "ach-admin-create", `{
		"title": {"en": "Poster", "ru": "Постер"},
		"description": {"en": "<p>Post <b>a lot</b></p>", "ru": "<p>Пиши <b>много</b></p>"},
		"short_text": {"en": "For posting", "ru": "За посты"},
		"condition_type": "posts", "mode": "levels", "enabled": true,
		"levels": [
			{"level": 1, "threshold": 1},
			{"level": 2, "threshold": 10,
			 "title": {"en": "Pro Poster", "ru": "Про-постер"},
			 "description": {"en": "Ten posts", "ru": "Десять постов"},
			 "short_text": {"en": "Ten!", "ru": "Десять!"},
			 "image_url": "/api/files/level2.png"}
		]
	}`)
	if code != http.StatusCreated {
		t.Fatalf("create = %d, want 201; payload %v", code, payload)
	}
	def, _ := payload["def"].(map[string]any)
	defID, _ := def["id"].(string)
	if defID == "" {
		t.Fatalf("create payload missing def id: %v", payload)
	}
	if short, _ := def["short_text"].(map[string]any); short["ru"] != "За посты" {
		t.Fatalf("short_text round-trip = %v", def["short_text"])
	}
	levels, _ := def["levels"].([]any)
	if len(levels) != 2 {
		t.Fatalf("levels = %v, want 2", def["levels"])
	}
	level2, _ := levels[1].(map[string]any)
	if level2["image_url"] != "/api/files/level2.png" {
		t.Fatalf("level image_url = %v", level2)
	}
	if short, _ := level2["short_text"].(map[string]any); short["en"] != "Ten!" {
		t.Fatalf("level short_text = %v", level2)
	}

	// Sparse toggle: {enabled:false} changes nothing else, even a
	// title edited after the list was read.
	row, err := app.FindRecordById(achievementDefsCollection, defID)
	if err != nil {
		t.Fatal(err)
	}
	row.Set("title", map[string]any{"en": "Renamed", "ru": "Переименовано"})
	if err := app.Save(row); err != nil {
		t.Fatal(err)
	}
	code, payload = doJSON(t, server.URL, http.MethodPatch,
		"/api/aerun/admin/achievements/defs/"+defID, root, "ach-admin-toggle", `{"enabled": false}`)
	if code != http.StatusOK {
		t.Fatalf("sparse toggle = %d, want 200; payload %v", code, payload)
	}
	row, _ = app.FindRecordById(achievementDefsCollection, defID)
	if row.GetBool("enabled") {
		t.Fatal("sparse toggle did not disable")
	}
	if title := bilingualPayload(row.Get("title")); title["en"] != "Renamed" {
		t.Fatalf("sparse toggle overwrote concurrent title edit: %v", title)
	}
	if got := decodeAchievementLevels(row.Get("levels")); len(got) != 2 || got[1].ImageURL == "" {
		t.Fatalf("sparse toggle disturbed levels: %+v", got)
	}
	// A non-boolean sparse toggle is refused, not applied.
	code, _ = doJSON(t, server.URL, http.MethodPatch,
		"/api/aerun/admin/achievements/defs/"+defID, root, "ach-admin-toggle-bad", `{"enabled": "no"}`)
	if code == http.StatusOK {
		t.Fatal("non-boolean enabled toggle accepted")
	}
	// Back on for the grant below.
	code, _ = doJSON(t, server.URL, http.MethodPatch,
		"/api/aerun/admin/achievements/defs/"+defID, root, "ach-admin-toggle-on", `{"enabled": true}`)
	if code != http.StatusOK {
		t.Fatalf("toggle on = %d, want 200", code)
	}

	// Manual grant notifies; a repeat grant (already unlocked) does not.
	grant := func(key string) (int, map[string]any) {
		return doJSON(t, server.URL, http.MethodPost, "/api/aerun/admin/achievements/grant",
			root, key, fmt.Sprintf(`{"user_id": %q, "def_id": %q, "level": 1}`, fixPlayerID, defID))
	}
	code, payload = grant("ach-admin-grant-1")
	if code != http.StatusOK || payload["unlocked"] != true {
		t.Fatalf("grant = %d %v, want 200 unlocked:true", code, payload)
	}
	notices, err := app.FindAllRecords(notificationsCollectionName,
		dbx.HashExp{"recipient_id": fixPlayerID, "type": "achievement_unlocked"})
	if err != nil || len(notices) != 1 {
		t.Fatalf("manual grant notifications = %d (%v), want 1", len(notices), err)
	}
	code, payload = grant("ach-admin-grant-2")
	if code != http.StatusOK || payload["unlocked"] != false {
		t.Fatalf("repeat grant = %d %v, want 200 unlocked:false", code, payload)
	}
	notices, _ = app.FindAllRecords(notificationsCollectionName,
		dbx.HashExp{"recipient_id": fixPlayerID, "type": "achievement_unlocked"})
	if len(notices) != 1 {
		t.Fatalf("notifications after repeat grant = %d, want 1", len(notices))
	}

	// Holders: admin rows carry source; public folds to one per
	// member with level stats.
	code, payload = doJSON(t, server.URL, http.MethodGet,
		"/api/aerun/admin/achievements/defs/"+defID+"/holders", root, "", "")
	if code != http.StatusOK {
		t.Fatalf("admin holders = %d, want 200; %v", code, payload)
	}
	if payload["holders_count"] != float64(1) {
		t.Fatalf("admin holders_count = %v, want 1", payload["holders_count"])
	}
	items, _ := payload["items"].([]any)
	if len(items) != 1 || items[0].(map[string]any)["source"] != achievementSourceManual {
		t.Fatalf("admin holder items = %v, want one manual row", items)
	}
	stats, _ := payload["level_stats"].([]any)
	if len(stats) != 2 {
		t.Fatalf("level_stats = %v, want both defined rungs", stats)
	}
	code, payload = doJSON(t, server.URL, http.MethodGet,
		"/api/aerun/achievements/"+defID+"/holders", spectator, "", "")
	if code != http.StatusOK || payload["holders_count"] != float64(1) {
		t.Fatalf("public holders = %d %v, want 200 count 1", code, payload)
	}

	// Secret: holders hidden from non-holders (no count leak),
	// visible to the holder and staff; the unlock itself notifies.
	secretDef := seedAchievementDef(t, app, "Hidden Badge", "posts", 1, func(row *core.Record) {
		row.Set("secret", true)
	})
	code, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/admin/achievements/grant",
		root, "ach-admin-grant-secret",
		fmt.Sprintf(`{"user_id": %q, "def_id": %q, "level": 0}`, fixPlayerID, secretDef))
	if code != http.StatusOK || payload["unlocked"] != true {
		t.Fatalf("secret grant = %d %v, want 200 unlocked:true", code, payload)
	}
	notices, _ = app.FindAllRecords(notificationsCollectionName,
		dbx.HashExp{"recipient_id": fixPlayerID, "type": "achievement_unlocked"})
	if len(notices) != 2 {
		t.Fatalf("notifications after secret grant = %d, want 2 (secret unlock notifies)", len(notices))
	}
	code, payload = doJSON(t, server.URL, http.MethodGet,
		"/api/aerun/achievements/"+secretDef+"/holders", spectator, "", "")
	if code != http.StatusOK || payload["secret"] != true {
		t.Fatalf("secret holders for spectator = %d %v, want 200 secret:true", code, payload)
	}
	if _, leaked := payload["holders_count"]; leaked {
		t.Fatalf("secret holders leaked count to non-holder: %v", payload)
	}
	if items, _ := payload["items"].([]any); len(items) != 0 {
		t.Fatalf("secret holders leaked items to non-holder: %v", items)
	}
	code, payload = doJSON(t, server.URL, http.MethodGet,
		"/api/aerun/achievements/"+secretDef+"/holders", player, "", "")
	if code != http.StatusOK || payload["holders_count"] != float64(1) {
		t.Fatalf("secret holders for holder = %d %v, want 200 count 1", code, payload)
	}

	// Categories: create (no enabled in payload), edit, delete
	// unassigns definitions instead of deleting them.
	code, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/admin/achievements/categories",
		root, "ach-admin-cat-create",
		`{"slug": "posting", "title": {"en": "Posting", "ru": "Посты"}, "sort_order": 1}`)
	if code != http.StatusCreated {
		t.Fatalf("category create = %d, want 201; %v", code, payload)
	}
	category, _ := payload["category"].(map[string]any)
	categoryID, _ := category["id"].(string)
	if categoryID == "" {
		t.Fatalf("category payload missing id: %v", payload)
	}
	if _, leaked := category["enabled"]; leaked {
		t.Fatalf("category payload still exposes dead enabled flag: %v", category)
	}
	row, _ = app.FindRecordById(achievementDefsCollection, defID)
	row.Set("category_id", categoryID)
	if err := app.Save(row); err != nil {
		t.Fatal(err)
	}
	code, payload = doJSON(t, server.URL, http.MethodPatch,
		"/api/aerun/admin/achievements/categories/"+categoryID, root, "ach-admin-cat-edit",
		`{"slug": "posting-2", "title": {"en": "Posting!", "ru": "Посты!"}, "sort_order": 2}`)
	if code != http.StatusOK {
		t.Fatalf("category edit = %d, want 200; %v", code, payload)
	}
	code, payload = doJSON(t, server.URL, http.MethodDelete,
		"/api/aerun/admin/achievements/categories/"+categoryID, root, "ach-admin-cat-delete", "")
	if code != http.StatusOK || payload["defs_unassigned"] != float64(1) {
		t.Fatalf("category delete = %d %v, want 200 unassigned 1", code, payload)
	}
	row, err = app.FindRecordById(achievementDefsCollection, defID)
	if err != nil || row == nil {
		t.Fatalf("definition vanished with its category: %v", err)
	}
	if row.GetString("category_id") != "" {
		t.Fatalf("category_id = %q after category delete, want cleared", row.GetString("category_id"))
	}

	// Delete definition cascades unlock rows.
	code, payload = doJSON(t, server.URL, http.MethodDelete,
		"/api/aerun/admin/achievements/defs/"+defID, root, "ach-admin-def-delete", "")
	if code != http.StatusOK || payload["unlocks_removed"] != float64(1) {
		t.Fatalf("def delete = %d %v, want 200 unlocks_removed 1", code, payload)
	}
	if rows := achievementUnlockRows(t, app, fixPlayerID, defID); len(rows) != 0 {
		t.Fatalf("unlock rows after cascade delete = %d, want 0", len(rows))
	}
	if gone, _ := app.FindRecordById(achievementDefsCollection, defID); gone != nil {
		t.Fatal("definition still present after delete")
	}
}
