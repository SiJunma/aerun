package pocketbase

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// Achievements matrix: the third gamification system works with the
// economy and rewards off (badge granted, payload legs skipped and
// marked), single + levels (several levels in one check), the claim
// button is idempotent, enabling/creating grants nothing before a
// check or an event, secrets never leak, conditions read existing
// counters, the manage/grant split holds, and premoderation does not
// advance a condition before approval.

func setAchievements(t *testing.T, app core.App, on bool) {
	t.Helper()
	fs, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || fs == nil {
		t.Fatalf("forum_settings missing: %v", err)
	}
	fs.Set("enable_achievements", on)
	if err := app.Save(fs); err != nil {
		t.Fatalf("save forum_settings: %v", err)
	}
}

// backdateUser moves users.created into the past by raw SQL: the
// autodate field refuses a Set on an existing record.
func backdateUser(t *testing.T, app core.App, userID string, days int) {
	t.Helper()
	created := time.Now().UTC().AddDate(0, 0, -days).Format("2006-01-02 15:04:05.000Z")
	if _, err := app.DB().NewQuery(
		"UPDATE " + usersCollectionName + " SET created = {:created} WHERE id = {:id}",
	).Bind(dbx.Params{"created": created, "id": userID}).Execute(); err != nil {
		t.Fatalf("backdate user %s: %v", userID, err)
	}
}

func seedAchievementDef(t *testing.T, app core.App, title, conditionType string, threshold int, mutate func(*core.Record)) string {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(achievementDefsCollection)
	if err != nil {
		t.Fatalf("achievement defs collection: %v", err)
	}
	row := core.NewRecord(col)
	row.Set("title", map[string]any{"en": title, "ru": title})
	row.Set("description", map[string]any{"en": title + " desc", "ru": title + " desc"})
	row.Set("icon", "🏅")
	row.Set("condition_type", conditionType)
	row.Set("mode", achievementModeSingle)
	row.Set("threshold", threshold)
	row.Set("enabled", true)
	if mutate != nil {
		mutate(row)
	}
	if err := app.Save(row); err != nil {
		t.Fatalf("save achievement def %s: %v", title, err)
	}
	return row.Id
}

func achievementUnlockRows(t *testing.T, app core.App, userID, defID string) []*core.Record {
	t.Helper()
	rows, err := app.FindAllRecords(achievementUnlocksCollection,
		dbx.HashExp{"user_id": userID, "def_id": defID})
	if err != nil {
		t.Fatalf("list unlocks: %v", err)
	}
	return rows
}

func achievementCheck(t *testing.T, serverURL, token, key string) (int, []any) {
	t.Helper()
	code, payload := doJSON(t, serverURL, http.MethodPost, "/api/aerun/me/achievements/check", token, key, `{}`)
	unlocked, _ := payload["unlocked"].([]any)
	return code, unlocked
}

