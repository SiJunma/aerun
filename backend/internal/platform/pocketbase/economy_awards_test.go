package pocketbase

import (
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// Phase 6 invariants (CONCEPT_ECONOMY.md §9): one-time awards grant
// once, repeatables bump the level counter, secret awards stay hidden
// from strangers until earned, manual grants need a reason and notify,
// revocation marks the row (never deletes), the post-menu award lands
// on the author, and a shop good of kind=award delivers.

func seedAwardDef(t *testing.T, app core.App, title string, repeatable, secret bool) string {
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
	if grant(oneTime, "eco6-g2", "again") != http.StatusOK {
		t.Fatal("re-grant call must succeed (idempotent no-op)")
	}
	if got := activeAwards(t, app, fixPlayerID, oneTime); len(got) != 1 {
		t.Fatalf("one-time award rows = %d, want 1", len(got))
	}

	grant(repeater, "eco6-r1", "night one")
	grant(repeater, "eco6-r2", "night two")
	grant(repeater, "eco6-r3", "night three")
	got := activeAwards(t, app, fixPlayerID, repeater)
	if len(got) != 1 || got[0].GetInt("level") != 3 {
		t.Fatalf("repeatable = %v, want one row at level 3", got)
	}

	// Reason is mandatory.
	resNoReason := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/awards/grant",
		`{"user_id":"`+fixPlayerID+`","award_def_id":"`+oneTime+`"}`, withIdem(root, "eco6-noreason"))
	if resNoReason.StatusCode == http.StatusOK {
		t.Fatalf("grant without reason must fail; body %s", readBody(t, resNoReason))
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

	code, body := create("award-levels-1", `{"title":{"en":"Debugger","ru":"Дебагер"},"leveled":true,"enabled":true,"levels":[`+
		`{"level":2,"title":{"en":"Senior Debugger","ru":"Старший дебагер"},"description":{"en":"<b>Level two</b>","ru":"<b>Второй</b>"},"icon":"🐛","image_url":"/files/l2.png"},`+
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
