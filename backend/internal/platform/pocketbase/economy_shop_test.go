package pocketbase

import (
	"net/http"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// Phase 3 invariants (CONCEPT_ECONOMY.md §6): purchase is atomic
// (debit + delivery + journal), stock/limits cannot be oversold,
// parallel buys cannot double-spend, gifts notify the recipient,
// refunds revoke the delivery, and a shop value cannot be worn without
// ownership (entitlement server validation).

func seedShopGood(t *testing.T, app core.App, price, stock int, kind string) string {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(economyGoodsCollection)
	if err != nil {
		t.Fatalf("goods collection: %v", err)
	}
	row := core.NewRecord(col)
	row.Set("title", map[string]any{"en": "Frame", "ru": "Рамка"})
	row.Set("price", price)
	row.Set("stock", stock)
	row.Set("unlimited_stock", stock < 0)
	row.Set("kind", kind)
	row.Set("enabled", true)
	row.Set("profile_field_key", "frame")
	row.Set("profile_field_value", "gold-frame")
	row.Set("sellback_price", price/2)
	if err := app.Save(row); err != nil {
		t.Fatalf("save good: %v", err)
	}
	return row.Id
}

func seedLockedProfileField(t *testing.T, app core.App) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(profileFieldDefinitionsCollection)
	if err != nil {
		t.Fatalf("profile fields collection: %v", err)
	}
	row := core.NewRecord(col)
	row.Set("key", "frame")
	row.Set("label", map[string]any{"en": "Frame", "ru": "Рамка"})
	row.Set("type", "text")
	row.Set("max_length", 64)
	row.Set("is_active", true)
	row.Set("show_in_profile", true)
	row.Set("show_in_posts", true)
	row.Set("visibility", "all")
	row.Set("owner_can_edit", false)
	if err := app.Save(row); err != nil {
		t.Fatalf("save profile field def: %v", err)
	}
}

func TestEconomyShopPhase3(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)
	seedLockedProfileField(t, app)

	root, player := tokens["root"], tokens["player"]
	goodID := seedShopGood(t, app, 100, 2, economyGoodProfileField)

	res := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/grant",
		`{"user_id":"`+fixPlayerID+`","amount":250,"reason":"seed"}`, withIdem(root, "eco3-seed"))
	if res.StatusCode != http.StatusOK {
		t.Fatalf("seed = %d, body %s", res.StatusCode, readBody(t, res))
	}
	res.Body.Close()

	resBuy := requestJSON(t, server, http.MethodPost, "/api/aerun/shop/buy",
		`{"good_id":"`+goodID+`"}`, withIdem(player, "eco3-buy-1"))
	if resBuy.StatusCode != http.StatusCreated {
		t.Fatalf("buy = %d, body %s", resBuy.StatusCode, readBody(t, resBuy))
	}
	var buyResp struct {
		Order struct {
			ID string `json:"id"`
		} `json:"order"`
	}
	decodeJSON(t, resBuy, &buyResp)
	orderID := buyResp.Order.ID
	if orderID == "" {
		t.Fatal("order id missing")
	}
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 150 {
		t.Fatalf("balance after buy = %d, want 150", bal)
	}
	if !hasActiveEntitlement(app, fixPlayerID, economyGoodProfileField, "frame") {
		t.Fatal("entitlement was not granted")
	}
	defs := loadProfileFieldDefinitions(app)
	values := profileFieldValuesForUser(app, fixPlayerID, defs)
	found := ""
	for _, def := range defs {
		if def.Key == "frame" {
			found = values[def.ID]
		}
	}
	if found != "gold-frame" {
		t.Fatalf("worn profile field value = %q, want gold-frame", found)
	}

	resReplay := requestJSON(t, server, http.MethodPost, "/api/aerun/shop/buy",
		`{"good_id":"`+goodID+`"}`, withIdem(player, "eco3-buy-1"))
	if resReplay.StatusCode != http.StatusOK && resReplay.StatusCode != http.StatusCreated {
		t.Fatalf("replay = %d, body %s", resReplay.StatusCode, readBody(t, resReplay))
	}
	resReplay.Body.Close()
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 150 {
		t.Fatalf("balance after replay = %d, want unchanged 150", bal)
	}

	resWearBad := requestJSON(t, server, http.MethodPost, "/api/aerun/me/economy/wear",
		`{"field_key":"frame","value":"forged-value"}`, withIdem(player, "eco3-wear-bad"))
	if resWearBad.StatusCode == http.StatusOK {
		t.Fatalf("forged wear must fail; body %s", readBody(t, resWearBad))
	}
	resWearBad.Body.Close()

	resSell := requestJSON(t, server, http.MethodPost, "/api/aerun/shop/sell-back",
		`{"order_id":"`+orderID+`"}`, withIdem(player, "eco3-sellback-1"))
	if resSell.StatusCode != http.StatusOK {
		t.Fatalf("sell-back = %d, body %s", resSell.StatusCode, readBody(t, resSell))
	}
	resSell.Body.Close()
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 200 {
		t.Fatalf("balance after sell-back = %d, want 200 (150 + 50)", bal)
	}
	if hasActiveEntitlement(app, fixPlayerID, economyGoodProfileField, "frame") {
		t.Fatal("entitlement must be revoked after sell-back")
	}

	for i := 0; i < 2; i++ {
		r := requestJSON(t, server, http.MethodPost, "/api/aerun/shop/buy",
			`{"good_id":"`+goodID+`"}`, withIdem(player, "eco3-buy-more-"+string(rune('a'+i))))
		if r.StatusCode != http.StatusCreated {
			t.Fatalf("buy %d = %d, body %s", i, r.StatusCode, readBody(t, r))
		}
		r.Body.Close()
	}
	resOut := requestJSON(t, server, http.MethodPost, "/api/aerun/shop/buy",
		`{"good_id":"`+goodID+`"}`, withIdem(player, "eco3-buy-out"))
	if resOut.StatusCode == http.StatusCreated {
		t.Fatalf("buy past stock must fail; body %s", readBody(t, resOut))
	}
	resOut.Body.Close()
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 0 {
		t.Fatalf("balance after stock drain = %d, want 0 (200 − 2×100)", bal)
	}
}

