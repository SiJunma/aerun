package pocketbase

import (
	"net/http"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// Phase 5 invariants (CONCEPT_ECONOMY.md §8): a post enqueues an event
// in its own transaction and the worker pays idempotently; caps and
// once-per hold; a retroactive run mints exactly once per account;
// deleting the earning post claws the grant back with a compensating
// leg; editing the rule bumps its version without touching history.

func seedRule(t *testing.T, app core.App, trigger string, conditions, rewards map[string]any, capTotal int) string {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(economyRulesCollection)
	if err != nil {
		t.Fatalf("rules collection: %v", err)
	}
	row := core.NewRecord(col)
	row.Set("title", map[string]any{"en": "Rule", "ru": "Правило"})
	row.Set("trigger", trigger)
	row.Set("conditions", conditions)
	row.Set("rewards", rewards)
	row.Set("cap_total_per_user", capTotal)
	row.Set("enabled", true)
	row.Set("version", 1)
	if err := app.Save(row); err != nil {
		t.Fatalf("save rule: %v", err)
	}
	return row.Id
}

func seedCategoryForEconomy(t *testing.T, app core.App) string {
	t.Helper()
	row, err := app.FindFirstRecordByData(categoriesCollectionName, "slug", "general")
	if err != nil || row == nil {
		col, cerr := app.FindCollectionByNameOrId(categoriesCollectionName)
		if cerr != nil {
			t.Fatalf("categories collection: %v", cerr)
		}
		row = core.NewRecord(col)
		row.Set("name", "General")
		row.Set("slug", "general")
		if err := app.Save(row); err != nil {
			t.Fatalf("save category: %v", err)
		}
	}
	return row.Id
}

func processEvents(t *testing.T, app core.App) {
	t.Helper()
	if _, err := processPendingEconomyEvents(app, 50); err != nil {
		t.Fatalf("process events: %v", err)
	}
}

func TestEconomyAutomationPhase5(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)

	root, player := tokens["root"], tokens["player"]
	ruleID := seedRule(t, app, "post_created",
		map[string]any{"min_signs": 10},
		map[string]any{"currency_fixed": 40}, 2)

	catID := seedCategoryForEconomy(t, app)

	post := func(content, key string) string {
		res := requestJSON(t, server, http.MethodPost, "/api/aerun/topics",
			`{"category_id":"`+catID+`","title":"T `+key+`","content":"`+content+`"}`, withIdem(player, key))
		if res.StatusCode != http.StatusCreated {
			t.Fatalf("create topic = %d, body %s", res.StatusCode, readBody(t, res))
		}
		var out struct {
			PostID string `json:"post_id"`
		}
		decodeJSON(t, res, &out)
		return out.PostID
	}

	// A short post earns nothing (min_signs gate).
	post("hi", "eco5-short")
	processEvents(t, app)
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 0 {
		t.Fatalf("balance after short post = %d, want 0", bal)
	}

	// Two long posts pay 40 each; the third hits the per-user cap.
	for i := 0; i < 3; i++ {
		post("a quite long enough post body here", "eco5-long-"+string(rune('a'+i)))
		processEvents(t, app)
	}
	if bal, earned := economyBalanceOf(t, app, fixPlayerID); bal != 80 || earned != 80 {
		t.Fatalf("balance after capped posts = %d/%d, want 80/80", bal, earned)
	}
	// Re-processing the outbox mints nothing twice.
	processEvents(t, app)
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 80 {
		t.Fatalf("balance after reprocess = %d, want 80", bal)
	}

	// Retroactive run is idempotent: preview counts, run pays zero new
	// (the player already hit the cap through live events).
	resPrev := requestJSON(t, server, http.MethodGet, "/api/aerun/admin/economy/rules/"+ruleID+"/retro-preview", "", authHeaders(root))
	if resPrev.StatusCode != http.StatusOK {
		t.Fatalf("retro preview = %d, body %s", resPrev.StatusCode, readBody(t, resPrev))
	}
	resPrev.Body.Close()
	resRetro := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/rules/"+ruleID+"/retroactive",
		`{}`, withIdem(root, "eco5-retro-1"))
	if resRetro.StatusCode != http.StatusOK {
		t.Fatalf("retro run = %d, body %s", resRetro.StatusCode, readBody(t, resRetro))
	}
	resRetro.Body.Close()
	resRetro2 := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/rules/"+ruleID+"/retroactive",
		`{}`, withIdem(root, "eco5-retro-2"))
	if resRetro2.StatusCode != http.StatusOK {
		t.Fatalf("retro run 2 = %d, body %s", resRetro2.StatusCode, readBody(t, resRetro2))
	}
	resRetro2.Body.Close()
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 80 {
		t.Fatalf("balance after retro x2 = %d, want still 80", bal)
	}

	// Rule edit bumps the version; past grants keep theirs.
	resUpd := requestJSON(t, server, http.MethodPatch, "/api/aerun/admin/economy/rules/"+ruleID,
		`{"title":{"en":"Rule v2","ru":"Правило v2"},"trigger":"post_created","rewards":{"currency_fixed":55},"enabled":true,"cap_total_per_user":3}`, withIdem(root, "eco5-rule-edit"))
	if resUpd.StatusCode != http.StatusOK {
		t.Fatalf("update rule = %d, body %s", resUpd.StatusCode, readBody(t, resUpd))
	}
	var upd struct {
		Rule struct {
			Version int `json:"version"`
		} `json:"rule"`
	}
	decodeJSON(t, resUpd, &upd)
	if upd.Rule.Version != 2 {
		t.Fatalf("rule version = %d, want 2", upd.Rule.Version)
	}
	grants, err := app.FindAllRecords(economyRuleGrantsCollection)
	if err != nil || len(grants) != 2 {
		t.Fatalf("grants = %d, want 2: %v", len(grants), err)
	}
	for _, g := range grants {
		if g.GetInt("rule_version") != 1 {
			t.Fatalf("past grant version rewritten to %d", g.GetInt("rule_version"))
		}
	}

	// Clawback: a reply that earned, deleted by its author, takes the
	// grant back automatically (§13 п.16). Replies (non-opening posts)
	// are deletable; balance must move 80 -> 40.
	topicID := grants[0].GetString("topic_id")
	resReply := requestJSON(t, server, http.MethodPost, "/api/aerun/topics/"+topicID+"/posts",
		`{"content":"another long enough reply for the clawback"}`, withIdem(player, "eco5-reply-claw"))
	if resReply.StatusCode != http.StatusCreated {
		t.Fatalf("clawback reply = %d, body %s", resReply.StatusCode, readBody(t, resReply))
	}
	var replyOut struct {
		PostID string `json:"post_id"`
	}
	decodeJSON(t, resReply, &replyOut)
	earningPost := replyOut.PostID
	// The reply earned again (cap is now 3 after the rule edit to v2
	// with cap_total 3): processing pays 55.
	processEvents(t, app)
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 135 {
		t.Fatalf("balance after clawback reply = %d, want 135 (80 + 55)", bal)
	}
	resDel := requestJSON(t, server, http.MethodDelete, "/api/aerun/posts/"+earningPost, "", withIdem(player, "eco5-del-post"))
	if resDel.StatusCode != http.StatusOK {
		t.Fatalf("delete earning post = %d, body %s", resDel.StatusCode, readBody(t, resDel))
	}
	resDel.Body.Close()
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 80 {
		t.Fatalf("balance after clawback = %d, want 80 (55 taken back)", bal)
	}
	// The clawback preview now enumerates nothing active.
	resPrev2 := requestJSON(t, server, http.MethodGet, "/api/aerun/posts/"+earningPost+"/economy-clawback-preview", "", authHeaders(root))
	var pv struct {
		Grants []map[string]any `json:"grants"`
	}
	decodeJSON(t, resPrev2, &pv)
	active := 0
	for _, g := range pv.Grants {
		_ = g
		active++
	}
	if active != 0 {
		t.Fatalf("clawback preview still lists %d active grants", active)
	}
	_ = root
}
