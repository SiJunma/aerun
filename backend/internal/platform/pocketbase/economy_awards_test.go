package pocketbase

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

// Phase 6 invariants (CONCEPT_ECONOMY.md §9): one-time awards grant
// once, repeatables bump the level counter, secret awards stay hidden
// from strangers until earned, manual grants need a reason and notify,
// revocation marks the row (never deletes), the post-menu award lands
// on the author, and a shop good of kind=award delivers.

func seedAwardDef(t testing.TB, app core.App, title string, repeatable, secret bool) string {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(economyAwardDefsCollection)
	if err != nil {
		t.Fatalf("award defs collection: %v", err)
	}
	row := core.NewRecord(col)
	row.Set("title", map[string]any{"en": title, "ru": title})
	row.Set("repeatable", repeatable)
	row.Set("secret", secret)
	row.Set("grant_mode", "both")
	row.Set("enabled", true)
	if err := app.Save(row); err != nil {
		t.Fatalf("save award def: %v", err)
	}
	return row.Id
}

func activeAwards(t *testing.T, app core.App, userID, defID string) []*core.Record {
	t.Helper()
	rows, err := app.FindAllRecords(economyAwardsCollection)
	if err != nil {
		t.Fatalf("list awards: %v", err)
	}
	out := rows[:0]
	for _, r := range rows {
		if r.GetString("user_id") == userID && r.GetString("award_def_id") == defID && !r.GetBool("revoked") {
			out = append(out, r)
		}
	}
	return out
}

func TestEconomyAwardsPhase6(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)

	root, player, spectator := tokens["root"], tokens["player"], tokens["spectator"]
	oneTime := seedAwardDef(t, app, "First Steps", false, false)
	repeater := seedAwardDef(t, app, "Night Owl", true, false)
	secret := seedAwardDef(t, app, "Hidden Gem", false, true)

	grant := func(defID, key, reason string) int {
		res := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/awards/grant",
			`{"user_id":"`+fixPlayerID+`","award_def_id":"`+defID+`","reason":"`+reason+`"}`, withIdem(root, key))
		code := res.StatusCode
		res.Body.Close()
		return code
	}

	if grant(oneTime, "eco6-g1", "welcome aboard") != http.StatusOK {
		t.Fatal("grant one-time must succeed")
	}
	// A one-time award cannot be presented again by hand (owner,
	// 2026-12-31): the manual door conflicts instead of silently
	// succeeding with a repeat notification.
	if grant(oneTime, "eco6-g2", "again") != http.StatusConflict {
		t.Fatal("manual re-grant of a one-time award must conflict")
	}
	if got := activeAwards(t, app, fixPlayerID, oneTime); len(got) != 1 {
		t.Fatalf("one-time award rows = %d, want 1", len(got))
	}
	notices, err := app.FindAllRecords(notificationsCollectionName,
		dbx.HashExp{"recipient_id": fixPlayerID, "type": "economy_award"})
	if err != nil || len(notices) != 1 {
		t.Fatalf("award notifications after refused re-grant = %d (%v), want 1", len(notices), err)
	}
	// Automatic sources stay an idempotent no-op: a re-fired rule
	// must not fail over an award the member already holds.
	if err := app.RunInTransaction(func(txApp core.App) error {
		return grantAward(txApp, fixPlayerID, oneTime, economyAwardSourceRule, "rule-again", "")
	}); err != nil {
		t.Fatalf("automatic re-grant must stay a no-op: %v", err)
	}
	if got := activeAwards(t, app, fixPlayerID, oneTime); len(got) != 1 {
		t.Fatalf("one-time award rows after automatic re-grant = %d, want 1", len(got))
	}

	grant(repeater, "eco6-r1", "night one")
	grant(repeater, "eco6-r2", "night two")
	grant(repeater, "eco6-r3", "night three")
	got := activeAwards(t, app, fixPlayerID, repeater)
	if len(got) != 1 || got[0].GetInt("level") != 3 {
		t.Fatalf("repeatable = %v, want one row at level 3", got)
	}

	// Reason is optional (owner, 2026-12-29).
	resNoReason := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/awards/grant",
		`{"user_id":"`+fixPlayerID+`","award_def_id":"`+repeater+`"}`, withIdem(root, "eco6-noreason"))
	if resNoReason.StatusCode != http.StatusOK {
		t.Fatalf("grant without reason must succeed; body %s", readBody(t, resNoReason))
	}
	resNoReason.Body.Close()

	// Secret award: invisible to a stranger until earned; visible to
	// the owner after; never in the public catalog for non-staff.
	resPub := requestJSON(t, server, http.MethodGet, "/api/aerun/economy/awards", "", authHeaders(spectator))
	body := readBody(t, resPub)
	if strings.Contains(body, "Hidden Gem") {
		t.Fatal("secret award leaked into the public catalog")
	}
	grant(secret, "eco6-s1", "found it")
	resStranger := requestJSON(t, server, http.MethodGet, "/api/aerun/users/"+fixPlayerID+"/economy/awards", "", authHeaders(spectator))
	var stranger struct {
		Items []map[string]any `json:"items"`
	}
	decodeJSON(t, resStranger, &stranger)
	for _, it := range stranger.Items {
		def, _ := it["def"].(map[string]any)
		title, _ := def["title"].(map[string]any)
		if title != nil && title["en"] == "Hidden Gem" {
			t.Fatal("earned secret award leaked to a stranger")
		}
	}
	resOwn := requestJSON(t, server, http.MethodGet, "/api/aerun/users/"+fixPlayerID+"/economy/awards", "", authHeaders(player))
	var own struct {
		Items []map[string]any `json:"items"`
	}
	decodeJSON(t, resOwn, &own)
	if len(own.Items) != 3 {
		t.Fatalf("owner awards = %d, want 3", len(own.Items))
	}
}

