package pocketbase

import (
	"encoding/json"
	"fmt"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// Return the actual JSON so the same call can check write results and a later GET.
func economyRequest(t *testing.T, method, url, token, key, body string, want int) []byte {
	t.Helper()
	status, raw, _ := categoryCall(t, method, url, body, token, key)
	if status != want {
		t.Fatalf("%s %s: HTTP %d, want %d: %s", method, url, status, want, raw)
	}
	return raw
}

func TestShopDefinitionDelivery(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	enableEconomy(t, app, 0)
	api := server.URL + "/api/aerun"
	root, player := tokens["root"], tokens["player"]
	economyRequest(t, "POST", api+"/admin/economy/grant", root, "fund", fmt.Sprintf(`{"user_id":%q,"amount":10,"reason":"shop"}`, fixPlayerID), 200)
	raw, err := os.ReadFile("testdata/contracts/economy-delivery.json")
	if err != nil {
		t.Fatal(err)
	}
	var examples map[string]json.RawMessage
	if err := json.Unmarshal(raw, &examples); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct{ kind, def string }{
		{"item", `{"name":{"en":"Shield"},"enabled":true}`},
		{"award", `{"title":{"en":"Winner"},"enabled":true}`},
	} {
		t.Run(c.kind, func(t *testing.T) {
			kind := c.kind
			var defs map[string]json.RawMessage
			res := economyRequest(t, "POST", api+"/admin/economy/"+kind+"s", root, "def-"+kind, c.def, 201)
			if err := json.Unmarshal(res, &defs); err != nil {
				t.Fatal(err)
			}
			defID, _ := decodeAuthPayload(t, defs[kind+"_def"])["id"].(string)
			if defID == "" {
				t.Fatal("missing definition")
			}
			// JSON from the JS form/transport test, with only the generated ID substituted.
			body := strings.Replace(string(examples[kind]), kind+"-example", defID, 1)
			res = economyRequest(t, "POST", api+"/admin/shop/goods", root, "good-"+kind, body, 201)
			var created struct{ Good struct{ ID string } }
			if err := json.Unmarshal(res, &created); err != nil {
				t.Fatal(err)
			}
			id := created.Good.ID
			row, err := app.FindRecordById(economyGoodsCollection, id)
			if err != nil || row.GetString(kind+"_def_id") != defID {
				t.Fatalf("definition not saved: %s", res)
			}
			if !strings.Contains(string(economyRequest(t, "GET", api+"/shop", player, "", "", 200)), id) {
				t.Fatal("missing from shop")
			}
			economyRequest(t, "POST", api+"/shop/buy", player, "buy-"+kind, fmt.Sprintf(`{"good_id":%q}`, id), 201)
			if kind == "item" {
				items := ownedItems(t, app, fixPlayerID)
				if len(items) != 1 || items[0].GetString("item_def_id") != defID {
					t.Fatal("wrong inventory delivery")
				}
			} else if len(activeAwards(t, app, fixPlayerID, defID)) != 1 {
				t.Fatal("missing award delivery")
			}
		})
	}
}

func TestShopBrokenDefinition(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	enableEconomy(t, app, 0)
	url := server.URL + "/api/aerun/admin/shop/goods"
	root, player := tokens["root"], tokens["player"]
	item := seedItemDef(t, app, "Shield", false, false, false, "")
	award := seedAwardDef(t, app, "Winner", false, false)
	for _, c := range []struct{ kind, collection, id, wrong string }{
		{"item", economyItemDefsCollection, item, award},
		{"award", economyAwardDefsCollection, award, item},
	} {
		t.Run(c.kind, func(t *testing.T) {
			kind := c.kind
			field := kind + "_def_id"
			id := seedShopGood(t, app, 6, 7, kind)
			path := url + "/" + id
			checkHidden := func() {
				t.Helper()
				var list struct {
					Items []struct {
						ID          string
						Unavailable bool `json:"definition_unavailable"`
					}
				}
				raw := economyRequest(t, "GET", url, root, "", "", 200)
				if err := json.Unmarshal(raw, &list); err != nil {
					t.Fatal(err)
				}
				found := false
				for _, row := range list.Items {
					if row.ID == id && row.Unavailable {
						found = true
					}
				}
				if !found {
					t.Error("missing admin warning")
				}
				if strings.Contains(string(economyRequest(t, "GET", server.URL+"/api/aerun/shop", player, "", "", 200)), id) {
					t.Error("broken good in shop")
				}
			}
			checkHidden()
			for i, bad := range []string{"", "   ", "gone", c.wrong} {
				body := fmt.Sprintf(`{"kind":%q,"%s":%q,"title":{"en":"Bad"}}`, kind, field, bad)
				raw := economyRequest(t, "POST", url, root, fmt.Sprintf("invalid-%s-%d", kind, i), body, 400)
				if !strings.Contains(strings.ToLower(string(raw)), field) {
					t.Fatalf("missing reference error: %s", raw)
				}
				economyRequest(t, "PATCH", path, root, fmt.Sprintf("invalid-edit-%s-%d", kind, i), body, 400)
			}
			def, err := app.FindRecordById(c.collection, c.id)
			if err != nil {
				t.Fatal(err)
			}
			setEnabled := func(value bool) {
				def.Set("enabled", value)
				if err := app.Save(def); err != nil {
					t.Fatal(err)
				}
			}
			repair := fmt.Sprintf(`{"%s":%q}`, field, c.id)
			setEnabled(false)
			economyRequest(t, "POST", url, root, "disabled-"+kind, fmt.Sprintf(`{"kind":%q,"%s":%q}`, kind, field, c.id), 400)
			economyRequest(t, "PATCH", path, root, "disabled-edit-"+kind, repair, 400)
			setEnabled(true)
			economyRequest(t, "PATCH", path, root, "repair-"+kind, repair, 200)
			row, err := app.FindRecordById(economyGoodsCollection, id)
			if err != nil || row.GetString(field) != c.id || row.GetInt("price") != 6 || row.GetInt("stock") != 7 || row.GetInt("sellback_price") != 3 || !row.GetBool("enabled") {
				t.Fatal("repair changed unrelated fields")
			}
			if !strings.Contains(string(economyRequest(t, "GET", server.URL+"/api/aerun/shop", player, "", "", 200)), id) {
				t.Fatal("repaired good still hidden")
			}
			economyRequest(t, "PATCH", path, root, "stale-"+kind, repair, 409)
			setEnabled(false)
			checkHidden()
		})
	}
}

func TestAwardActivityPatch(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	second := createTestUser(t, app, "adminsecond0001", "second@example.com", "SecondAdmin", auth.RoleAdmin, auth.StatusActive)
	server := newTestServer(t, app)
	defer server.Close()
	id := seedAwardDef(t, app, "Original", false, false)
	list := server.URL + "/api/aerun/admin/economy/awards"
	path := list + "/" + id
	read := func() json.RawMessage {
		var res struct{ Items []json.RawMessage }
		if err := json.Unmarshal(economyRequest(t, "GET", list, second, "", "", 200), &res); err != nil || len(res.Items) != 1 {
			t.Fatal("missing award")
		}
		return res.Items[0]
	}
	stale := decodeAuthPayload(t, read())
	change := `{"title":{"en":"Changed"},"secret":true,"leveled":true,"levels":[{"level":2,"title":{"en":"Next"}}],"enabled":true,"sort_order":7}`
	renamed := economyRequest(t, "PATCH", path, tokens["root"], "rename", change, 200)
	var edit struct {
		Award json.RawMessage `json:"award_def"`
	}
	if err := json.Unmarshal(renamed, &edit); err != nil {
		t.Fatal(err)
	}
	expected := decodeAuthPayload(t, edit.Award)
	if reflect.DeepEqual(expected, stale) {
		t.Fatal("edit did not take effect")
	}
	// Admin two still has the original list. Only the new flag goes over the wire.
	old := stale["enabled"].(bool)
	for _, value := range []bool{!old, old} {
		expected["enabled"] = value
		raw := economyRequest(t, "PATCH", path, second, fmt.Sprintf("toggle-%t", value), fmt.Sprintf(`{"enabled":%t}`, value), 200)
		var result struct {
			Award json.RawMessage `json:"award_def"`
		}
		if err := json.Unmarshal(raw, &result); err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(expected, decodeAuthPayload(t, result.Award)) || !reflect.DeepEqual(expected, decodeAuthPayload(t, read())) {
			t.Fatal("toggle overwrote current definition")
		}
	}
	for i, bad := range []string{`{}`, `{"enabled":null}`, `{"enabled":"false"}`, `{"enabled":true,"sort_order":3}`} {
		economyRequest(t, "PATCH", path, second, fmt.Sprintf("bad-toggle-%d", i), bad, 400)
	}
}
