package pocketbase

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// Gamification split gate matrix: economy and rewards are separate
// systems, the shop is a sub-toggle of the economy, cross-system seams
// (rules, raffle, shop goods) pay only the legs whose system is on,
// and the journal opens to either gamification key.

func setSystems(t *testing.T, app core.App, economyOn, rewardsOn bool) {
	t.Helper()
	fs, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || fs == nil {
		t.Fatalf("forum_settings missing: %v", err)
	}
	fs.Set("enable_economy", economyOn)
	fs.Set("enable_rewards", rewardsOn)
	// The inventory split (1801800000) made items their own system;
	// these older matrix tests treat rewards+inventory as one switch,
	// so the inventory mirrors rewards here — the split itself is
	// pinned by TestInventorySplitGateMatrix.
	fs.Set("enable_inventory", rewardsOn)
	if err := app.Save(fs); err != nil {
		t.Fatalf("save forum_settings: %v", err)
	}
}

func setShopToggle(t *testing.T, app core.App, on bool) {
	t.Helper()
	row, err := app.FindRecordById(economySettingsCollection, economySettingsRowID)
	if err != nil || row == nil {
		t.Fatalf("economy_settings missing: %v", err)
	}
	row.Set("enable_shop", on)
	if err := app.Save(row); err != nil {
		t.Fatalf("save economy_settings: %v", err)
	}
}