func TestAchievementsMatrix(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	root, player, spectator := tokens["root"], tokens["player"], tokens["spectator"]

	call := func(method, path, body string, headers map[string]string) (int, string) {
		res := requestJSON(t, server, method, path, body, headers)
		return res.StatusCode, readBody(t, res)
	}
	want := func(name string, got, wantCode int, body string) {
		t.Helper()
		if got != wantCode {
			t.Fatalf("%s = %d, want %d; body %s", name, got, wantCode, body)
		}
	}

	itemDef := seedItemDef(t, app, "Badge Charm", true, true, false, "hand")
	awardDef := seedAwardDef(t, app, "Badge Award", false, false)

	// Achievements ON, economy + rewards OFF.
	setSystems(t, app, false, false)
	setAchievements(t, app, true)

	// The player already qualifies (5 posts) before the definition
	// exists: creating it must grant nothing (no retroactive unlock).
	playerRec, err := app.FindRecordById(usersCollectionName, fixPlayerID)
	if err != nil {
		t.Fatal(err)
	}
	playerRec.Set("posts_count", 5)
	if err := app.Save(playerRec); err != nil {
		t.Fatalf("seed player counters: %v", err)
	}
	backdateUser(t, app, fixPlayerID, 400)
	singleDef := seedAchievementDef(t, app, "First Steps Badge", "posts", 1, func(row *core.Record) {
		row.Set("payload_item_def_id", itemDef)
		row.Set("payload_award_def_id", awardDef)
		row.Set("payload_currency", 50)
	})
	if rows := achievementUnlockRows(t, app, fixPlayerID, singleDef); len(rows) != 0 {
		t.Fatalf("def creation granted %d unlocks, want 0 (no retroactive)", len(rows))
	}

	// Own profile: progress visible, nothing unlocked yet.
	code, body := call(http.MethodGet, "/api/aerun/me/achievements", "", authHeaders(player))
	want("me achievements", code, http.StatusOK, body)
	if !strings.Contains(body, `"progress_current":5`) || !strings.Contains(body, `"progress_target":1`) {
		t.Fatalf("me payload missing progress 5/1: %s", body)
	}
	if !strings.Contains(body, `"enableAchievements":true`) {
		// enableAchievements lives on the settings snapshot, not here.
		code, body = call(http.MethodGet, "/api/aerun/settings", "", authHeaders(player))
		want("settings", code, http.StatusOK, body)
		if !strings.Contains(body, `"enableAchievements":true`) {
			t.Fatalf("settings payload missing enableAchievements: %s", body)
		}
	}

	// Claim: badge granted, every payload leg skipped + marked, no
	// balance, no item, one summary notification.
	code, unlocked := achievementCheck(t, server.URL, player, "ach-check-1")
	if code != http.StatusOK || len(unlocked) != 1 {
		t.Fatalf("check = %d unlocked %v, want 200 with 1", code, unlocked)
	}
	rows := achievementUnlockRows(t, app, fixPlayerID, singleDef)
	if len(rows) != 1 || rows[0].GetString("source") != achievementSourceClaim {
		t.Fatalf("unlock rows = %v, want one claim row", rows)
	}
	skipped := rows[0].GetString("skipped_legs")
	for _, leg := range []string{`"item"`, `"award"`, `"currency"`} {
		if !strings.Contains(skipped, leg) {
			t.Fatalf("skipped_legs = %s, want %s recorded", skipped, leg)
		}
	}
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 0 {
		t.Fatalf("balance = %d, want 0 (currency leg skipped)", bal)
	}
	if items := ownedItems(t, app, fixPlayerID); len(items) != 0 {
		t.Fatalf("owned items = %d, want 0 (item leg skipped)", len(items))
	}
	notices, err := app.FindAllRecords(notificationsCollectionName,
		dbx.HashExp{"recipient_id": fixPlayerID, "type": "achievement_unlocked"})
	if err != nil || len(notices) != 1 {
		t.Fatalf("achievement notifications = %d (%v), want exactly 1 summary", len(notices), err)
	}

	// Idempotent: a repeat check unlocks and notifies nothing.
	code, unlocked = achievementCheck(t, server.URL, player, "ach-check-2")
	if code != http.StatusOK || len(unlocked) != 0 {
		t.Fatalf("repeat check = %d unlocked %v, want 200 with 0", code, unlocked)
	}
	notices, _ = app.FindAllRecords(notificationsCollectionName,
		dbx.HashExp{"recipient_id": fixPlayerID, "type": "achievement_unlocked"})
	if len(notices) != 1 {
		t.Fatalf("notifications after repeat check = %d, want 1", len(notices))
	}

	// Levels: 400-day account, thresholds 30/365/730 — one check
	// unlocks two levels at once, per-level currency legs skipped.
	levelsDef := seedAchievementDef(t, app, "Old Timer", "account_age_days", 0, func(row *core.Record) {
		row.Set("mode", achievementModeLevels)
		row.Set("levels", []achievementLevel{
			{Level: 1, Threshold: 30, PayloadCurrency: 10},
			{Level: 2, Threshold: 365, Title: map[string]string{"en": "Veteran", "ru": "Ветеран"}, PayloadCurrency: 20},
			{Level: 3, Threshold: 730, PayloadCurrency: 30},
		})
	})
	code, unlocked = achievementCheck(t, server.URL, player, "ach-check-3")
	if code != http.StatusOK || len(unlocked) != 2 {
		t.Fatalf("levels check = %d unlocked %v, want 2 levels at once", code, unlocked)
	}
	rows = achievementUnlockRows(t, app, fixPlayerID, levelsDef)
	if len(rows) != 2 {
		t.Fatalf("levels unlock rows = %d, want 2", len(rows))
	}
	code, body = call(http.MethodGet, "/api/aerun/me/achievements", "", authHeaders(player))
	want("me after levels", code, http.StatusOK, body)
	if !strings.Contains(body, `"current_level":2`) || !strings.Contains(body, `"progress_target":730`) {
		t.Fatalf("me payload missing current_level 2 / target 730: %s", body)
	}

	// Secret: invisible to the owner before unlocking and to others;
	// visible on the public showcase once unlocked; still invisible
	// in another member's own list.
	secretDef := seedAchievementDef(t, app, "Hidden Badge", "registered", 1, func(row *core.Record) {
		row.Set("secret", true)
	})
	code, body = call(http.MethodGet, "/api/aerun/me/achievements", "", authHeaders(player))
	want("me with locked secret", code, http.StatusOK, body)
	if strings.Contains(body, "Hidden Badge") {
		t.Fatalf("locked secret leaked into own list: %s", body)
	}
	code, body = call(http.MethodGet, "/api/aerun/users/"+fixPlayerID+"/achievements", "", authHeaders(spectator))
	want("public showcase", code, http.StatusOK, body)
	if strings.Contains(body, "Hidden Badge") {
		t.Fatalf("locked secret leaked into public showcase: %s", body)
	}
	if !strings.Contains(body, "First Steps Badge") {
		t.Fatalf("public showcase missing earned badge: %s", body)
	}
	code, unlocked = achievementCheck(t, server.URL, player, "ach-check-4")
	if code != http.StatusOK || len(unlocked) != 1 {
		t.Fatalf("secret check = %d unlocked %v, want the secret", code, unlocked)
	}
	_ = secretDef
	code, body = call(http.MethodGet, "/api/aerun/users/"+fixPlayerID+"/achievements", "", authHeaders(spectator))
	want("public showcase after secret", code, http.StatusOK, body)
	if !strings.Contains(body, "Hidden Badge") {
		t.Fatalf("unlocked secret missing from public showcase: %s", body)
	}
	code, body = call(http.MethodGet, "/api/aerun/me/achievements", "", authHeaders(spectator))
	want("spectator own list", code, http.StatusOK, body)
	if strings.Contains(body, "Hidden Badge") {
		t.Fatalf("secret leaked into another member's own list: %s", body)
	}

	// Disabled definition already unlocked: shown as earned, no
	// progress target.
	defRec, err := app.FindRecordById(achievementDefsCollection, singleDef)
	if err != nil {
		t.Fatal(err)
	}
	defRec.Set("enabled", false)
	if err := app.Save(defRec); err != nil {
		t.Fatal(err)
	}
	code, body = call(http.MethodGet, "/api/aerun/me/achievements", "", authHeaders(player))
	want("me with disabled earned def", code, http.StatusOK, body)
	var mePayload struct {
		Items []struct {
			Def struct {
				ID string `json:"id"`
			} `json:"def"`
			ProgressTarget *int `json:"progress_target"`
			Maxed          bool `json:"maxed"`
		} `json:"items"`
	}
	if err := json.Unmarshal([]byte(body), &mePayload); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, item := range mePayload.Items {
		if item.Def.ID == singleDef {
			found = true
			if item.ProgressTarget != nil || !item.Maxed {
				t.Fatalf("disabled earned def: target=%v maxed=%v, want null/true", item.ProgressTarget, item.Maxed)
			}
		}
	}
	if !found {
		t.Fatal("disabled earned def missing from own list")
	}
	defRec.Set("enabled", true)
	if err := app.Save(defRec); err != nil {
		t.Fatal(err)
	}

	// Permission split: manage configures, grant unlocks, neither
	// does the other's job; both may read the definitions list.
	mustCreateRole(t, app, "achmanager", []auth.Permission{auth.PermViewForum, auth.PermManageEconomy})
	mustCreateRole(t, app, "achgranter", []auth.Permission{auth.PermViewForum, auth.PermEconomyGrant})
	mustCreateRole(t, app, "achviewer", []auth.Permission{auth.PermViewForum})
	mgrToken := createTestUser(t, app, "userachmanager1", "achmgr@example.com", "AchManager", auth.Role("achmanager"), auth.StatusActive)
	grantToken := createTestUser(t, app, "userachgranter1", "achgrant@example.com", "AchGranter", auth.Role("achgranter"), auth.StatusActive)
	viewerToken := createTestUser(t, app, "userachviewer01", "achview@example.com", "AchViewer", auth.Role("achviewer"), auth.StatusActive)

	for name, token := range map[string]string{"manage": mgrToken, "grant": grantToken} {
		code, body = call(http.MethodGet, "/api/aerun/admin/achievements/defs", "", authHeaders(token))
		want("admin defs by "+name, code, http.StatusOK, body)
	}
	code, body = call(http.MethodGet, "/api/aerun/admin/achievements/defs", "", authHeaders(viewerToken))
	want("admin defs by viewer", code, http.StatusForbidden, body)

	defBody := `{"title":{"en":"Managed Badge","ru":"Managed Badge"},"condition_type":"registered","mode":"single","threshold":1,"enabled":true}`
	code, body = call(http.MethodPost, "/api/aerun/admin/achievements/defs", defBody, withIdem(grantToken, "ach-grant-create"))
	want("grant-only create def", code, http.StatusForbidden, body)
	code, body = call(http.MethodPost, "/api/aerun/admin/achievements/defs", defBody, withIdem(mgrToken, "ach-mgr-create"))
	want("manage create def", code, http.StatusCreated, body)
	var created struct {
		Def struct {
			ID string `json:"id"`
		} `json:"def"`
	}
	if err := json.Unmarshal([]byte(body), &created); err != nil || created.Def.ID == "" {
		t.Fatalf("created def payload: %s (%v)", body, err)
	}
	managedDef := created.Def.ID

	// Category create (manage) + validation refusals.
	code, body = call(http.MethodPost, "/api/aerun/admin/achievements/categories",
		`{"slug":"general","title":{"en":"General","ru":"Общие"},"sort_order":1,"enabled":true}`,
		withIdem(mgrToken, "ach-mgr-cat"))
	want("manage create category", code, http.StatusCreated, body)
	code, body = call(http.MethodPost, "/api/aerun/admin/achievements/defs",
		`{"title":{"en":"Bad"},"condition_type":"nope","mode":"single","threshold":1,"enabled":true}`,
		withIdem(mgrToken, "ach-mgr-bad-cond"))
	want("unknown condition refused", code, http.StatusBadRequest, body)
	code, body = call(http.MethodPost, "/api/aerun/admin/achievements/defs",
		`{"title":{"en":"Bad Levels"},"condition_type":"posts","mode":"levels","enabled":true,"levels":[{"level":1,"threshold":10},{"level":2,"threshold":10}]}`,
		withIdem(mgrToken, "ach-mgr-bad-levels"))
	want("non-increasing levels refused", code, http.StatusBadRequest, body)

	grantBody := fmt.Sprintf(`{"user_id":%q,"def_id":%q,"level":0}`, fixSpectatorID, managedDef)
	code, body = call(http.MethodPost, "/api/aerun/admin/achievements/grant", grantBody, withIdem(mgrToken, "ach-mgr-grant"))
	want("manage-only manual grant", code, http.StatusForbidden, body)
	code, body = call(http.MethodPost, "/api/aerun/admin/achievements/grant", grantBody, withIdem(grantToken, "ach-grant-grant"))
	want("grant manual unlock", code, http.StatusOK, body)
	if rows := achievementUnlockRows(t, app, fixSpectatorID, managedDef); len(rows) != 1 || rows[0].GetString("source") != achievementSourceManual {
		t.Fatalf("manual unlock rows = %v, want one manual row", rows)
	}
	code, body = call(http.MethodPost, "/api/aerun/admin/achievements/revoke", grantBody, withIdem(mgrToken, "ach-mgr-revoke"))
	want("manage-only revoke", code, http.StatusForbidden, body)
	code, body = call(http.MethodPost, "/api/aerun/admin/achievements/revoke", grantBody, withIdem(grantToken, "ach-grant-revoke"))
	want("grant revoke", code, http.StatusOK, body)
	if rows := achievementUnlockRows(t, app, fixSpectatorID, managedDef); len(rows) != 0 {
		t.Fatalf("unlock rows after revoke = %d, want 0", len(rows))
	}

	// Narrow toggle PATCH: manage may flip enableAchievements alone,
	// never mixed with other fields; grant may not flip it at all.
	code, body = call(http.MethodPatch, "/api/aerun/admin/settings",
		`{"enableAchievements":false}`, withIdem(grantToken, "ach-grant-toggle"))
	want("grant-only toggle PATCH", code, http.StatusForbidden, body)
	code, body = call(http.MethodPatch, "/api/aerun/admin/settings",
		`{"enableAchievements":false,"forumName":"Hijacked"}`, withIdem(mgrToken, "ach-mgr-mixed"))
	want("manage mixed PATCH", code, http.StatusForbidden, body)
	code, body = call(http.MethodPatch, "/api/aerun/admin/settings",
		`{"enableAchievements":false}`, withIdem(mgrToken, "ach-mgr-toggle-off"))
	want("manage toggle PATCH off", code, http.StatusOK, body)

	// Frozen while off: check + manual grant refused, surfaces empty,
	// admin config still readable/writable.
	code, _ = achievementCheck(t, server.URL, player, "ach-check-off")
	if code != http.StatusForbidden {
		t.Fatalf("check while off = %d, want 403", code)
	}
	code, body = call(http.MethodPost, "/api/aerun/admin/achievements/grant", grantBody, withIdem(grantToken, "ach-grant-off"))
	want("manual grant while off", code, http.StatusForbidden, body)
	code, body = call(http.MethodGet, "/api/aerun/me/achievements", "", authHeaders(player))
	want("me while off", code, http.StatusOK, body)
	if !strings.Contains(body, `"enabled":false`) || strings.Contains(body, "First Steps Badge") {
		t.Fatalf("me while off must be empty+disabled: %s", body)
	}
	code, body = call(http.MethodGet, "/api/aerun/admin/achievements/defs", "", authHeaders(mgrToken))
	want("admin defs while off", code, http.StatusOK, body)
	code, body = call(http.MethodPatch, "/api/aerun/admin/settings",
		`{"enableAchievements":true}`, withIdem(mgrToken, "ach-mgr-toggle-on"))
	want("manage toggle PATCH on", code, http.StatusOK, body)
	_ = root
}