// Post-menu award + revoke + shop delivery.
func TestEconomyAwardsPostMenuAndShop(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)

	root, player := tokens["root"], tokens["player"]
	defID := seedAwardDef(t, app, "Peer Thanks", false, false)
	catID := seedCategoryForEconomy(t, app)

	resTopic := requestJSON(t, server, http.MethodPost, "/api/aerun/topics",
		`{"category_id":"`+catID+`","title":"Award topic","content":"a post worth an award"}`, withIdem(player, "eco6-topic"))
	if resTopic.StatusCode != http.StatusCreated {
		t.Fatalf("create topic = %d, body %s", resTopic.StatusCode, readBody(t, resTopic))
	}
	var topicOut struct {
		PostID string `json:"post_id"`
		Topic  struct {
			ID string `json:"id"`
		} `json:"topic"`
	}
	decodeJSON(t, resTopic, &topicOut)
	if topicOut.PostID == "" {
		// Fall back to the topic's opening post lookup by topic id.
		if topicOut.Topic.ID != "" {
			var rows []*core.Record
			_ = app.RecordQuery(postsCollectionName).
				AndWhere(dbx.HashExp{"topic_id": topicOut.Topic.ID}).
				OrderBy("created ASC", "id ASC").Limit(1).All(&rows)
			if len(rows) > 0 {
				topicOut.PostID = rows[0].Id
			}
		}
	}
	if topicOut.PostID == "" {
		t.Fatalf("create topic returned no post id")
	}

	resAward := requestJSON(t, server, http.MethodPost, "/api/aerun/posts/"+topicOut.PostID+"/economy/grant-award",
		`{"award_def_id":"`+defID+`","reason":"great post"}`, withIdem(root, "eco6-post-award"))
	if resAward.StatusCode != http.StatusOK {
		t.Fatalf("post menu award = %d, body %s", resAward.StatusCode, readBody(t, resAward))
	}
	resAward.Body.Close()
	if got := activeAwards(t, app, fixPlayerID, defID); len(got) != 1 {
		t.Fatalf("author awards after post-menu grant = %d, want 1", len(got))
	}

	// The post is the grant's «за что» (owner, 2026-12-30): the
	// profile payload names it, the notification carries the topic,
	// and the journal records award + recipient + post by name.
	resProfile := requestJSON(t, server, http.MethodGet, "/api/aerun/users/"+fixPlayerID+"/economy/awards", "", authHeaders(player))
	var profile struct {
		Items []map[string]any `json:"items"`
	}
	decodeJSON(t, resProfile, &profile)
	foundSource := false
	for _, it := range profile.Items {
		if it["award_def_id"] != defID {
			continue
		}
		sp, _ := it["source_post"].(map[string]any)
		if sp == nil || sp["topic_title"] != "Award topic" || sp["post_id"] != topicOut.PostID {
			t.Fatalf("profile source_post = %v, want the awarded post in Award topic", it["source_post"])
		}
		if n, _ := sp["post_number"].(float64); n != 1 {
			t.Fatalf("profile source_post post_number = %v, want 1", sp["post_number"])
		}
		foundSource = true
	}
	if !foundSource {
		t.Fatal("profile awards missing the post-granted award")
	}
	notices, err := app.FindAllRecords(notificationsCollectionName,
		dbx.HashExp{"recipient_id": fixPlayerID, "type": "economy_award"})
	if err != nil || len(notices) != 1 {
		t.Fatalf("award notifications = %d (%v), want 1", len(notices), err)
	}
	var noticePayload map[string]any
	if err := json.Unmarshal([]byte(notices[0].GetString("payload")), &noticePayload); err != nil {
		raw, _ := json.Marshal(notices[0].Get("payload"))
		_ = json.Unmarshal(raw, &noticePayload)
	}
	if noticePayload["topic_title"] != "Award topic" || noticePayload["post_id"] != topicOut.PostID || noticePayload["topic_id"] == "" {
		t.Fatalf("notification payload = %v, want topic_title/post_id/topic_id of the awarded post", noticePayload)
	}
	auditRows, err := app.FindAllRecords(auditLogsCollectionName,
		dbx.HashExp{"action_type": "economy_award_granted"})
	if err != nil || len(auditRows) != 1 {
		t.Fatalf("award grant audit rows = %d (%v), want 1", len(auditRows), err)
	}
	details, _ := parseRecordDetails(auditRows[0]).(map[string]any)
	if details["award_title"] != "Peer Thanks" || details["topic_title"] != "Award topic" ||
		details["post_id"] != topicOut.PostID || details["nickname"] == "" || details["nickname"] == nil {
		t.Fatalf("audit details = %v, want award/recipient/post named", details)
	}

	// Leveled award from the post menu grants the chosen rung, not
	// always level 1 (owner, 2026-12-30).
	leveledID := seedAwardDef(t, app, "Long Poster", false, false)
	leveledDef, err := app.FindRecordById(economyAwardDefsCollection, leveledID)
	if err != nil || leveledDef == nil {
		t.Fatalf("leveled def: %v", err)
	}
	leveledDef.Set("leveled", true)
	leveledDef.Set("levels", []map[string]any{
		{"level": 2, "title": map[string]any{"en": "Longer", "ru": "Длиннее"}},
		{"level": 3, "title": map[string]any{"en": "Longest", "ru": "Длиннее всех"}},
	})
	if err := app.Save(leveledDef); err != nil {
		t.Fatalf("save leveled def: %v", err)
	}
	resLeveled := requestJSON(t, server, http.MethodPost, "/api/aerun/posts/"+topicOut.PostID+"/economy/grant-award",
		`{"award_def_id":"`+leveledID+`","reason":"30k chars","level":3}`, withIdem(root, "eco6-post-award-level"))
	if resLeveled.StatusCode != http.StatusOK {
		t.Fatalf("post menu leveled award = %d, body %s", resLeveled.StatusCode, readBody(t, resLeveled))
	}
	resLeveled.Body.Close()
	if got := activeAwards(t, app, fixPlayerID, leveledID); len(got) != 1 || got[0].GetInt("level") != 3 {
		t.Fatalf("author leveled award = %+v, want one row at level 3", got)
	}

	// Revoke: row marked, still in the journal, grid drops it.
	resRevoke := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/awards/revoke",
		`{"user_id":"`+fixPlayerID+`","award_def_id":"`+defID+`","reason":"granted by mistake"}`, withIdem(root, "eco6-revoke"))
	if resRevoke.StatusCode != http.StatusOK {
		t.Fatalf("revoke = %d, body %s", resRevoke.StatusCode, readBody(t, resRevoke))
	}
	resRevoke.Body.Close()
	if got := activeAwards(t, app, fixPlayerID, defID); len(got) != 0 {
		t.Fatalf("active awards after revoke = %d, want 0", len(got))
	}
	if all, _ := app.FindAllRecords(economyAwardsCollection); len(all) < 1 {
		t.Fatal("revoked award row must survive as journal history")
	}

	// Shop: buying an award good delivers the award.
	goodCol, err := app.FindCollectionByNameOrId(economyGoodsCollection)
	if err != nil {
		t.Fatalf("goods collection: %v", err)
	}
	good := core.NewRecord(goodCol)
	good.Set("title", map[string]any{"en": "Award good", "ru": "Награда"})
	good.Set("price", 30)
	good.Set("unlimited_stock", true)
	good.Set("kind", economyGoodAward)
	good.Set("award_def_id", defID)
	good.Set("enabled", true)
	if err := app.Save(good); err != nil {
		t.Fatalf("save award good: %v", err)
	}
	resSeed := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/grant",
		`{"user_id":"`+fixPlayerID+`","amount":100,"reason":"seed"}`, withIdem(root, "eco6-seed"))
	if resSeed.StatusCode != http.StatusOK {
		t.Fatalf("seed = %d, body %s", resSeed.StatusCode, readBody(t, resSeed))
	}
	resSeed.Body.Close()
	resBuy := requestJSON(t, server, http.MethodPost, "/api/aerun/shop/buy",
		`{"good_id":"`+good.Id+`"}`, withIdem(player, "eco6-buy-award"))
	if resBuy.StatusCode != http.StatusCreated {
		t.Fatalf("buy award good = %d, body %s", resBuy.StatusCode, readBody(t, resBuy))
	}
	resBuy.Body.Close()
	if got := activeAwards(t, app, fixPlayerID, defID); len(got) != 1 {
		t.Fatalf("awards after shop buy = %d, want 1", len(got))
	}

	// Deleted source post: the profile payload degrades to a null
	// source_post (client shows plain «за пост»), never an error or
	// a stale title.
	postRow, err := app.FindRecordById(postsCollectionName, topicOut.PostID)
	if err != nil || postRow == nil {
		t.Fatalf("awarded post row: %v", err)
	}
	if err := app.Delete(postRow); err != nil {
		t.Fatalf("delete awarded post: %v", err)
	}
	resGone := requestJSON(t, server, http.MethodGet, "/api/aerun/users/"+fixPlayerID+"/economy/awards", "", authHeaders(player))
	var gone struct {
		Items []map[string]any `json:"items"`
	}
	decodeJSON(t, resGone, &gone)
	for _, it := range gone.Items {
		if it["award_def_id"] == leveledID && it["source_post"] != nil {
			t.Fatalf("source_post after post delete = %v, want null", it["source_post"])
		}
	}
}