func TestGamificationSplitGateMatrix(t *testing.T) {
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

	awardDef := seedAwardDef(t, app, "Split Award", false, false)
	itemDef := seedItemDef(t, app, "Split Charm", true, true, false, "hand")
	seedLockedProfileField(t, app)
	decorationGood := seedShopGood(t, app, 10, -1, economyGoodProfileField)
	itemGood := seedItemGood(t, app, itemDef, 20)
	// A decoration that requires the award: cross-system through the
	// requirement, not the delivery.
	reqGoodCol, err := app.FindCollectionByNameOrId(economyGoodsCollection)
	if err != nil {
		t.Fatal(err)
	}
	reqGood := core.NewRecord(reqGoodCol)
	reqGood.Set("title", map[string]any{"en": "Award-gated frame", "ru": "Рамка за награду"})
	reqGood.Set("price", 5)
	reqGood.Set("unlimited_stock", true)
	reqGood.Set("kind", economyGoodNicknameColor)
	reqGood.Set("style_value", "#ffd700")
	reqGood.Set("required_award_id", awardDef)
	reqGood.Set("enabled", true)
	if err := app.Save(reqGood); err != nil {
		t.Fatalf("save required-award good: %v", err)
	}
	catID := seedCategoryForEconomy(t, app)
	code, body := call(http.MethodPost, "/api/aerun/topics",
		`{"category_id":"`+catID+`","title":"Split topic","content":"opening post for widgets"}`,
		withIdem(player, "split-topic"))
	want("create topic", code, http.StatusCreated, body)
	var posts []*core.Record
	if err := app.RecordQuery(postsCollectionName).
		OrderBy("created DESC", "id DESC").Limit(1).All(&posts); err != nil || len(posts) == 0 {
		t.Fatalf("opening post lookup: %v", err)
	}
	postID := posts[0].Id

	// Phase 0: both systems on — seed balance, buy item goods (orders
	// the later phases sell back / refund while rewards are off).
	setSystems(t, app, true, true)
	code, body = call(http.MethodPost, "/api/aerun/admin/economy/grant",
		`{"user_id":"`+fixPlayerID+`","amount":500,"reason":"seed"}`, withIdem(root, "split-seed"))
	want("seed grant", code, http.StatusOK, body)
	buyItem := func(key string) string {
		res := requestJSON(t, server, http.MethodPost, "/api/aerun/shop/buy",
			`{"good_id":"`+itemGood+`"}`, withIdem(player, key))
		if res.StatusCode != http.StatusCreated {
			t.Fatalf("buy item good = %d, body %s", res.StatusCode, readBody(t, res))
		}
		var out struct {
			Order struct {
				ID string `json:"id"`
			} `json:"order"`
		}
		decodeJSON(t, res, &out)
		return out.Order.ID
	}
	sellbackOrder := buyItem("split-buy-item-1")
	refundOrder := buyItem("split-buy-item-2")

	// Phase A: economy OFF, rewards ON.
	setSystems(t, app, false, true)

	code, body = call(http.MethodGet, "/api/aerun/settings", "", authHeaders(player))
	want("settings", code, http.StatusOK, body)
	if !strings.Contains(body, `"enableRewards":true`) || !strings.Contains(body, `"enableEconomy":false`) {
		t.Fatalf("settings payload missing split toggles: %s", body)
	}
	if strings.Contains(body, "enable_inventory") || strings.Contains(body, "enable_awards") {
		t.Fatalf("economyCurrency still carries retired sub-toggles: %s", body)
	}
	// Admin config stays available while a system is off.
	code, body = call(http.MethodGet, "/api/aerun/admin/economy/settings", "", authHeaders(root))
	want("admin economy settings while economy off", code, http.StatusOK, body)
	if strings.Contains(body, "enable_inventory") || strings.Contains(body, "enable_awards") {
		t.Fatalf("admin settings payload still carries retired sub-toggles: %s", body)
	}
	code, body = call(http.MethodGet, "/api/aerun/admin/economy/awards", "", authHeaders(root))
	want("admin award defs while economy off", code, http.StatusOK, body)
	code, body = call(http.MethodGet, "/api/aerun/admin/shop/goods", "", authHeaders(root))
	want("admin goods while economy off", code, http.StatusOK, body)

	// Rewards work without the economy.
	code, body = call(http.MethodPost, "/api/aerun/admin/economy/awards/grant",
		`{"user_id":"`+fixPlayerID+`","award_def_id":"`+awardDef+`","reason":"split"}`, withIdem(root, "split-award-grant"))
	want("award grant, economy off", code, http.StatusOK, body)
	code, body = call(http.MethodPost, "/api/aerun/admin/economy/items/grant",
		`{"user_id":"`+fixPlayerID+`","item_def_id":"`+itemDef+`","quantity":2}`, withIdem(root, "split-item-grant"))
	want("item grant, economy off", code, http.StatusOK, body)
	var charm *core.Record
	for _, it := range ownedItems(t, app, fixPlayerID) {
		if it.GetString("item_def_id") == itemDef {
			charm = it
		}
	}
	if charm == nil {
		t.Fatal("player owns no charm after grants")
	}
	code, body = call(http.MethodPost, "/api/aerun/me/economy/items/"+charm.Id+"/gift",
		`{"recipient_id":"`+fixSpectatorID+`","quantity":1}`, withIdem(player, "split-gift"))
	want("gift, economy off", code, http.StatusOK, body)
	code, body = call(http.MethodPost, "/api/aerun/me/economy/items/"+charm.Id+"/equip",
		`{}`, withIdem(player, "split-equip"))
	want("equip, economy off", code, http.StatusOK, body)
	code, body = call(http.MethodGet, "/api/aerun/economy/awards", "", authHeaders(spectator))
	want("public award defs, economy off", code, http.StatusOK, body)
	if !strings.Contains(body, `"enabled":true`) {
		t.Fatalf("public awards must be enabled with rewards on: %s", body)
	}
	code, body = call(http.MethodGet, "/api/aerun/users/"+fixPlayerID+"/economy/awards", "", authHeaders(spectator))
	want("user awards, economy off", code, http.StatusOK, body)
	if !strings.Contains(body, awardDef) {
		t.Fatalf("user awards missing granted award: %s", body)
	}
	code, body = call(http.MethodGet, "/api/aerun/me/economy/inventory", "", authHeaders(player))
	want("my inventory, economy off", code, http.StatusOK, body)
	if !strings.Contains(body, `"enabled":true`) {
		t.Fatalf("inventory must be enabled with rewards on: %s", body)
	}
	code, body = call(http.MethodGet, "/api/aerun/economy/rarity-tiers", "", authHeaders(player))
	want("rarity tiers, economy off", code, http.StatusOK, body)
	if !strings.Contains(body, `"enabled":true`) {
		t.Fatalf("rarity tiers must be enabled with rewards on: %s", body)
	}
	// Profile: equipped items ride rewards, balance rides economy.
	code, body = call(http.MethodGet, "/api/aerun/users/"+fixPlayerID, "", authHeaders(spectator))
	want("profile, economy off", code, http.StatusOK, body)
	if !strings.Contains(body, `"equipped_items"`) {
		t.Fatalf("profile must show equipped items with rewards on: %s", body)
	}
	if strings.Contains(body, `"economy_balance"`) {
		t.Fatalf("profile must hide balance with economy off: %s", body)
	}

	// Economy surfaces are frozen.
	code, body = call(http.MethodPost, "/api/aerun/admin/economy/grant",
		`{"user_id":"`+fixPlayerID+`","amount":10,"reason":"split"}`, withIdem(root, "split-currency-off"))
	want("currency grant, economy off", code, http.StatusForbidden, body)
	code, body = call(http.MethodGet, "/api/aerun/shop", "", authHeaders(player))
	want("shop list, economy off", code, http.StatusOK, body)
	if !strings.Contains(body, `"enabled":false`) {
		t.Fatalf("shop must be disabled with economy off: %s", body)
	}
	code, body = call(http.MethodPost, "/api/aerun/shop/buy",
		`{"good_id":"`+decorationGood+`"}`, withIdem(player, "split-buy-off"))
	want("shop buy, economy off", code, http.StatusForbidden, body)
	code, body = call(http.MethodPost, "/api/aerun/me/economy/redeem",
		`{"code":"NOPE"}`, withIdem(player, "split-redeem-off"))
	want("redeem, economy off", code, http.StatusForbidden, body)
	code, body = call(http.MethodPost, "/api/aerun/posts/"+postID+"/economy-widgets",
		`{"kind":"offer","amount":10,"recipient_id":"`+fixSpectatorID+`"}`,
		withIdem(player, "split-widget-off"))
	want("transfer widget, economy off", code, http.StatusForbidden, body)
	code, body = call(http.MethodGet, "/api/aerun/me/economy", "", authHeaders(player))
	want("wallet, economy off", code, http.StatusOK, body)
	if !strings.Contains(body, `"enabled":false`) {
		t.Fatalf("wallet must be disabled with economy off: %s", body)
	}
	code, body = call(http.MethodGet, "/api/aerun/me/economy/history", "", authHeaders(player))
	want("history, economy off", code, http.StatusOK, body)
	if !strings.Contains(body, `"enabled":false`) {
		t.Fatalf("history must be disabled with economy off: %s", body)
	}

	// Raffle: item-only pool works on rewards alone; currency legs and
	// paid tickets are rejected at creation while the economy is off.
	code, body = call(http.MethodPost, "/api/aerun/posts/"+postID+"/economy-widgets",
		`{"kind":"raffle","caption":"charms","pool":[{"kind":"item","item_id":"`+itemDef+`","count":1}],"pulls_per_user":1,"ticket_price":0}`,
		withIdem(root, "split-raffle-item"))
	want("item raffle create, economy off", code, http.StatusCreated, body)
	raffleID := widgetIDFromBody(t, body)
	charmQty := func(userID string) int {
		total := 0
		for _, it := range ownedItems(t, app, userID) {
			if it.GetString("item_def_id") == itemDef {
				total += it.GetInt("quantity")
			}
		}
		return total
	}
	before := charmQty(fixSpectatorID)
	code, body = call(http.MethodPost, "/api/aerun/economy-widgets/"+raffleID+"/pull",
		`{}`, withIdem(spectator, "split-raffle-pull"))
	want("item raffle pull, economy off", code, http.StatusCreated, body)
	if got := charmQty(fixSpectatorID); got != before+1 {
		t.Fatalf("raffle item prize not delivered: spectator charms %d -> %d", before, got)
	}
	code, body = call(http.MethodPost, "/api/aerun/posts/"+postID+"/economy-widgets",
		`{"kind":"raffle","caption":"coins","pool":[{"kind":"currency","amount":50,"count":1}],"pulls_per_user":1,"ticket_price":0}`,
		withIdem(root, "split-raffle-currency-off"))
	want("currency raffle create, economy off", code, http.StatusForbidden, body)
	code, body = call(http.MethodPost, "/api/aerun/posts/"+postID+"/economy-widgets",
		`{"kind":"raffle","caption":"paid","pool":[{"kind":"item","item_id":"`+itemDef+`","count":1}],"pulls_per_user":1,"ticket_price":10}`,
		withIdem(root, "split-raffle-ticket-off"))
	want("paid-ticket raffle create, economy off", code, http.StatusForbidden, body)

	// Phase B: economy ON, rewards OFF.
	setSystems(t, app, true, false)
	code, body = call(http.MethodPost, "/api/aerun/admin/economy/grant",
		`{"user_id":"`+fixPlayerID+`","amount":100,"reason":"split"}`, withIdem(root, "split-currency-on"))
	want("currency grant, rewards off", code, http.StatusOK, body)
	code, body = call(http.MethodPost, "/api/aerun/admin/economy/awards/grant",
		`{"user_id":"`+fixPlayerID+`","award_def_id":"`+awardDef+`","reason":"split"}`, withIdem(root, "split-award-off"))
	want("award grant, rewards off", code, http.StatusForbidden, body)
	code, body = call(http.MethodPost, "/api/aerun/admin/economy/items/grant",
		`{"user_id":"`+fixPlayerID+`","item_def_id":"`+itemDef+`","quantity":1}`, withIdem(root, "split-item-off"))
	want("item grant, rewards off", code, http.StatusForbidden, body)
	code, body = call(http.MethodPost, "/api/aerun/me/economy/items/"+charm.Id+"/gift",
		`{"recipient_id":"`+fixSpectatorID+`","quantity":1}`, withIdem(player, "split-gift-off"))
	want("gift, rewards off", code, http.StatusForbidden, body)
	code, body = call(http.MethodGet, "/api/aerun/economy/awards", "", authHeaders(spectator))
	want("public awards, rewards off", code, http.StatusOK, body)
	if !strings.Contains(body, `"enabled":false`) {
		t.Fatalf("public awards must be disabled with rewards off: %s", body)
	}
	code, body = call(http.MethodGet, "/api/aerun/me/economy/inventory", "", authHeaders(player))
	want("inventory, rewards off", code, http.StatusOK, body)
	if !strings.Contains(body, `"enabled":false`) {
		t.Fatalf("inventory must be disabled with rewards off: %s", body)
	}
	code, body = call(http.MethodGet, "/api/aerun/users/"+fixPlayerID, "", authHeaders(spectator))
	want("profile, rewards off", code, http.StatusOK, body)
	if strings.Contains(body, `"equipped_items"`) {
		t.Fatalf("profile must hide equipped items with rewards off: %s", body)
	}

	// Shop: decorations sell, rewards goods hide and refuse.
	code, body = call(http.MethodGet, "/api/aerun/shop", "", authHeaders(player))
	want("shop list, rewards off", code, http.StatusOK, body)
	if !strings.Contains(body, decorationGood) {
		t.Fatalf("decoration good missing from shop list: %s", body)
	}
	if strings.Contains(body, itemGood) || strings.Contains(body, reqGood.Id) {
		t.Fatalf("rewards goods must hide from shop list while rewards off: %s", body)
	}
	code, body = call(http.MethodPost, "/api/aerun/shop/buy",
		`{"good_id":"`+decorationGood+`"}`, withIdem(player, "split-buy-decoration"))
	want("buy decoration, rewards off", code, http.StatusCreated, body)
	code, body = call(http.MethodPost, "/api/aerun/shop/buy",
		`{"good_id":"`+itemGood+`"}`, withIdem(player, "split-buy-item-off"))
	want("buy item good, rewards off", code, http.StatusForbidden, body)
	code, body = call(http.MethodPost, "/api/aerun/shop/buy",
		`{"good_id":"`+reqGood.Id+`"}`, withIdem(player, "split-buy-req-off"))
	want("buy required-award good, rewards off", code, http.StatusForbidden, body)

	// Sell-back and refund revoke delivery regardless of rewards.
	balBefore, _ := economyBalanceOf(t, app, fixPlayerID)
	code, body = call(http.MethodPost, "/api/aerun/shop/sell-back",
		`{"order_id":"`+sellbackOrder+`"}`, withIdem(player, "split-sellback"))
	want("sell-back item order, rewards off", code, http.StatusOK, body)
	code, body = call(http.MethodPost, "/api/aerun/admin/shop/orders/"+refundOrder+"/refund",
		`{"reason":"split refund"}`, withIdem(root, "split-refund"))
	want("refund item order, rewards off", code, http.StatusOK, body)
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal <= balBefore {
		t.Fatalf("sell-back+refund must credit currency: %d -> %d", balBefore, bal)
	}

	// Phase C: shop sub-toggle OFF, economy and rewards ON.
	setSystems(t, app, true, true)
	setShopToggle(t, app, false)
	code, body = call(http.MethodGet, "/api/aerun/shop", "", authHeaders(player))
	want("shop list, shop off", code, http.StatusOK, body)
	if !strings.Contains(body, `"enabled":false`) {
		t.Fatalf("shop must be disabled with shop toggle off: %s", body)
	}
	code, body = call(http.MethodGet, "/api/aerun/shop/categories", "", authHeaders(player))
	want("shop categories, shop off", code, http.StatusOK, body)
	if !strings.Contains(body, `"enabled":false`) {
		t.Fatalf("shop categories must be disabled with shop off: %s", body)
	}
	code, body = call(http.MethodGet, "/api/aerun/me/shop/orders", "", authHeaders(player))
	want("my orders, shop off", code, http.StatusOK, body)
	if !strings.Contains(body, `"enabled":false`) {
		t.Fatalf("my orders must be disabled with shop off: %s", body)
	}
	code, body = call(http.MethodPost, "/api/aerun/shop/buy",
		`{"good_id":"`+decorationGood+`"}`, withIdem(player, "split-buy-shop-off"))
	want("buy, shop off", code, http.StatusForbidden, body)
	code, body = call(http.MethodGet, "/api/aerun/me/economy", "", authHeaders(player))
	want("wallet, shop off", code, http.StatusOK, body)
	if !strings.Contains(body, `"enabled":true`) {
		t.Fatalf("wallet must stay enabled with shop off: %s", body)
	}
	code, body = call(http.MethodPost, "/api/aerun/admin/economy/awards/grant",
		`{"user_id":"`+fixSpectatorID+`","award_def_id":"`+awardDef+`","reason":"split"}`, withIdem(root, "split-award-shop-off"))
	want("award grant, shop off", code, http.StatusOK, body)
	setShopToggle(t, app, true)

	// Global settings PATCH carries enableRewards.
	code, body = call(http.MethodPatch, "/api/aerun/admin/settings",
		`{"enableRewards":false}`, withIdem(root, "split-patch-rewards-off"))
	want("patch enableRewards off", code, http.StatusOK, body)
	if loadEconomySettings(app).RewardsEnabled {
		t.Fatal("enableRewards PATCH did not turn rewards off")
	}
	code, body = call(http.MethodPatch, "/api/aerun/admin/settings",
		`{"enableRewards":true}`, withIdem(root, "split-patch-rewards-on"))
	want("patch enableRewards on", code, http.StatusOK, body)
	if !loadEconomySettings(app).RewardsEnabled {
		t.Fatal("enableRewards PATCH did not turn rewards on")
	}

	// Phase D: rule with three legs, one system off at a time. Drain
	// the outbox first: earlier phases' posts enqueued events that
	// must not fire the new rule retroactively.
	processEvents(t, app)
	// The first award was already granted manually. Use a fresh one-time
	// definition so this grant actually issues the award it records.
	ruleAward := seedAwardDef(t, app, "Split Rule Award", false, false)
	ruleID := seedRule(t, app, "post_created", map[string]any{},
		map[string]any{
			"currency_fixed": 40,
			"item_defs":      []string{itemDef},
			"award_def_id":   ruleAward,
		}, 0)
	postTopic := func(key string) {
		code, body := call(http.MethodPost, "/api/aerun/topics",
			`{"category_id":"`+catID+`","title":"Rule `+key+`","content":"a post that fires the split rule"}`,
			withIdem(player, key))
		want("rule topic "+key, code, http.StatusCreated, body)
		processEvents(t, app)
	}
	latestGrant := func() *core.Record {
		rows, err := app.FindAllRecords(economyRuleGrantsCollection)
		if err != nil || len(rows) == 0 {
			t.Fatalf("rule grants: %v (%d rows)", err, len(rows))
		}
		return rows[len(rows)-1]
	}

	setSystems(t, app, true, false) // currency leg only
	balBefore, _ = economyBalanceOf(t, app, fixPlayerID)
	itemsBefore := charmQty(fixPlayerID)
	postTopic("split-rule-economy")
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != balBefore+40 {
		t.Fatalf("rule currency leg: balance %d -> %d, want +40", balBefore, bal)
	}
	if got := charmQty(fixPlayerID); got != itemsBefore {
		t.Fatalf("rule item leg must be skipped with rewards off: items %d -> %d", itemsBefore, got)
	}
	grant := latestGrant()
	if grant.GetString("rule_id") != ruleID || grant.GetInt("amount") != 40 ||
		grant.GetString("item_def_id") != "" || grant.GetString("award_def_id") != "" {
		t.Fatalf("grant row must name only issued legs: amount=%d item=%q award=%q",
			grant.GetInt("amount"), grant.GetString("item_def_id"), grant.GetString("award_def_id"))
	}
	if skipped := grant.GetString("skipped_legs"); !strings.Contains(skipped, `"item"`) || !strings.Contains(skipped, `"award"`) {
		t.Fatalf("skipped_legs = %q, want item+award recorded", skipped)
	}

	setSystems(t, app, false, true) // item+award legs only
	balBefore, _ = economyBalanceOf(t, app, fixPlayerID)
	itemsBefore = charmQty(fixPlayerID)
	postTopic("split-rule-rewards")
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != balBefore {
		t.Fatalf("rule currency leg must be skipped with economy off: balance %d -> %d", balBefore, bal)
	}
	if got := charmQty(fixPlayerID); got != itemsBefore+1 {
		t.Fatalf("rule item leg must pay with rewards on: items %d -> %d", itemsBefore, got)
	}
	grant = latestGrant()
	if grant.GetInt("amount") != 0 || grant.GetString("item_def_id") != itemDef || grant.GetString("award_def_id") != ruleAward {
		t.Fatalf("grant row must name only issued legs: amount=%d item=%q award=%q",
			grant.GetInt("amount"), grant.GetString("item_def_id"), grant.GetString("award_def_id"))
	}
	if skipped := grant.GetString("skipped_legs"); !strings.Contains(skipped, `"currency"`) {
		t.Fatalf("skipped_legs = %q, want currency recorded", skipped)
	}

	if rows := activeAwards(t, app, fixPlayerID, ruleAward); len(rows) != 1 || rows[0].GetString("source_id") != grant.Id {
		t.Fatal("the recorded award must be issued by the rule grant")
	}

	// Phase F: a mixed raffle created with both systems on freezes
	// whole when one goes off — pull refused before ticket/slot.
	setSystems(t, app, true, true)
	code, body = call(http.MethodPost, "/api/aerun/posts/"+postID+"/economy-widgets",
		`{"kind":"raffle","caption":"mixed","pool":[{"kind":"currency","amount":50,"count":1},{"kind":"item","item_id":"`+itemDef+`","count":1}],"pulls_per_user":1,"ticket_price":10}`,
		withIdem(root, "split-raffle-mixed"))
	want("mixed raffle create", code, http.StatusCreated, body)
	mixedID := widgetIDFromBody(t, body)
	setSystems(t, app, true, false)
	balBefore, _ = economyBalanceOf(t, app, fixPlayerID)
	code, body = call(http.MethodPost, "/api/aerun/economy-widgets/"+mixedID+"/pull",
		`{}`, withIdem(player, "split-raffle-frozen-pull"))
	want("mixed raffle pull, rewards off", code, http.StatusForbidden, body)
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != balBefore {
		t.Fatalf("frozen pull must not charge the ticket: balance %d -> %d", balBefore, bal)
	}
	tickets, err := app.FindAllRecords(economyTicketsCollection)
	if err != nil {
		t.Fatal(err)
	}
	for _, tk := range tickets {
		if tk.GetString("widget_id") == mixedID {
			t.Fatal("frozen pull must not consume a pool slot")
		}
	}
	setSystems(t, app, true, true)
	code, body = call(http.MethodPost, "/api/aerun/economy-widgets/"+mixedID+"/pull",
		`{}`, withIdem(player, "split-raffle-thawed-pull"))
	want("mixed raffle pull, both on", code, http.StatusCreated, body)

	// Phase E: journal readable by manage OR grant, by neither else.
	mustCreateRole(t, app, "gmmanager", []auth.Permission{auth.PermViewForum, auth.PermManageEconomy})
	mustCreateRole(t, app, "gmgranter", []auth.Permission{auth.PermViewForum, auth.PermEconomyGrant})
	mustCreateRole(t, app, "gmviewer", []auth.Permission{auth.PermViewForum})
	mgrToken := createTestUser(t, app, "usergmmanager01", "mgr@example.com", "GmManager", auth.Role("gmmanager"), auth.StatusActive)
	grantToken := createTestUser(t, app, "usergmgranter01", "granter@example.com", "GmGranter", auth.Role("gmgranter"), auth.StatusActive)
	viewerToken := createTestUser(t, app, "usergmviewer001", "viewer@example.com", "GmViewer", auth.Role("gmviewer"), auth.StatusActive)
	for name, token := range map[string]string{"manage": mgrToken, "grant": grantToken} {
		code, body = call(http.MethodGet, "/api/aerun/admin/economy/ledger", "", authHeaders(token))
		want("ledger by "+name, code, http.StatusOK, body)
		code, body = call(http.MethodGet, "/api/aerun/admin/economy/ledger.csv", "", authHeaders(token))
		want("ledger csv by "+name, code, http.StatusOK, body)
	}
	code, body = call(http.MethodGet, "/api/aerun/admin/economy/ledger", "", authHeaders(viewerToken))
	want("ledger by neither key", code, http.StatusForbidden, body)
	code, body = call(http.MethodGet, "/api/aerun/admin/economy/ledger", "", nil)
	want("ledger as guest", code, http.StatusUnauthorized, body)

	// The section-header toggles PATCH global settings as the
	// manage_economy holder: toggles-only bodies pass, anything else
	// still needs manage_forum.
	code, body = call(http.MethodPatch, "/api/aerun/admin/settings",
		`{"enableRewards":false}`, withIdem(mgrToken, "split-mgr-toggle-off"))
	want("manage-only enableRewards PATCH", code, http.StatusOK, body)
	if loadEconomySettings(app).RewardsEnabled {
		t.Fatal("manage-only toggle PATCH did not turn rewards off")
	}
	code, body = call(http.MethodPatch, "/api/aerun/admin/settings",
		`{"enableEconomy":true,"enableRewards":true}`, withIdem(mgrToken, "split-mgr-toggle-on"))
	want("manage-only both-toggles PATCH", code, http.StatusOK, body)
	if !loadEconomySettings(app).RewardsEnabled {
		t.Fatal("manage-only toggle PATCH did not turn rewards back on")
	}
	code, body = call(http.MethodPatch, "/api/aerun/admin/settings",
		`{"forumName":"Hijacked"}`, withIdem(mgrToken, "split-mgr-other-field"))
	want("manage-only other-field PATCH", code, http.StatusForbidden, body)
	code, body = call(http.MethodPatch, "/api/aerun/admin/settings",
		`{"enableRewards":false,"forumName":"Hijacked"}`, withIdem(mgrToken, "split-mgr-mixed"))
	want("manage-only mixed PATCH", code, http.StatusForbidden, body)
	if !loadEconomySettings(app).RewardsEnabled {
		t.Fatal("refused mixed PATCH must not apply its toggle half")
	}
	code, body = call(http.MethodPatch, "/api/aerun/admin/settings",
		`{"enableRewards":false}`, withIdem(grantToken, "split-grant-toggle"))
	want("grant-only toggle PATCH", code, http.StatusForbidden, body)
}

func widgetIDFromBody(t *testing.T, body string) string {
	t.Helper()
	var out struct {
		Widget struct {
			ID string `json:"id"`
		} `json:"widget"`
	}
	if err := json.Unmarshal([]byte(body), &out); err != nil || out.Widget.ID == "" {
		t.Fatalf("widget id missing in body %s (err %v)", body, err)
	}
	return out.Widget.ID
}