func TestAnonymousGiftOrders(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	recipient, other := seedSecondPlayer(t, app)
	enableEconomy(t, app, 0)
	seedLockedProfileField(t, app)
	good := seedShopGood(t, app, 100, 2, economyGoodProfileField)
	ts := newTestServer(t, app)
	defer ts.Close()
	if code, resp := doJSON(t, ts.URL, "POST", "/api/aerun/admin/economy/grant", tokens["root"], "fund", `{"user_id":"`+fixPlayerID+`","amount":250,"reason":"seed"}`); code != 200 {
		t.Fatal(code, resp)
	}
	code, resp := doJSON(t, ts.URL, "POST", "/api/aerun/shop/buy", tokens["player"], "gift", `{"good_id":"`+good+`","recipient_id":"`+recipient+`","anonymous":true}`)
	if code != 201 {
		t.Fatal(code, resp)
	}
	for _, tc := range []struct {
		token string
		want  any
		count int
	}{{tokens["player"], fixPlayerID, 1}, {other, nil, 1}, {tokens["root"], nil, 0}} {
		code, resp := doJSON(t, ts.URL, "GET", "/api/aerun/me/shop/orders", tc.token, "", "")
		items, _ := resp["items"].([]any)
		if code != 200 || len(items) != tc.count || tc.count == 1 && items[0].(map[string]any)["buyer_id"] != tc.want {
			t.Errorf("want %d orders, buyer %v, got %d %v", tc.count, tc.want, code, resp)
		}
	}
	orderID := resp["order"].(map[string]any)["id"].(string)
	code, resp = doJSON(t, ts.URL, "POST", "/api/aerun/shop/sell-back", other, "sell-gift", `{"order_id":"`+orderID+`"}`)
	if code != 200 || resp["order"].(map[string]any)["buyer_id"] != nil {
		t.Errorf("sell-back exposed buyer: %d %v", code, resp)
	}
}