// Per-level presentation (owner, 2026-12-29): levels round-trip through
// the admin CRUD, duplicate level numbers are refused, and a regular
// (non-leveled) award stores no levels even when the form sends some.
func TestAwardLevelsRoundTrip(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)
	root := tokens["root"]

	create := func(key, body string) (int, string) {
		res := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/awards", body, withIdem(root, key))
		defer res.Body.Close()
		return res.StatusCode, readBody(t, res)
	}

	code, body := create("award-levels-1", `{"title":{"en":"Debugger","ru":"Дебагер"},"short_text":{"en":"Finds bugs first","ru":"Находит баги первым"},"leveled":true,"enabled":true,"levels":[`+
		`{"level":2,"title":{"en":"Senior Debugger","ru":"Старший дебагер"},"description":{"en":"<b>Level two</b>","ru":"<b>Второй</b>"},"short_text":{"en":"Bugs fear him","ru":"Баги его боятся"},"icon":"🐛","image_url":"/files/l2.png"},`+
		`{"level":1,"title":{"en":"Debugger","ru":"Дебагер"},"description":{"en":"","ru":""},"icon":"","image_url":""}]}`)
	if code != http.StatusCreated && code != http.StatusOK {
		t.Fatalf("create leveled award = %d, body %s", code, body)
	}
	if !strings.Contains(body, "Senior Debugger") || !strings.Contains(body, "/files/l2.png") {
		t.Fatalf("create response must carry levels, body %s", body)
	}
	// Sorted by level in the payload: level 1 entry precedes level 2.
	if strings.Index(body, `"level":1`) > strings.Index(body, `"level":2`) {
		t.Fatalf("levels must be sorted, body %s", body)
	}

	// The create response renders the in-memory row; the edit form reads
	// the admin LIST from the database, so levels must survive that
	// re-read too (owner, 2026-12-29: level vanished on edit).
	list := func() string {
		res := requestJSON(t, server, http.MethodGet, "/api/aerun/admin/economy/awards", "", authHeaders(root))
		defer res.Body.Close()
		return readBody(t, res)
	}
	if listed := list(); !strings.Contains(listed, "Senior Debugger") || !strings.Contains(listed, "/files/l2.png") {
		t.Fatalf("admin list must carry stored levels, body %s", listed)
	}
	// Short text (owner, 2026-12-29): root and per-level, stored and
	// re-read for the compact card.
	if listed := list(); !strings.Contains(listed, "Находит баги первым") || !strings.Contains(listed, "Баги его боятся") {
		t.Fatalf("admin list must carry short text root and level, body %s", listed)
	}

	// Update path (the edit save) must keep levels as well.
	var created struct {
		AwardDef struct {
			ID string `json:"id"`
		} `json:"award_def"`
	}
	if err := json.Unmarshal([]byte(body), &created); err != nil || created.AwardDef.ID == "" {
		t.Fatalf("create response id: err=%v body=%s", err, body)
	}
	res := requestJSON(t, server, http.MethodPatch, "/api/aerun/admin/economy/awards/"+created.AwardDef.ID,
		`{"title":{"en":"Debugger","ru":"Дебагер"},"leveled":true,"enabled":false,"levels":[`+
			`{"level":1,"title":{"en":"Debugger","ru":"Дебагер"}},`+
			`{"level":2,"title":{"en":"Senior Debugger","ru":"Старший дебагер"},"image_url":"/files/l2.png"},`+
			`{"level":3,"title":{"en":"Chief Debugger","ru":"Главный дебагер"}}]}`,
		withIdem(root, "award-levels-update"))
	updateBody := readBody(t, res)
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("update leveled award = %d, body %s", res.StatusCode, updateBody)
	}
	if listed := list(); !strings.Contains(listed, "Chief Debugger") {
		t.Fatalf("admin list after update must carry levels, body %s", listed)
	}

	code, body = create("award-levels-dup", `{"title":{"en":"Dup","ru":"Дубль"},"leveled":true,"enabled":true,"levels":[`+
		`{"level":1,"title":{"en":"A","ru":"А"}},{"level":1,"title":{"en":"B","ru":"Б"}}]}`)
	if code == http.StatusCreated || code == http.StatusOK {
		t.Fatalf("duplicate level numbers must be refused, got %d body %s", code, body)
	}

	code, body = create("award-levels-regular", `{"title":{"en":"Plain","ru":"Обычная"},"leveled":false,"enabled":true,"levels":[`+
		`{"level":1,"title":{"en":"Ghost","ru":"Призрак"}}]}`)
	if code != http.StatusCreated && code != http.StatusOK {
		t.Fatalf("create regular award = %d, body %s", code, body)
	}
	if strings.Contains(body, "Ghost") {
		t.Fatalf("regular award must store no levels, body %s", body)
	}
}