func TestAchievementsConditionsAndAutoUnlock(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	root, player, spectator := tokens["root"], tokens["player"], tokens["spectator"]

	call := func(method, path, body string, headers map[string]string) (int, string) {
		res := requestJSON(t, server, method, path, body, headers)
		return res.StatusCode, readBody(t, res)
	}
	want := func(name string, got, wantCode int, body string) {
		t.Helper()
		if got != wantCode {
			t.Fatalf("%s = %d, want %d; body %s", name, got, wantCode, body)
		}
	}

	setSystems(t, app, true, true)
	setAchievements(t, app, true)

	// Reputation: a +1 profile vote auto-unlocks, payload pays.
	repDef := seedAchievementDef(t, app, "Respected", "reputation", 1, func(row *core.Record) {
		row.Set("payload_currency", 7)
	})
	code, body := call(http.MethodPost, "/api/aerun/users/"+fixPlayerID+"/vote",
		`{"value":1}`, withIdem(tokens["moderator"], "ach-rep-vote"))
	want("profile vote", code, http.StatusOK, body)
	rows := achievementUnlockRows(t, app, fixPlayerID, repDef)
	if len(rows) != 1 || rows[0].GetString("source") != achievementSourceAuto {
		t.Fatalf("reputation unlock rows = %v, want one auto row", rows)
	}
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 7 {
		t.Fatalf("balance = %d, want 7 (payload currency paid)", bal)
	}

	// Currency earned: a manual grant of 100 crosses the threshold;
	// the payload leg pays on top.
	earnedDef := seedAchievementDef(t, app, "Earner", "currency_earned", 100, func(row *core.Record) {
		row.Set("payload_currency", 5)
	})
	code, body = call(http.MethodPost, "/api/aerun/admin/economy/grant",
		fmt.Sprintf(`{"user_id":%q,"amount":100,"reason":"seed"}`, fixPlayerID),
		withIdem(root, "ach-earned-seed"))
	want("manual currency grant", code, http.StatusOK, body)
	if rows := achievementUnlockRows(t, app, fixPlayerID, earnedDef); len(rows) != 1 {
		t.Fatalf("currency_earned unlock rows = %d, want 1", len(rows))
	}
	if bal, earned := economyBalanceOf(t, app, fixPlayerID); bal != 112 || earned != 112 {
		t.Fatalf("balance/earned = %d/%d, want 112/112", bal, earned)
	}

	// First purchase: buying a shop good auto-unlocks for the buyer.
	seedLockedProfileField(t, app)
	good := seedShopGood(t, app, 10, -1, economyGoodProfileField)
	purchaseDef := seedAchievementDef(t, app, "First Purchase", "first_purchase", 1, nil)
	code, body = call(http.MethodPost, "/api/aerun/shop/buy",
		fmt.Sprintf(`{"good_id":%q}`, good), withIdem(player, "ach-buy"))
	want("shop buy", code, http.StatusCreated, body)
	if rows := achievementUnlockRows(t, app, fixPlayerID, purchaseDef); len(rows) != 1 {
		t.Fatalf("first_purchase unlock rows = %d, want 1", len(rows))
	}

	// Post conditions: creating a topic auto-unlocks posts/topics/
	// post_in_category.
	catID := getGeneralCategoryID(t, app)
	postsDef := seedAchievementDef(t, app, "Poster", "posts", 1, nil)
	topicsDef := seedAchievementDef(t, app, "Topic Starter", "topics", 1, nil)
	categoryDef := seedAchievementDef(t, app, "Local", "post_in_category", 1, func(row *core.Record) {
		row.Set("condition_target", catID)
	})
	code, body = call(http.MethodPost, "/api/aerun/topics",
		fmt.Sprintf(`{"category_id":%q,"title":"Achievement topic","content":"opening post body"}`, catID),
		withIdem(player, "ach-topic"))
	want("create topic", code, http.StatusCreated, body)
	for name, defID := range map[string]string{"posts": postsDef, "topics": topicsDef, "post_in_category": categoryDef} {
		if rows := achievementUnlockRows(t, app, fixPlayerID, defID); len(rows) != 1 {
			t.Fatalf("%s unlock rows = %d, want 1 (auto on post)", name, len(rows))
		}
	}

	// Streak: yesterday's streak of 3 + today's visit heartbeat = 4.
	streakDef := seedAchievementDef(t, app, "Streaker", "streak_days", 4, nil)
	metrics := loadOrCreateMetrics(app, fixPlayerID)
	if metrics == nil {
		t.Fatal("metrics row missing")
	}
	metrics.Set("current_streak", 3)
	metrics.Set("last_active_day", time.Now().UTC().AddDate(0, 0, -1).Format("2006-01-02"))
	if err := app.Save(metrics); err != nil {
		t.Fatal(err)
	}
	code, body = call(http.MethodPost, "/api/aerun/presence/heartbeat", `{}`, authHeaders(player))
	want("heartbeat", code, http.StatusOK, body)
	if rows := achievementUnlockRows(t, app, fixPlayerID, streakDef); len(rows) != 1 {
		t.Fatalf("streak unlock rows = %d, want 1 (auto on visit)", len(rows))
	}

	// Account age via claim for another member.
	ageDef := seedAchievementDef(t, app, "Week Old", "account_age_days", 7, nil)
	backdateUser(t, app, fixSpectatorID, 10)
	if rows := achievementUnlockRows(t, app, fixSpectatorID, ageDef); len(rows) != 0 {
		t.Fatal("age def granted retroactively on creation")
	}
	code, unlocked := achievementCheck(t, server.URL, spectator, "ach-age-check")
	foundAge := false
	for _, item := range unlocked {
		if m, ok := item.(map[string]any); ok && m["def_id"] == ageDef {
			foundAge = true
		}
	}
	if code != http.StatusOK || !foundAge {
		t.Fatalf("age check = %d unlocked %v, want the age badge", code, unlocked)
	}
}

