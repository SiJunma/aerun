package pocketbase

import (
	"bytes"
	"encoding/json"
	"maps"
	"net/http"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/SiJunma/aerun/backend/internal/auth"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// Top page matrix (PLAN_TOP_PAGE.md): system gates, the narrowing
// configurator, hidden topics counted in aggregate without leaking
// titles, premoderation counting only after approval (in the approval
// period), the game-post definition, money tops respecting balance
// visibility, the effective visit streak, guest access and the
// disabled page.

func setTopPage(t *testing.T, app core.App, on bool, config string) {
	t.Helper()
	fs, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || fs == nil {
		t.Fatalf("forum_settings missing: %v", err)
	}
	fs.Set("enable_top_page", on)
	if config != "" {
		var decoded map[string]any
		if err := json.Unmarshal([]byte(config), &decoded); err != nil {
			t.Fatal(err)
		}
		fs.Set("top_page_config", decoded)
	}
	if err := app.Save(fs); err != nil {
		t.Fatalf("save forum_settings: %v", err)
	}
}

func setForumToggle(t *testing.T, app core.App, field string, on bool) {
	t.Helper()
	fs, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || fs == nil {
		t.Fatalf("forum_settings missing: %v", err)
	}
	fs.Set(field, on)
	if err := app.Save(fs); err != nil {
		t.Fatalf("save %s: %v", field, err)
	}
}

func seedTopTopic(t *testing.T, app core.App, authorID, title string, game bool) string {
	t.Helper()
	catID := seedCategoryForEconomy(t, app)
	col, err := app.FindCollectionByNameOrId(topicsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	topic := core.NewRecord(col)
	topic.Set("category_id", catID)
	topic.Set("author_id", authorID)
	topic.Set("title", title)
	topic.Set("is_game_topic", game)
	if err := app.Save(topic); err != nil {
		t.Fatalf("save topic: %v", err)
	}
	return topic.Id
}

func seedTopPost(t *testing.T, app core.App, topicID, authorID, state string, created, moderatedAt time.Time, excludeGame bool) string {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(postsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	post := core.NewRecord(col)
	post.Set("topic_id", topicID)
	post.Set("author_id", authorID)
	post.Set("content", "top test post")
	post.Set("moderation_state", state)
	post.Set("exclude_from_game_count", excludeGame)
	if err := app.Save(post); err != nil {
		t.Fatalf("save post: %v", err)
	}
	// Autodate refuses a Set on created; backdate by raw SQL like the
	// other suites do.
	moderated := ""
	if !moderatedAt.IsZero() {
		moderated = moderatedAt.UTC().Format(pbDateFormat)
	}
	if _, err := app.DB().NewQuery(
		"UPDATE " + postsCollectionName + " SET created = {:created}, moderated_at = {:moderated} WHERE id = {:id}",
	).Bind(dbx.Params{
		"created":   created.UTC().Format(pbDateFormat),
		"moderated": moderated,
		"id":        post.Id,
	}).Execute(); err != nil {
		t.Fatalf("backdate post: %v", err)
	}
	return post.Id
}

func getTops(t *testing.T, serverURL, token string) (int, map[string]any, string) {
	t.Helper()
	code, payload := doJSON(t, serverURL, http.MethodGet, "/api/aerun/tops", token, "", "")
	raw, _ := json.Marshal(payload)
	return code, payload, string(raw)
}

func topBlocks(payload map[string]any) []map[string]any {
	raw, _ := payload["blocks"].([]any)
	out := []map[string]any{}
	for _, b := range raw {
		if m, ok := b.(map[string]any); ok {
			out = append(out, m)
		}
	}
	return out
}

func topBlockByID(payload map[string]any, id string) map[string]any {
	for _, b := range topBlocks(payload) {
		if b["id"] == id {
			return b
		}
	}
	return nil
}

func topEntryValue(block map[string]any, userID string) (float64, bool) {
	entries, _ := block["entries"].([]any)
	for _, e := range entries {
		m, _ := e.(map[string]any)
		if m["user_id"] == userID {
			v, _ := m["value"].(float64)
			return v, true
		}
	}
	return 0, false
}

func TestTopPeriodBoundsDST(t *testing.T) {
	loc, err := time.LoadLocation("America/Toronto")
	if err != nil {
		t.Fatal(err)
	}
	// Spring forward 2026-03-08: the Mon 2026-03-02 .. Sun 2026-03-08
	// week is 167 hours, March 2026 is 31 days minus one hour.
	now := time.Date(2026, 3, 4, 12, 0, 0, 0, loc)
	start, end, label := topPeriodBounds(now, loc, "week")
	if got := end.Sub(start); got != 167*time.Hour {
		t.Fatalf("spring week = %v, want 167h", got)
	}
	if label["from"] != "2026-03-02" || label["to"] != "2026-03-08" {
		t.Fatalf("week label = %v", label)
	}
	start, end, _ = topPeriodBounds(now, loc, "month")
	if got := end.Sub(start); got != 31*24*time.Hour-time.Hour {
		t.Fatalf("spring month = %v, want 743h", got)
	}
	// Fall back 2026-11-01: the week Mon 2026-10-26 .. Sun 2026-11-01
	// is 169 hours.
	now = time.Date(2026, 10, 28, 12, 0, 0, 0, loc)
	start, end, _ = topPeriodBounds(now, loc, "week")
	if got := end.Sub(start); got != 169*time.Hour {
		t.Fatalf("fall week = %v, want 169h", got)
	}
	// Sunday belongs to the week that started the previous Monday.
	now = time.Date(2026, 12, 20, 12, 0, 0, 0, loc) // Sunday
	_, _, label = topPeriodBounds(now, loc, "week")
	if label["from"] != "2026-12-14" || label["to"] != "2026-12-20" {
		t.Fatalf("sunday week label = %v", label)
	}
}

func TestEffectiveStreak(t *testing.T) {
	loc, err := time.LoadLocation("America/Toronto")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 21, 0, 30, 0, 0, loc)
	if got := effectiveStreak(5, "2026-12-21", now, loc); got != 5 {
		t.Fatalf("today streak = %d, want 5", got)
	}
	if got := effectiveStreak(5, "2026-12-20", now, loc); got != 5 {
		t.Fatalf("yesterday streak = %d, want 5 (still alive)", got)
	}
	if got := effectiveStreak(5, "2026-12-19", now, loc); got != 0 {
		t.Fatalf("day-before-yesterday streak = %d, want 0 (missed a day)", got)
	}
}

// Use the same fixtures as the JS and type tests. Compare the actual JSON
// before any defaults. Only IDs and the wall-clock periods vary by run.
func topsContract(t *testing.T, app core.App, url string) func(string, string, ...string) {
	t.Helper()
	data, err := os.ReadFile("testdata/contracts/tops-catalog.json")
	if err != nil {
		t.Fatal(err)
	}
	var catalog []json.RawMessage
	if err := json.Unmarshal(data, &catalog); err != nil || len(catalog) != 16 || len(topCatalog) != 16 {
		t.Fatalf("expected 16 catalog pairs: %v", err)
	}
	for i, entry := range topCatalog {
		var pair []*string
		if err := json.Unmarshal(catalog[i], &pair); err != nil || len(pair) != 2 || pair[0] == nil || pair[1] == nil ||
			*pair[0] != entry.ID || *pair[1] != entry.System {
			t.Fatalf("catalog[%d] = %s, want %q/%q", i, catalog[i], entry.ID, entry.System)
		}
	}
	data, err = os.ReadFile("testdata/contracts/tops.json")
	if err != nil {
		t.Fatal(err)
	}
	var samples map[string]json.RawMessage
	if err := json.Unmarshal(data, &samples); err != nil || len(samples) != 6 {
		t.Fatalf("expected six tops examples: %v", err)
	}
	return func(name, token string, enabled ...string) {
		t.Helper()
		if name != "disabled" {
			cfg := topPageConfig{Order: enabled}
			for _, id := range topCatalogIDs() {
				if !slices.Contains(enabled, id) {
					cfg.Disabled = append(cfg.Disabled, id)
				}
			}
			raw, err := json.Marshal(cfg)
			if err != nil {
				t.Fatal(err)
			}
			setTopPage(t, app, true, string(raw))
			defer setTopPage(t, app, true, "{}")
		}
		now := time.Now()
		code, got, _ := getTops(t, url, token)
		want := maps.Clone(got)
		clear(want)
		sample := strings.NewReplacer(`"sample-root"`, `"`+fixRootID+`"`, `"sample-mod"`, `"`+fixModeratorID+`"`,
			`"sample-player"`, `"`+fixPlayerID+`"`).Replace(string(samples[name]))
		if err := json.Unmarshal([]byte(sample), &want); err != nil {
			t.Fatalf("%s example: %v", name, err)
		}
		if name == "disabled" {
			if code != http.StatusNotFound || got["status"] != float64(404) || want["status"] != got["status"] || len(want) != 1 {
				t.Fatalf("disabled: HTTP %d, status %v", code, got["status"])
			}
			if _, exists := got["blocks"]; exists {
				t.Fatal("disabled page returned blocks")
			}
			return
		}
		if code != http.StatusOK || got["forum_timezone"] != "UTC" {
			t.Fatalf("%s: HTTP %d, zone %v", name, code, got["forum_timezone"])
		}
		if name == "guest" {
			for _, kind := range []string{"week", "month"} {
				id := kind + "-all"
				block, example := topBlockByID(got, id), topBlockByID(want, id)
				_, _, current := topPeriodBounds(now, time.UTC, kind)
				_, _, fixed := topPeriodBounds(time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC), time.UTC, kind)
				actual, _ := json.Marshal(block["period"])
				expected, _ := json.Marshal(current)
				fixturePeriod, _ := json.Marshal(example["period"])
				samplePeriod, _ := json.Marshal(fixed)
				if !bytes.Equal(actual, expected) || !bytes.Equal(fixturePeriod, samplePeriod) {
					t.Fatalf("%s period mismatch: %s / %s", id, actual, fixturePeriod)
				}
				delete(block, "period")
				delete(example, "period")
			}
		}
		if !reflect.DeepEqual(got["blocks"], want["blocks"]) || want["forum_timezone"] != got["forum_timezone"] {
			t.Fatalf("%s: /tops contract mismatch: %v", name, got["blocks"])
		}
	}
}

func TestTopsPageMatrix(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	root, player := tokens["root"], tokens["player"]

	check := topsContract(t, app, server.URL)
	check("disabled", "")
	check("disabled", player)
	// Disabled page: 404 for guest and member alike.
	if code, _, _ := getTops(t, server.URL, ""); code != http.StatusNotFound {
		t.Fatalf("disabled tops guest = %d, want 404", code)
	}
	setTopPage(t, app, true, "")
	setForumToggle(t, app, "enable_game_topics", true)
	setForumToggle(t, app, "enable_reputation", true)
	setSystems(t, app, true, true)
	setAchievements(t, app, true)
	check("guest", "", "week-all", "month-all", "staff")
	check("zero", player, "reputation")
	check("absent", "", "money-balance")

	now := time.Now()
	// Seed inside the current forum month: in the first hours of a
	// month (forum timezone ahead of the test runner) "now minus
	// hours" falls into the previous month and the month-game
	// expectation breaks on the calendar, not on the code.
	forumLoc := loadForumSettings(app).forumLocation()
	nowLoc := now.In(forumLoc)
	monthStart := time.Date(nowLoc.Year(), nowLoc.Month(), 1, 0, 0, 0, 0, forumLoc)
	openerAt, replyAt, excludedAt, moderatorAt, pendingAt :=
		now.Add(-3*time.Hour), now.Add(-2*time.Hour), now.Add(-time.Hour), now.Add(-30*time.Minute), now
	if openerAt.Before(monthStart) {
		openerAt = monthStart
		replyAt = monthStart.Add(5 * time.Minute)
		excludedAt = monthStart.Add(10 * time.Minute)
		moderatorAt = monthStart.Add(15 * time.Minute)
		pendingAt = monthStart.Add(20 * time.Minute)
	}
	// A game topic whose title must never leak; the opening post does
	// not count as a game post, the excluded reply does not either,
	// the pending reply does not count until approved.
	topicID := seedTopTopic(t, app, fixPlayerID, "SECRET HIDDEN TITLE", true)
	seedTopPost(t, app, topicID, fixPlayerID, "approved", openerAt, time.Time{}, false)  // opener
	seedTopPost(t, app, topicID, fixPlayerID, "approved", replyAt, time.Time{}, false)   // game +1
	seedTopPost(t, app, topicID, fixPlayerID, "approved", excludedAt, time.Time{}, true) // excluded
	seedTopPost(t, app, topicID, fixModeratorID, "approved", moderatorAt, time.Time{}, false)
	seedTopPost(t, app, topicID, fixPlayerID, "pending", pendingAt, time.Time{}, false)
	// Written 40 days ago, approved now: counts in the current
	// week/month by approval date.
	seedTopPost(t, app, topicID, fixPlayerID, "approved", now.AddDate(0, 0, -40), now, false)

	// Money, reputation, awards, achievements, streaks.
	playerRec, err := app.FindRecordById(usersCollectionName, fixPlayerID)
	if err != nil {
		t.Fatal(err)
	}
	playerRec.Set("reputation", 42)
	playerRec.Set("economy_balance", 500)
	playerRec.Set("economy_earned_total", 900)
	if err := app.Save(playerRec); err != nil {
		t.Fatal(err)
	}
	ledgerCol, err := app.FindCollectionByNameOrId(economyLedgerCollection)
	if err != nil {
		t.Fatal(err)
	}
	for _, leg := range []struct {
		amount int
		source string
	}{
		{-300, economySourceShop},     // purchase
		{50, economySourceShop},       // refund nets against spent
		{-100, economySourceTransfer}, // transfer is not spent
	} {
		row := core.NewRecord(ledgerCol)
		row.Set("type", "shop_purchase")
		row.Set("currency_id", "main")
		row.Set("sender_id", fixPlayerID)
		row.Set("recipient_id", fixPlayerID)
		row.Set("wallet_id", fixPlayerID)
		row.Set("owner_id", fixPlayerID)
		row.Set("amount", leg.amount)
		row.Set("source", leg.source)
		row.Set("status", economyLedgerStatusCompleted)
		if err := app.Save(row); err != nil {
			t.Fatalf("save ledger leg: %v", err)
		}
	}
	awardDef := seedAwardDef(t, app, "Top Award", false, false)
	awardsCol, err := app.FindCollectionByNameOrId(economyAwardsCollection)
	if err != nil {
		t.Fatal(err)
	}
	award := core.NewRecord(awardsCol)
	award.Set("user_id", fixPlayerID)
	award.Set("award_def_id", awardDef)
	award.Set("level", 1)
	if err := app.Save(award); err != nil {
		t.Fatal(err)
	}
	achDef := seedAchievementDef(t, app, "Top Badge", "posts", 1, nil)
	unlocksCol, err := app.FindCollectionByNameOrId(achievementUnlocksCollection)
	if err != nil {
		t.Fatal(err)
	}
	unlock := core.NewRecord(unlocksCol)
	unlock.Set("user_id", fixPlayerID)
	unlock.Set("def_id", achDef)
	unlock.Set("level", 0)
	unlock.Set("source", "auto")
	if err := app.Save(unlock); err != nil {
		t.Fatal(err)
	}
	metricsCol, err := app.FindCollectionByNameOrId(economyUserMetricsCollection)
	if err != nil {
		t.Fatal(err)
	}
	loc := loadForumSettings(app).forumLocation()
	yesterday := time.Now().In(loc).AddDate(0, 0, -1).Format("2006-01-02")
	twoDaysAgo := time.Now().In(loc).AddDate(0, 0, -2).Format("2006-01-02")
	for _, m := range []struct {
		user, day string
		streak    int
	}{
		{fixPlayerID, yesterday, 7},     // alive
		{fixModeratorID, twoDaysAgo, 9}, // dead despite the bigger number
	} {
		row := core.NewRecord(metricsCol)
		row.Set("user_id", m.user)
		row.Set("current_streak", m.streak)
		row.Set("last_active_day", m.day)
		if err := app.Save(row); err != nil {
			t.Fatal(err)
		}
	}

	// Guest: sees the page, no secret title, no own-place, and no
	// money blocks while balance visibility is members-only (seed).
	code, payload, raw := getTops(t, server.URL, "")
	if code != http.StatusOK {
		t.Fatalf("guest tops = %d, body %s", code, raw)
	}
	if strings.Contains(raw, "SECRET HIDDEN TITLE") {
		t.Fatal("hidden topic title leaked into the tops payload")
	}
	if topBlockByID(payload, "money-balance") != nil {
		t.Fatal("guest must not see money tops under members balance visibility")
	}
	monthGame := topBlockByID(payload, "month-game")
	if monthGame == nil {
		t.Fatal("month-game block missing for guest")
	}
	if v, ok := topEntryValue(monthGame, fixPlayerID); !ok || v != 2 {
		t.Fatalf("player month-game = %v (%v), want 2 (reply + approved-late; opener/excluded/pending excluded)", v, ok)
	}
	if _, hasMine := monthGame["mine"]; hasMine {
		t.Fatal("guest block must not carry mine")
	}
	streak := topBlockByID(payload, "visit-streak")
	if v, ok := topEntryValue(streak, fixPlayerID); !ok || v != 7 {
		t.Fatalf("player streak = %v (%v), want 7", v, ok)
	}
	if _, ok := topEntryValue(streak, fixModeratorID); ok {
		t.Fatal("moderator streak must be dead after a missed day")
	}
	staff := topBlockByID(payload, "staff")
	if staff == nil || !strings.Contains(raw, "RootOne") || !strings.Contains(raw, "ModOne") {
		t.Fatalf("staff showcase missing root/moderator: %s", raw)
	}

	check("member", player, "reputation")
	// Member: money blocks appear, own place is reported.
	code, payload, raw = getTops(t, server.URL, player)
	if code != http.StatusOK {
		t.Fatalf("member tops = %d, body %s", code, raw)
	}
	if len(topBlocks(payload)) != len(topCatalog) {
		t.Fatalf("member block count = %d, want %d", len(topBlocks(payload)), len(topCatalog))
	}
	for i, block := range topBlocks(payload) {
		if block["id"] != topCatalog[i].ID {
			t.Fatalf("member block[%d] = %v, want %s", i, block["id"], topCatalog[i].ID)
		}
	}
	if v, ok := topEntryValue(topBlockByID(payload, "money-balance"), fixPlayerID); !ok || v != 500 {
		t.Fatalf("player balance top = %v (%v), want 500", v, ok)
	}
	if v, ok := topEntryValue(topBlockByID(payload, "money-spent"), fixPlayerID); !ok || v != 250 {
		t.Fatalf("player spent top = %v (%v), want 250 (300 purchase - 50 refund, transfer excluded)", v, ok)
	}
	if v, ok := topEntryValue(topBlockByID(payload, "reputation"), fixPlayerID); !ok || v != 42 {
		t.Fatalf("player reputation top = %v (%v), want 42", v, ok)
	}
	if v, ok := topEntryValue(topBlockByID(payload, "rewards"), fixPlayerID); !ok || v != 1 {
		t.Fatalf("player rewards top = %v (%v), want 1", v, ok)
	}
	if v, ok := topEntryValue(topBlockByID(payload, "achievements"), fixPlayerID); !ok || v != 1 {
		t.Fatalf("player achievements top = %v (%v), want 1", v, ok)
	}
	mine, _ := topBlockByID(payload, "month-game")["mine"].(map[string]any)
	if mine == nil || mine["rank"].(float64) != 1 || mine["value"].(float64) != 2 {
		t.Fatalf("player mine = %v, want rank 1 value 2", mine)
	}

	wallet, err := app.FindRecordById(economySettingsCollection, economySettingsRowID)
	if err != nil {
		t.Fatal(err)
	}
	wallet.Set("balance_visibility", "owner_staff")
	wallet.Set("show_in_posts", true)
	if err := app.Save(wallet); err != nil {
		t.Fatal(err)
	}
	check("private", player, "money-balance")
	_, private, _ := getTops(t, server.URL, player)
	block := topBlockByID(private, "money-balance")
	personal, _ := block["mine"].(map[string]any)
	if personal["value"] != float64(500) || personal["rank"] == nil || personal["to_next"] != nil || block["entries"] == nil || len(block["entries"].([]any)) != 0 {
		t.Errorf("private ranking must contain only my place: %v", block)
	}
	_, guest, _ := getTops(t, server.URL, "")
	if topBlockByID(guest, "money-balance") != nil {
		t.Error("guest sees private ranking")
	}
	for _, tc := range []struct {
		role  auth.Role
		key   auth.Permission
		staff bool
	}{
		{auth.RoleModerator, auth.PermViewAuditLog, false},
		{auth.RoleAdmin, auth.PermManageForum, false},
		{"delegate", auth.PermEconomyGrant, true},
		{"delegate", auth.PermManageEconomy, true},
	} {
		acc := AccessContext{Role: tc.role, Permissions: []auth.Permission{tc.key}}
		displays := map[string]authorDisplay{fixPlayerID: {}, fixModeratorID: {}}
		attachAuthorEconomy(app, displays, readerFromAccess(acc, true, fixPlayerID))
		if !displays[fixPlayerID].EconomyVisible || displays[fixModeratorID].EconomyVisible != tc.staff || economyReaderOf(acc, fixPlayerID, fixModeratorID).IsStaff != tc.staff {
			t.Errorf("wallet visibility for %s/%s", tc.role, tc.key)
		}
	}
	wallet.Set("balance_visibility", "members")
	if err := app.Save(wallet); err != nil {
		t.Fatal(err)
	}

	// System gate: game topics off hides the game tops even though
	// the configurator has them enabled.
	setForumToggle(t, app, "enable_game_topics", false)
	_, payload, _ = getTops(t, server.URL, player)
	if topBlockByID(payload, "month-game") != nil || topBlockByID(payload, "week-all") == nil {
		t.Fatal("game tops must hide with game topics off, all-post tops stay")
	}
	setForumToggle(t, app, "enable_game_topics", true)

	// Configurator: order + disabled are honoured; unknown ids and
	// duplicates are refused on write.
	code, _ = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/admin/settings", root, "tops-cfg-1",
		`{"topPageConfig":{"order":["staff","month-all"],"disabled":["reputation"]}}`)
	if code != http.StatusOK {
		t.Fatalf("configurator write = %d", code)
	}
	_, payload, _ = getTops(t, server.URL, player)
	blocks := topBlocks(payload)
	if len(blocks) == 0 || blocks[0]["id"] != "staff" || blocks[1]["id"] != "month-all" {
		t.Fatalf("configurator order not honoured: %v", blocks)
	}
	if topBlockByID(payload, "reputation") != nil {
		t.Fatal("disabled top must not render")
	}
	code, _ = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/admin/settings", root, "tops-cfg-2",
		`{"topPageConfig":{"order":["nope"],"disabled":[]}}`)
	if code != http.StatusBadRequest {
		t.Fatalf("unknown top id write = %d, want 400", code)
	}
	code, _ = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/admin/settings", root, "tops-cfg-3",
		`{"topPageConfig":{"order":["staff","staff"],"disabled":[]}}`)
	if code != http.StatusBadRequest {
		t.Fatalf("duplicate top id write = %d, want 400", code)
	}
	// Timezone write validates IANA names.
	code, _ = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/admin/settings", root, "tops-tz-1",
		`{"forumTimezone":"Not/AZone"}`)
	if code != http.StatusBadRequest {
		t.Fatalf("bad timezone write = %d, want 400", code)
	}
	code, _ = doJSON(t, server.URL, http.MethodPatch, "/api/aerun/admin/settings", root, "tops-tz-2",
		`{"forumTimezone":"America/Toronto"}`)
	if code != http.StatusOK {
		t.Fatalf("timezone write = %d", code)
	}
	if got := loadForumSettings(app).ForumTimezone; got != "America/Toronto" {
		t.Fatalf("stored forum timezone = %q", got)
	}
	if got := loadEconomySettings(app).ForumTimezone; got != "America/Toronto" {
		t.Fatalf("economy must read the general timezone, got %q", got)
	}
}

func TestRecordVisitDayCoreStreak(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	seedIdentityFixtures(t, app)
	// Every gamification system off: the visit streak still advances.
	setSystems(t, app, false, false)
	setAchievements(t, app, false)

	recordVisitDay(app, fixPlayerID)
	row, err := app.FindFirstRecordByData(economyUserMetricsCollection, "user_id", fixPlayerID)
	if err != nil || row == nil {
		t.Fatalf("metrics row missing after visit: %v", err)
	}
	if row.GetInt("current_streak") != 1 {
		t.Fatalf("streak after first visit = %d, want 1", row.GetInt("current_streak"))
	}
	// Same forum day again: no double count.
	recordVisitDay(app, fixPlayerID)
	row, _ = app.FindFirstRecordByData(economyUserMetricsCollection, "user_id", fixPlayerID)
	if row.GetInt("current_streak") != 1 {
		t.Fatalf("streak after same-day visit = %d, want 1", row.GetInt("current_streak"))
	}
}