// Manual grant to a chosen rung (owner, 2026-12-29): the member ends at
// exactly that level, undefined rungs are refused.
func TestAwardGrantAtLevel(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)
	root := tokens["root"]

	res := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/awards",
		`{"title":{"en":"Debugger","ru":"Дебагер"},"leveled":true,"enabled":true,"levels":[`+
			`{"level":1,"title":{"en":"Debugger","ru":"Дебагер"}},`+
			`{"level":2,"title":{"en":"Senior Debugger","ru":"Старший дебагер"}}]}`,
		withIdem(root, "award-grant-level-def"))
	body := readBody(t, res)
	res.Body.Close()
	var created struct {
		AwardDef struct {
			ID string `json:"id"`
		} `json:"award_def"`
	}
	if err := json.Unmarshal([]byte(body), &created); err != nil || created.AwardDef.ID == "" {
		t.Fatalf("create def: err=%v body=%s", err, body)
	}
	defID := created.AwardDef.ID

	grantAt := func(key string, level int) int {
		res := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/awards/grant",
			`{"user_id":"`+fixPlayerID+`","award_def_id":"`+defID+`","reason":"manual","level":`+
				map[int]string{1: "1", 2: "2", 3: "3"}[level]+`}`, withIdem(root, key))
		code := res.StatusCode
		res.Body.Close()
		return code
	}
	if grantAt("award-grant-l2", 2) != http.StatusOK {
		t.Fatal("grant at level 2 must succeed")
	}
	rows := activeAwards(t, app, fixPlayerID, defID)
	if len(rows) != 1 || rows[0].GetInt("level") != 2 {
		t.Fatalf("after grant at 2: rows=%d level=%v, want 1 row at level 2", len(rows), rows)
	}
	if grantAt("award-grant-l1", 1) != http.StatusOK {
		t.Fatal("grant at level 1 must succeed")
	}
	rows = activeAwards(t, app, fixPlayerID, defID)
	if len(rows) != 1 || rows[0].GetInt("level") != 1 {
		t.Fatalf("grant sets exactly the chosen level, want level 1")
	}
	if grantAt("award-grant-l3", 3) == http.StatusOK {
		t.Fatal("undefined rung 3 must be refused")
	}
}