func TestAchievementsPremoderationSeam(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	player, moderator := tokens["player"], tokens["moderator"]

	setSystems(t, app, false, false)
	setAchievements(t, app, true)
	enablePremoderation(t, app)
	catID := getGeneralCategoryID(t, app)
	setCategorySpecialSettings(t, app, catID)

	postsDef := seedAchievementDef(t, app, "Two Posts", "posts", 2, nil)

	st, payload := doJSON(t, server.URL, http.MethodPost, "/api/aerun/topics", player, "ach-premod-topic",
		fmt.Sprintf(`{"category_id":%q,"title":"Premod topic","content":"opening post body long enough"}`, catID))
	if st != http.StatusCreated {
		t.Fatalf("create topic: %d %v", st, payload)
	}
	topicID := payload["topic_id"].(string)
	st, _ = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/topics/"+topicID, player, "ach-premod-enable",
		`{"require_post_approval":true}`)
	if st != http.StatusOK {
		t.Fatalf("enable approval: %d", st)
	}
	st, payload = doJSON(t, server.URL, http.MethodPut, "/api/aerun/topics/"+topicID+"/draft", player, "ach-premod-draft",
		`{"content":"reply awaiting approval"}`)
	if st != http.StatusOK {
		t.Fatalf("save draft: %d %v", st, payload)
	}
	draftID := payload["draft"].(map[string]any)["id"].(string)
	st, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/drafts/"+draftID+"/publish", player, "ach-premod-publish", "")
	if st != http.StatusOK {
		t.Fatalf("publish draft: %d %v", st, payload)
	}
	postID := payload["post_id"].(string)
	if got := mustPostState(t, app, postID); got != moderationPending {
		t.Fatalf("state = %q, want pending", got)
	}

	// While pending: no auto unlock, and even the claim button sees
	// progress 1/2 — the pending post moves nothing.
	if rows := achievementUnlockRows(t, app, fixPlayerID, postsDef); len(rows) != 0 {
		t.Fatal("pending post unlocked the achievement before approval")
	}
	code, unlocked := achievementCheck(t, server.URL, player, "ach-premod-check")
	if code != http.StatusOK || len(unlocked) != 0 {
		t.Fatalf("check while pending = %d unlocked %v, want none", code, unlocked)
	}
	if m := loadOrCreateMetrics(app, fixPlayerID); m == nil || m.GetInt("posts_count") != 1 {
		t.Fatalf("metrics posts_count = %v, want 1 while pending", m)
	}

	// Approval is the publication moment: auto unlock fires.
	st, _ = doJSON(t, server.URL, http.MethodPost, "/api/aerun/posts/"+postID+"/approve", moderator, "ach-premod-approve", `{}`)
	if st != http.StatusOK {
		t.Fatalf("approve: %d", st)
	}
	rows := achievementUnlockRows(t, app, fixPlayerID, postsDef)
	if len(rows) != 1 || rows[0].GetString("source") != achievementSourceAuto {
		t.Fatalf("unlock rows after approval = %v, want one auto row", rows)
	}
	if m := loadOrCreateMetrics(app, fixPlayerID); m == nil || m.GetInt("posts_count") != 2 {
		t.Fatalf("metrics posts_count after approval = %v, want 2", m)
	}
}

