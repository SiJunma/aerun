package pocketbase

import (
	"net/http"
	"strconv"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// Phase 4 invariants (CONCEPT_ECONOMY.md §7): stackables merge into one
// row, uniques carry a serial, gifts move ownership with history and a
// notification, account-bound / non-giftable items refuse, one equipped
// item per slot (equip evicts), equipped items show in posts only when
// the owner opted in (and always in the profile), and a shop good of
// kind=item delivers an instance.

func seedItemDef(t *testing.T, app core.App, name string, stackable, canGift, accountBound bool, equipSlot string) string {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(economyItemDefsCollection)
	if err != nil {
		t.Fatalf("item defs collection: %v", err)
	}
	row := core.NewRecord(col)
	row.Set("name", map[string]any{"en": name, "ru": name})
	row.Set("rarity_tier", "rare")
	row.Set("stackable", stackable)
	row.Set("can_gift", canGift)
	row.Set("account_bound", accountBound)
	row.Set("destructible", true)
	row.Set("equip_slot", equipSlot)
	row.Set("enabled", true)
	if err := app.Save(row); err != nil {
		t.Fatalf("save item def: %v", err)
	}
	return row.Id
}

func seedItemGood(t *testing.T, app core.App, itemDefID string, price int) string {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(economyGoodsCollection)
	if err != nil {
		t.Fatalf("goods collection: %v", err)
	}
	row := core.NewRecord(col)
	row.Set("title", map[string]any{"en": "Item good", "ru": "Предмет"})
	row.Set("price", price)
	row.Set("unlimited_stock", true)
	row.Set("kind", economyGoodItem)
	row.Set("item_def_id", itemDefID)
	row.Set("enabled", true)
	row.Set("sellback_price", price/2)
	if err := app.Save(row); err != nil {
		t.Fatalf("save item good: %v", err)
	}
	return row.Id
}

func ownedItems(t *testing.T, app core.App, userID string) []*core.Record {
	t.Helper()
	rows, err := app.FindAllRecords(economyItemsCollection, dbx.HashExp{"owner_id": userID})
	if err != nil {
		t.Fatalf("list items: %v", err)
	}
	out := rows[:0]
	for _, r := range rows {
		if !r.GetBool("destroyed") {
			out = append(out, r)
		}
	}
	return out
}

func TestEconomyInventoryPhase4(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)

	root, player, spectator := tokens["root"], tokens["player"], tokens["spectator"]
	potionDef := seedItemDef(t, app, "Potion", true, true, false, "")
	swordDef := seedItemDef(t, app, "Sword", false, true, false, "hand")
	ringDef := seedItemDef(t, app, "Ring", false, true, false, "hand")
	boundDef := seedItemDef(t, app, "Soulbound", false, true, true, "")
	noGiftDef := seedItemDef(t, app, "Relic", false, false, false, "")

	grant := func(userID, defID string, qty int, key string) {
		res := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/items/grant",
			`{"user_id":"`+userID+`","item_def_id":"`+defID+`","quantity":`+strconv.Itoa(qty)+`}`, withIdem(root, key))
		if res.StatusCode != http.StatusOK {
			t.Fatalf("admin grant item = %d, body %s", res.StatusCode, readBody(t, res))
		}
		res.Body.Close()
	}
	grant(fixPlayerID, potionDef, 3, "inv4-grant-potions")
	grant(fixPlayerID, swordDef, 1, "inv4-grant-sword")
	grant(fixPlayerID, ringDef, 1, "inv4-grant-ring")
	grant(fixPlayerID, boundDef, 1, "inv4-grant-bound")
	grant(fixPlayerID, noGiftDef, 1, "inv4-grant-nogift")

	items := ownedItems(t, app, fixPlayerID)
	if len(items) != 5 {
		t.Fatalf("owned items = %d, want 5 (stack + 4 uniques)", len(items))
	}
	var potion, sword, ring, bound, relic *core.Record
	for _, it := range items {
		switch it.GetString("item_def_id") {
		case potionDef:
			potion = it
		case swordDef:
			sword = it
		case ringDef:
			ring = it
		case boundDef:
			bound = it
		case noGiftDef:
			relic = it
		}
	}
	if potion == nil || potion.GetInt("quantity") != 3 {
		t.Fatalf("potion stack = %+v, want quantity 3", potion)
	}
	if sword == nil || sword.GetString("serial") == "" {
		t.Fatalf("unique sword must carry a serial, got %+v", sword)
	}

	resGift := requestJSON(t, server, http.MethodPost, "/api/aerun/me/economy/items/"+potion.Id+"/gift",
		`{"recipient_id":"`+fixSpectatorID+`","quantity":2}`, withIdem(player, "inv4-gift-potions"))
	if resGift.StatusCode != http.StatusOK {
		t.Fatalf("gift potions = %d, body %s", resGift.StatusCode, readBody(t, resGift))
	}
	resGift.Body.Close()
	resGift2 := requestJSON(t, server, http.MethodPost, "/api/aerun/me/economy/items/"+sword.Id+"/gift",
		`{"recipient_id":"`+fixModeratorID+`","quantity":1}`, withIdem(player, "inv4-gift-sword"))
	if resGift2.StatusCode != http.StatusOK {
		t.Fatalf("gift sword = %d, body %s", resGift2.StatusCode, readBody(t, resGift2))
	}
	resGift2.Body.Close()

	for name, id := range map[string]string{"bound": bound.Id, "nogift": relic.Id} {
		res := requestJSON(t, server, http.MethodPost, "/api/aerun/me/economy/items/"+id+"/gift",
			`{"recipient_id":"`+fixSpectatorID+`"}`, withIdem(player, "inv4-gift-"+name))
		if res.StatusCode == http.StatusOK {
			t.Fatalf("gift %s must refuse; body %s", name, readBody(t, res))
		}
		res.Body.Close()
	}
	resTooMany := requestJSON(t, server, http.MethodPost, "/api/aerun/me/economy/items/"+potion.Id+"/gift",
		`{"recipient_id":"`+fixSpectatorID+`","quantity":99}`, withIdem(player, "inv4-gift-toomany"))
	if resTooMany.StatusCode == http.StatusOK {
		t.Fatalf("gifting more than owned must refuse; body %s", readBody(t, resTooMany))
	}
	resTooMany.Body.Close()

	potion, _ = app.FindRecordById(economyItemsCollection, potion.Id)
	if potion.GetInt("quantity") != 1 {
		t.Fatalf("potion quantity after gift = %d, want 1", potion.GetInt("quantity"))
	}
	if got := ownedItems(t, app, fixSpectatorID); len(got) != 1 || got[0].GetInt("quantity") != 2 {
		t.Fatalf("spectator items = %v, want one stack of 2", got)
	}
	if got := ownedItems(t, app, fixModeratorID); len(got) != 1 || got[0].Id != sword.Id {
		t.Fatalf("moderator items = %v, want the gifted sword row", got)
	}
	hist, err := app.FindAllRecords(economyItemHistoryCollection, dbx.HashExp{"item_def_id": potionDef})
	if err != nil || len(hist) < 2 {
		t.Fatalf("history rows for potions = %d, want grant+gift: %v", len(hist), err)
	}

	resEquip := requestJSON(t, server, http.MethodPost, "/api/aerun/me/economy/items/"+ring.Id+"/equip",
		`{}`, withIdem(player, "inv4-equip-ring"))
	if resEquip.StatusCode != http.StatusOK {
		t.Fatalf("equip ring = %d, body %s", resEquip.StatusCode, readBody(t, resEquip))
	}
	resEquip.Body.Close()
	resEquipForeign := requestJSON(t, server, http.MethodPost, "/api/aerun/me/economy/items/"+sword.Id+"/equip",
		`{}`, withIdem(player, "inv4-equip-foreign"))
	if resEquipForeign.StatusCode == http.StatusOK {
		t.Fatalf("equipping someone else's item must fail; body %s", readBody(t, resEquipForeign))
	}
	resEquipForeign.Body.Close()

	resProf := requestJSON(t, server, http.MethodGet, "/api/aerun/users/"+fixPlayerID, "", authHeaders(spectator))
	var prof map[string]any
	decodeJSON(t, resProf, &prof)
	eq, _ := prof["equipped_items"].([]any)
	if len(eq) != 1 {
		t.Fatalf("profile equipped_items = %v, want the ring", prof["equipped_items"])
	}

	resShow := requestJSON(t, server, http.MethodPost, "/api/aerun/me/economy/show-equipped",
		`{"show":true}`, withIdem(player, "inv4-show-equipped"))
	if resShow.StatusCode != http.StatusOK {
		t.Fatalf("show-equipped = %d, body %s", resShow.StatusCode, readBody(t, resShow))
	}
	resShow.Body.Close()
	if !showEquippedInPosts(app, fixPlayerID) {
		t.Fatal("show-equipped opt-in must persist")
	}

	goodID := seedItemGood(t, app, potionDef, 50)
	resSeed := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/grant",
		`{"user_id":"`+fixPlayerID+`","amount":500,"reason":"seed"}`, withIdem(root, "inv4-seed"))
	if resSeed.StatusCode != http.StatusOK {
		t.Fatalf("seed balance = %d, body %s", resSeed.StatusCode, readBody(t, resSeed))
	}
	resSeed.Body.Close()
	resBuy := requestJSON(t, server, http.MethodPost, "/api/aerun/shop/buy",
		`{"good_id":"`+goodID+`"}`, withIdem(player, "inv4-buy-potion"))
	if resBuy.StatusCode != http.StatusCreated {
		t.Fatalf("buy item good = %d, body %s", resBuy.StatusCode, readBody(t, resBuy))
	}
	resBuy.Body.Close()
	potion, _ = app.FindRecordById(economyItemsCollection, potion.Id)
	if potion.GetInt("quantity") != 2 {
		t.Fatalf("potion quantity after shop buy = %d, want 2 (1 kept + 1 bought)", potion.GetInt("quantity"))
	}
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 450 {
		t.Fatalf("balance after buy = %d, want 450", bal)
	}

	resTiers := requestJSON(t, server, http.MethodGet, "/api/aerun/economy/rarity-tiers", "", authHeaders(player))
	var tiers struct {
		Items []map[string]any `json:"items"`
	}
	decodeJSON(t, resTiers, &tiers)
	if len(tiers.Items) != 5 {
		t.Fatalf("rarity tiers = %d, want 5 seeded", len(tiers.Items))
	}
}
