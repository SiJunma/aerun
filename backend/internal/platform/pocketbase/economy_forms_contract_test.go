package pocketbase

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

// Compare both the command result and an independent list read with the same example.
func checkEconomyForm(t *testing.T, name, path, key string) {
	t.Helper()
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	srv := newTestServer(t, app)
	defer srv.Close()
	load := func(suffix string) map[string]json.RawMessage {
		raw, err := os.ReadFile("testdata/contracts/" + name + "-" + suffix + ".json")
		if err != nil {
			t.Fatal(err)
		}
		var data map[string]json.RawMessage
		if err = json.Unmarshal(raw, &data); err != nil {
			t.Fatal(err)
		}
		return data
	}
	command := func(part string) map[string]json.RawMessage {
		var example map[string]json.RawMessage
		if err := json.Unmarshal(load(part)[part], &example); err != nil {
			t.Fatal(err)
		}
		return example
	}
	list := load("list")
	call := func(method, url, actor, idem string, body json.RawMessage, want int) map[string]json.RawMessage {
		t.Helper()
		status, raw, _ := categoryCall(t, method, srv.URL+url, string(body), tokens[actor], idem)
		if status != want {
			t.Fatalf("%s %s: HTTP %d, want %d: %s", method, url, status, want, raw)
		}
		var res map[string]json.RawMessage
		if err := json.Unmarshal(raw, &res); err != nil {
			t.Fatal(err)
		}
		var rid string
		if want < 300 && (json.Unmarshal(res["request_id"], &rid) != nil || rid == "") {
			t.Fatal("missing request_id")
		}
		return res
	}
	if decodeAuthPayload(t, list["denied"])["status"] != float64(403) {
		t.Fatal("invalid denied status")
	}
	call("GET", path, "player", "", nil, 403)
	items := func(raw json.RawMessage) []json.RawMessage {
		var rows []json.RawMessage
		if json.Unmarshal(raw, &rows) != nil || rows == nil {
			t.Fatal("expected items array")
		}
		return rows
	}
	get := func() []json.RawMessage { return items(call("GET", path, "root", "", nil, 200)["items"]) }
	if len(get()) != 0 || !reflect.DeepEqual(decodeAuthPayload(t, list["empty"]), decodeAuthPayload(t, []byte(`{"items":[]}`))) {
		t.Fatal("expected empty admin list")
	}
	check := func(row, expected json.RawMessage) string {
		t.Helper()
		got, want := decodeAuthPayload(t, row), decodeAuthPayload(t, expected)
		id, _ := got["id"].(string)
		if id == "" {
			t.Fatal("empty id")
		}
		found := false
		for _, item := range get() {
			if reflect.DeepEqual(decodeAuthPayload(t, item), got) {
				found = true
			}
		}
		if !found {
			t.Fatal("GET differs from write")
		}
		for k, v := range want {
			switch k {
			case "id", "created":
				if value, _ := got[k].(string); value == "" {
					t.Fatalf("invalid %s", k)
				}
			default:
				if actual, ok := got[k]; !ok || !reflect.DeepEqual(actual, v) {
					t.Fatalf("%s = %#v, want %#v", k, actual, v)
				}
			}
		}
		return id
	}
	var saved struct{ Items []json.RawMessage }
	if json.Unmarshal(list["saved"], &saved) != nil || len(saved.Items) != 1 {
		t.Fatal("expected one example")
	}
	id := check(call("POST", path, "root", "form-create", command("create")["body"], 201)[key], saved.Items[0])
	patch := command("patch")
	if setup := patch["setup"]; name == "economy-rules" {
		id = check(call("POST", path, "root", "form-setup", setup, 201)[key], patch["original"])
	}
	url := path + "/" + id
	if check(call("PATCH", url, "root", "form-edit", patch["body"], 200)[key], patch["saved"]) != id {
		t.Fatal("changed id")
	}
	if name == "economy-rules" {
		if decodeAuthPayload(t, load("patch")["conflict"])["status"] != float64(409) {
			t.Fatal("invalid conflict status")
		}
		before := get()
		call("PATCH", url, "root", "form-stale", patch["body"], 409)
		after := get()
		if len(after) != len(before) {
			t.Fatal("conflict changed list length")
		}
		for i, row := range before {
			if !reflect.DeepEqual(decodeAuthPayload(t, row), decodeAuthPayload(t, after[i])) {
				t.Fatal("conflict changed the rule")
			}
		}
	}
}

func TestEconomyGoodsContract(t *testing.T) {
	kinds := []string{economyGoodProfileField, economyGoodItem, economyGoodAward, economyGoodNicknameColor, economyGoodMaskSlot, economyGoodNicknameToken, economyGoodStatusStyle}
	raw, err := os.ReadFile("testdata/contracts/economy-goods-create.json")
	var example struct{ Create struct{ Kinds []string } }
	if err != nil || json.Unmarshal(raw, &example) != nil || !reflect.DeepEqual(kinds, example.Create.Kinds) {
		t.Fatal("good kind catalog drift")
	}
	checkEconomyForm(t, "economy-goods", "/api/aerun/admin/shop/goods", "good")
}

func TestEconomyRulesContract(t *testing.T) {
	checkEconomyForm(t, "economy-rules", "/api/aerun/admin/economy/rules", "rule")
}

func TestEconomyAwardsContract(t *testing.T) {
	checkEconomyForm(t, "economy-awards", "/api/aerun/admin/economy/awards", "award_def")
}