func TestShopDeliveryOriginAndGuestRestock(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	enableEconomy(t, app, 0)
	catCol, _ := app.FindCollectionByNameOrId(economyCategoriesCollection)
	cat := core.NewRecord(catCol)
	cat.Set("slug", "vendor")
	cat.Set("beneficiary_id", fixModeratorID)
	if err := app.Save(cat); err != nil {
		t.Fatal(err)
	}
	item := seedItemDef(t, app, "Shield", false, true, false, "")
	goodID := seedItemGood(t, app, item, 20)
	good, _ := app.FindRecordById(economyGoodsCollection, goodID)
	good.Set("category_id", cat.Id)
	good.Set("unlimited_stock", false)
	good.Set("stock", 0)
	good.Set("restock_amount", 3)
	good.Set("restock_interval_hours", 24)
	if err := app.Save(good); err != nil {
		t.Fatal(err)
	}
	for _, token := range []string{"", tokens["player"]} {
		st, body := doJSON(t, server.URL, "GET", "/api/aerun/shop", token, "", "")
		if st != 200 || len(body["items"].([]any)) == 0 || body["items"].([]any)[0].(map[string]any)["stock"] != float64(3) {
			t.Fatalf("catalog %d %v", st, body)
		}
		row, _ := app.FindRecordById(economyGoodsCollection, goodID)
		if row.GetInt("stock") != 0 || !row.GetDateTime("last_restocked_at").IsZero() {
			t.Error("read persisted restock")
		}
	}
	st, body := doJSON(t, server.URL, "POST", "/api/aerun/admin/economy/grant", tokens["root"], "shop-seed-test", `{"user_id":"`+fixPlayerID+`","amount":100,"reason":"seed"}`)
	if st != 200 {
		t.Fatalf("seed %v", body)
	}
	buy := func(key string) string {
		st, result := doJSON(t, server.URL, "POST", "/api/aerun/shop/buy", tokens["player"], key, `{"good_id":"`+goodID+`"}`)
		if st != 201 {
			t.Fatalf("buy %d %v", st, result)
		}
		return result["order"].(map[string]any)["id"].(string)
	}
	first := buy("sale-one")
	second := buy("sale-two")
	good, _ = app.FindRecordById(economyGoodsCollection, goodID)
	if good.GetInt("stock") != 1 {
		t.Errorf("stock %d", good.GetInt("stock"))
	}
	cat.Set("beneficiary_id", "")
	if err := app.Save(cat); err != nil {
		t.Fatal(err)
	}
	good.Set("kind", economyGoodNicknameToken)
	if err := app.Save(good); err != nil {
		t.Fatal(err)
	}
	refund := func(id string) int {
		st, _ := doJSON(t, server.URL, "POST", "/api/aerun/admin/shop/orders/"+id+"/refund", tokens["root"], "undo-"+id, `{"reason":"wrong size"}`)
		return st
	}
	// A delivery without the matching original ledger must fail closed.
	ord, err := app.FindRecordById(economyOrdersCollection, first)
	if err != nil {
		t.Fatal(err)
	}
	ledgerID := ord.GetString("ledger_id")
	payoutSQL(t, app, "UPDATE economy_ledger SET status='reversed' WHERE id='"+ledgerID+"'")
	st, _ = doJSON(t, server.URL, "POST", "/api/aerun/admin/shop/orders/"+first+"/refund", tokens["root"], "already-undone", `{"reason":"check double reversal"}`)
	if st != 409 {
		t.Errorf("refunded an already reversed payment: %d", st)
	}
	payoutSQL(t, app, "UPDATE economy_ledger SET status='completed' WHERE id='"+ledgerID+"'")
	if st := refund(first); st != 200 {
		t.Errorf("refund %d", st)
	}
	if bal, _ := economyBalanceOf(t, app, fixModeratorID); bal != 20 {
		t.Errorf("seller balance %d", bal)
	}
	if items := ownedItems(t, app, fixPlayerID); len(items) != 1 || items[0].GetString("origin_id") != second {
		t.Errorf("wrong instance revoked: %d", len(items))
	}
	payoutSQL(t, app, "UPDATE economy_items SET destroyed=1 WHERE origin_id='"+second+"'")
	if st := refund(second); st != 409 {
		t.Errorf("refund without original item: %d", st)
	}
	if bal, earned := economyBalanceOf(t, app, fixPlayerID); bal != 80 || earned != 100 {
		t.Errorf("buyer wallet %d/%d", bal, earned)
	}
}
