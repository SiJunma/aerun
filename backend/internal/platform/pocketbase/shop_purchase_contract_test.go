package pocketbase

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

func TestShopPurchaseContract(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	friend, other := seedSecondPlayer(t, app)
	enableEconomy(t, app, 0)
	seedLockedProfileField(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()
	player := tokens["player"]
	const shop = "/api/aerun/shop"
	const orders = "/api/aerun/me/shop/orders"
	call := func(method, path, token, key, body string, want int) map[string]any {
		t.Helper()
		status, res := doJSON(t, ts.URL, method, path, token, key, body)
		id, _ := res["request_id"].(string)
		if status != want || want < 300 && id == "" {
			t.Fatalf("%s: %d %v", path, status, res)
		}
		return res
	}
	load := func(name string) map[string]any {
		raw, err := os.ReadFile("testdata/contracts/shop-" + name + ".json")
		if err != nil {
			t.Fatal(err)
		}
		return decodeAuthPayload(t, raw)
	}
	list, buy, history := load("list"), load("buy"), load("orders")
	for path, sample := range map[string]map[string]any{shop: list, orders: history} {
		if !reflect.DeepEqual(call("GET", path, player, "", "", 200)["items"], sample["empty"].(map[string]any)["items"]) {
			t.Fatal(path)
		}
	}
	good := seedShopGood(t, app, 100, 2, economyGoodProfileField)
	for name, token := range map[string]string{"guest": "", "player": player} {
		got := call("GET", shop, token, "", "", 200)["items"].([]any)[0].(map[string]any)
		want := list[name].(map[string]any)["items"].([]any)[0].(map[string]any)
		want["id"] = good
		for k, v := range want {
			if !reflect.DeepEqual(got[k], v) {
				t.Fatalf("%s: %s = %v", name, k, got[k])
			}
		}
		if _, ok := got["owned"]; ok != (name == "player") {
			t.Fatal("owned audience")
		}
	}
	call("POST", "/api/aerun/admin/economy/grant", tokens["root"], "shop-fund", `{"user_id":"`+fixPlayerID+`","amount":250,"reason":"seed"}`, 200)
	call("GET", orders, "", "", "", int(history["denied"].(map[string]any)["status"].(float64)))
	call("POST", shop+"/buy", "", "anon-buy", "{}", int(buy["denied"].(map[string]any)["status"].(float64)))
	check := func(got, want map[string]any) {
		t.Helper()
		for _, k := range []string{"id", "created", "ledger_id"} {
			if s, _ := got[k].(string); s == "" {
				t.Fatal(k, got)
			}
			want[k] = got[k]
		}
		want["good_id"] = good
		if want["buyer_id"] == "buyer" {
			want["buyer_id"] = fixPlayerID
		}
		want["recipient_id"] = map[string]string{"buyer": fixPlayerID, "friend": friend}[want["recipient_id"].(string)]
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("order = %v, want %v", got, want)
		}
	}
	for _, name := range []string{"self", "gift"} {
		sample := buy[name].(map[string]any)
		body := sample["body"].(map[string]any)
		body["good_id"] = good
		if body["recipient_id"] == "friend" {
			body["recipient_id"] = friend
		}
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		order := call("POST", shop+"/buy", player, "buy-"+name, string(raw), 201)["order"].(map[string]any)
		replay := call("POST", shop+"/buy", player, "buy-"+name, string(raw), 201)
		if !reflect.DeepEqual(replay["order"], order) {
			t.Fatal("different replay")
		}
		rows := call("GET", orders, player, "", "", 200)["items"].([]any)
		found := false
		for _, row := range rows {
			found = found || reflect.DeepEqual(order, row)
		}
		if !found {
			t.Fatal("order not in history")
		}
		check(order, sample["order"].(map[string]any))
	}
	received := call("GET", orders, other, "", "", 200)["items"].([]any)
	if len(received) != 1 {
		t.Fatal(received)
	}
	check(received[0].(map[string]any), history["received"].(map[string]any)["items"].([]any)[0].(map[string]any))
}