func TestAutoOnlyNewThresholds(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	enableEconomy(t, app, 0)
	cat := getGeneralCategoryID(t, app)
	st, body := doJSON(t, server.URL, "POST", "/api/aerun/topics", tokens["player"], "before-enabled", `{"category_id":"`+cat+`","title":"Previous topic","content":"opening post"}`)
	if st != 201 {
		t.Fatalf("%d %v", st, body)
	}
	topic := body["topic_id"].(string)
	backdateUser(t, app, fixPlayerID, 30)
	setAchievements(t, app, true)
	var old []string
	for _, kind := range []string{"registered", "account_age_days", "posts", "topics", "post_in_category", "post_in_topic", "streak_days"} {
		old = append(old, seedAchievementDef(t, app, kind, kind, 1, func(r *core.Record) {
			if kind == "post_in_category" {
				r.Set("condition_target", cat)
			}
			if kind == "post_in_topic" {
				r.Set("condition_target", topic)
			}
		}))
	}
	fresh := seedAchievementDef(t, app, "New", "posts", 2, nil)
	recordVisitDay(app, fixPlayerID)
	st, body = doJSON(t, server.URL, "POST", "/api/aerun/topics/"+topic+"/posts", tokens["player"], "after-enabled", `{"content":"one more post"}`)
	if st != 201 {
		t.Fatalf("%d %v", st, body)
	}
	if len(achievementUnlockRows(t, app, fixPlayerID, fresh)) != 1 {
		t.Error("missed new threshold")
	}
	for _, id := range old {
		if len(achievementUnlockRows(t, app, fixPlayerID, id)) != 0 {
			t.Errorf("old threshold %s auto-unlocked", id)
		}
	}
	code, unlocked := achievementCheck(t, server.URL, tokens["player"], "claim-old")
	if code != 200 || len(unlocked) != len(old) {
		t.Errorf("claim: %d, %d", code, len(unlocked))
	}
}