// Mode is exclusive (owner, 2026-12-29): ordinary / repeatable /
// leveled. A form sending both flags stores leveled with
// repeatable=false, and a legacy both-true row reads as leveled.
func TestAwardModeNormalization(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)
	root := tokens["root"]

	res := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/awards",
		`{"title":{"en":"Both","ru":"Обе"},"repeatable":true,"leveled":true,"enabled":true,"levels":[{"level":1,"title":{"en":"One","ru":"Один"}}]}`,
		withIdem(root, "award-mode-both"))
	body := readBody(t, res)
	res.Body.Close()
	if res.StatusCode != http.StatusCreated && res.StatusCode != http.StatusOK {
		t.Fatalf("create both-flags award = %d, body %s", res.StatusCode, body)
	}
	if !strings.Contains(body, `"leveled":true`) || !strings.Contains(body, `"repeatable":false`) {
		t.Fatalf("both flags must store leveled + repeatable=false, body %s", body)
	}

	// Legacy row written directly with both flags true reads as leveled.
	defID := seedAwardDef(t, app, "Legacy", true, false)
	row, err := app.FindRecordById(economyAwardDefsCollection, defID)
	if err != nil {
		t.Fatal(err)
	}
	row.Set("leveled", true)
	if err := app.Save(row); err != nil {
		t.Fatal(err)
	}
	payload := awardDefPayload(row)
	if payload["leveled"] != true || payload["repeatable"] != false {
		t.Fatalf("legacy both-true must read leveled only, payload %v", payload)
	}
}

func TestAwardDefDeleteCascadesGrants(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)
	root := tokens["root"]
	defID := seedAwardDef(t, app, "Doomed", false, false)

	res := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/awards/grant",
		`{"user_id":"`+fixPlayerID+`","award_def_id":"`+defID+`","reason":"test"}`, withIdem(root, "del-g1"))
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("grant status %d", res.StatusCode)
	}
	res = requestJSON(t, server, http.MethodDelete, "/api/aerun/admin/economy/awards/"+defID,
		`{}`, withIdem(root, "del-1"))
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("delete status %d", res.StatusCode)
	}
	if row, _ := app.FindRecordById(economyAwardDefsCollection, defID); row != nil {
		t.Fatal("def must be gone")
	}
	if got := activeAwards(t, app, fixPlayerID, defID); len(got) != 0 {
		t.Fatalf("grants must cascade, left %d", len(got))
	}
}

// Public holders endpoint (profile award modal, owner 2026-12-29):
// distinct holders + percent of members for a normal award; a secret
// award reveals no holders/count/percent to non-staff, staff see all.
// Leveled awards split the same holders by current level (owner,
// 2026-12-30), defined-but-unheld rungs included at zero.
func TestAwardHoldersPublic(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)
	root, player, spectator := tokens["root"], tokens["player"], tokens["spectator"]

	open := seedAwardDef(t, app, "Open Badge", false, false)
	hidden := seedAwardDef(t, app, "Hidden Badge", false, true)
	leveled := seedAwardDef(t, app, "Leveled Badge", false, false)
	hiddenLeveled := seedAwardDef(t, app, "Hidden Leveled Badge", false, true)
	for _, defID := range []string{leveled, hiddenLeveled} {
		def, err := app.FindRecordById(economyAwardDefsCollection, defID)
		if err != nil || def == nil {
			t.Fatalf("leveled def %s: %v", defID, err)
		}
		def.Set("leveled", true)
		def.Set("levels", []map[string]any{
			{"level": 2, "title": map[string]any{"en": "Two", "ru": "Два"}},
			{"level": 3, "title": map[string]any{"en": "Three", "ru": "Три"}},
			{"level": 4, "title": map[string]any{"en": "Four", "ru": "Четыре"}},
		})
		if err := app.Save(def); err != nil {
			t.Fatalf("save leveled def %s: %v", defID, err)
		}
	}
	grant := func(userID, defID, key string) {
		res := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/awards/grant",
			`{"user_id":"`+userID+`","award_def_id":"`+defID+`"}`, withIdem(root, key))
		if res.StatusCode != http.StatusOK {
			t.Fatalf("grant %s to %s: %s", defID, userID, readBody(t, res))
		}
		res.Body.Close()
	}
	grantAtLevel := func(userID, defID, key string, level int) {
		body := `{"user_id":"` + userID + `","award_def_id":"` + defID + `","level":` + strconv.Itoa(level) + `}`
		res := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/awards/grant",
			body, withIdem(root, key))
		if res.StatusCode != http.StatusOK {
			t.Fatalf("grant %s to %s at level %d: %s", defID, userID, level, readBody(t, res))
		}
		res.Body.Close()
	}
	grant(fixPlayerID, open, "holders-o1")
	grant(fixSpectatorID, open, "holders-o2")
	grant(fixPlayerID, hidden, "holders-h1")
	grantAtLevel(fixPlayerID, leveled, "holders-l1", 1)
	grantAtLevel(fixSpectatorID, leveled, "holders-l3a", 3)
	grantAtLevel(fixModeratorID, leveled, "holders-l3b", 3)
	grantAtLevel(fixPlayerID, hiddenLeveled, "holders-hl2", 2)

	type levelStat struct {
		Level   int     `json:"level"`
		Count   int     `json:"count"`
		Percent float64 `json:"percent"`
	}
	type holdersResp struct {
		Items        []map[string]any `json:"items"`
		Secret       bool             `json:"secret"`
		HoldersCount *int             `json:"holders_count"`
		MembersTotal *int             `json:"members_total"`
		Percent      *float64         `json:"percent"`
		LevelStats   []levelStat      `json:"level_stats"`
	}
	get := func(defID, token string) holdersResp {
		res := requestJSON(t, server, http.MethodGet, "/api/aerun/economy/awards/"+defID+"/holders", "", authHeaders(token))
		if res.StatusCode != http.StatusOK {
			t.Fatalf("holders %s: %s", defID, readBody(t, res))
		}
		var out holdersResp
		decodeJSON(t, res, &out)
		return out
	}

	pub := get(open, spectator)
	if len(pub.Items) != 2 || pub.HoldersCount == nil || *pub.HoldersCount != 2 {
		t.Fatalf("public holders = %+v, want 2", pub)
	}
	if pub.MembersTotal == nil || *pub.MembersTotal < 2 || pub.Percent == nil || *pub.Percent <= 0 || *pub.Percent > 100 {
		t.Fatalf("public stats = %+v, want sane total/percent", pub)
	}

	sec := get(hidden, player)
	if !sec.Secret || len(sec.Items) != 0 || sec.HoldersCount != nil || sec.Percent != nil {
		t.Fatalf("secret holders leaked to recipient: %+v", sec)
	}
	secStaff := get(hidden, root)
	if len(secStaff.Items) != 1 || secStaff.HoldersCount == nil || *secStaff.HoldersCount != 1 {
		t.Fatalf("staff secret holders = %+v, want 1", secStaff)
	}
	if len(pub.LevelStats) != 0 {
		t.Fatalf("non-leveled level_stats = %+v, want empty", pub.LevelStats)
	}

	// Per-level split: root + every defined rung, zero rows kept,
	// counts sum to the holders total, percent is of all members.
	lvl := get(leveled, spectator)
	wantCounts := map[int]int{1: 1, 2: 0, 3: 2, 4: 0}
	if lvl.HoldersCount == nil || *lvl.HoldersCount != 3 || len(lvl.LevelStats) != len(wantCounts) {
		t.Fatalf("leveled holders = %+v, want 3 holders and %d level rows", lvl, len(wantCounts))
	}
	sum := 0
	for _, row := range lvl.LevelStats {
		want, ok := wantCounts[row.Level]
		if !ok || row.Count != want {
			t.Fatalf("level_stats row = %+v, want counts %v", row, wantCounts)
		}
		sum += row.Count
		if lvl.MembersTotal != nil && *lvl.MembersTotal > 0 {
			wantPercent := float64(row.Count) * 100 / float64(*lvl.MembersTotal)
			if row.Percent < wantPercent-0.001 || row.Percent > wantPercent+0.001 {
				t.Fatalf("level %d percent = %v, want %v", row.Level, row.Percent, wantPercent)
			}
		}
	}
	if sum != *lvl.HoldersCount {
		t.Fatalf("level_stats sum = %d, want holders_count %d", sum, *lvl.HoldersCount)
	}

	// Secret leveled: no level split leaks to the recipient either;
	// staff get the same breakdown as the public endpoint.
	secLvl := get(hiddenLeveled, player)
	if !secLvl.Secret || len(secLvl.Items) != 0 || secLvl.HoldersCount != nil || len(secLvl.LevelStats) != 0 {
		t.Fatalf("secret leveled holders leaked to recipient: %+v", secLvl)
	}
	secLvlStaff := get(hiddenLeveled, root)
	if len(secLvlStaff.LevelStats) != 4 || secLvlStaff.LevelStats[1].Level != 2 || secLvlStaff.LevelStats[1].Count != 1 {
		t.Fatalf("staff secret level_stats = %+v, want level 2 count 1", secLvlStaff.LevelStats)
	}

	// Admin holders carry the same split for the admin modal.
	resAdmin := requestJSON(t, server, http.MethodGet, "/api/aerun/admin/economy/awards/"+leveled+"/holders", "", authHeaders(root))
	if resAdmin.StatusCode != http.StatusOK {
		t.Fatalf("admin holders: %s", readBody(t, resAdmin))
	}
	var admin holdersResp
	decodeJSON(t, resAdmin, &admin)
	if admin.HoldersCount == nil || *admin.HoldersCount != 3 || len(admin.LevelStats) != 4 ||
		admin.LevelStats[0].Count != 1 || admin.LevelStats[2].Count != 2 {
		t.Fatalf("admin level_stats = %+v, want 1/0/2/0", admin)
	}
}

// Profile awards grouping (owner, 2026-12-30): rows of one award stay
// adjacent ordered by level, even when other awards were granted in
// between — the group keeps its earliest grant's position.
func TestUserAwardsGroupedByDef(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)

	defA := seedAwardDef(t, app, "Grouped", false, false)
	defB := seedAwardDef(t, app, "Other", false, false)
	col, err := app.FindCollectionByNameOrId(economyAwardsCollection)
	if err != nil {
		t.Fatalf("awards collection: %v", err)
	}
	// Fix the grant order A3, B1, A1, A2. Autodates can share a millisecond,
	// in which case the query orders by random record ID instead of insertion.
	start := types.NowDateTime().Add(-time.Minute)
	for i, seed := range []struct {
		def   string
		level int
	}{{defA, 3}, {defB, 1}, {defA, 1}, {defA, 2}} {
		row := core.NewRecord(col)
		row.SetRaw("created", start.Add(time.Duration(i)*time.Second))
		row.Set("user_id", fixPlayerID)
		row.Set("award_def_id", seed.def)
		row.Set("level", seed.level)
		row.Set("source", economyAwardSourceManual)
		row.Set("revoked", false)
		if err := app.Save(row); err != nil {
			t.Fatalf("seed award row: %v", err)
		}
	}

	res := requestJSON(t, server, http.MethodGet, "/api/aerun/users/"+fixPlayerID+"/economy/awards", "", authHeaders(tokens["player"]))
	if res.StatusCode != http.StatusOK {
		t.Fatalf("user awards = %d, body %s", res.StatusCode, readBody(t, res))
	}
	var out struct {
		Items []struct {
			AwardDefID string `json:"award_def_id"`
			Level      int    `json:"level"`
		} `json:"items"`
	}
	decodeJSON(t, res, &out)
	want := []struct {
		def   string
		level int
	}{{defA, 1}, {defA, 2}, {defA, 3}, {defB, 1}}
	if len(out.Items) != len(want) {
		t.Fatalf("items = %+v, want %d rows", out.Items, len(want))
	}
	for i, w := range want {
		if out.Items[i].AwardDefID != w.def || out.Items[i].Level != w.level {
			t.Fatalf("items[%d] = %s level %d, want %s level %d (all: %+v)", i, out.Items[i].AwardDefID, out.Items[i].Level, w.def, w.level, out.Items)
		}
	}
}
