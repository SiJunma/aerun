package pocketbase

import (
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// Inventory split gate matrix (migration 1801800000): item inventory
// is its own system, separate from rewards (awards). Each half grants
// and reads while the other is off, and freezes while its own toggle
// is off — in both directions. The settings snapshot carries
// enableInventory beside enableRewards, and the narrow manage_economy
// toggles-only PATCH accepts it.

func setRewardsInventory(t *testing.T, app core.App, rewardsOn, inventoryOn bool) {
	t.Helper()
	fs, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || fs == nil {
		t.Fatalf("forum_settings missing: %v", err)
	}
	fs.Set("enable_rewards", rewardsOn)
	fs.Set("enable_inventory", inventoryOn)
	if err := app.Save(fs); err != nil {
		t.Fatalf("save forum_settings: %v", err)
	}
}

func TestInventorySplitGateMatrix(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	root, player := tokens["root"], tokens["player"]

	awardDef := seedAwardDef(t, app, "Split Award", true, false)
	itemDef := seedItemDef(t, app, "Split Charm", true, true, false, "hand")

	call := func(method, path, body string, headers map[string]string) (int, string) {
		res := requestJSON(t, server, method, path, body, headers)
		return res.StatusCode, readBody(t, res)
	}
	grantAward := func(key string) (int, string) {
		return call(http.MethodPost, "/api/aerun/admin/economy/awards/grant",
			`{"user_id":"`+fixPlayerID+`","award_def_id":"`+awardDef+`","reason":"split"}`,
			withIdem(root, key))
	}
	grantItem := func(key string) (int, string) {
		return call(http.MethodPost, "/api/aerun/admin/economy/items/grant",
			`{"user_id":"`+fixPlayerID+`","item_def_id":"`+itemDef+`","quantity":1}`,
			withIdem(root, key))
	}
	want := func(name string, got, wantCode int, body string) {
		t.Helper()
		if got != wantCode {
			t.Fatalf("%s = %d, want %d; body %s", name, got, wantCode, body)
		}
	}

	// Rewards ON, inventory OFF: awards grant, items refuse; the
	// inventory read answers disabled, the awards read stays live.
	setRewardsInventory(t, app, true, false)
	code, body := grantAward("inv-split-award-1")
	want("award grant with inventory off", code, http.StatusOK, body)
	code, body = grantItem("inv-split-item-1")
	want("item grant with inventory off", code, http.StatusForbidden, body)
	code, body = call(http.MethodGet, "/api/aerun/me/economy/inventory", "", authHeaders(player))
	want("my inventory with inventory off", code, http.StatusOK, body)
	if !strings.Contains(body, `"enabled":false`) {
		t.Fatalf("inventory read must answer enabled:false while off: %s", body)
	}
	code, body = call(http.MethodGet, "/api/aerun/settings", "", authHeaders(player))
	want("settings", code, http.StatusOK, body)
	if !strings.Contains(body, `"enableRewards":true`) || !strings.Contains(body, `"enableInventory":false`) {
		t.Fatalf("settings payload missing split toggles: %s", body)
	}
	// Admin item definitions stay configurable while the system is off.
	code, body = call(http.MethodGet, "/api/aerun/admin/economy/items", "", authHeaders(root))
	want("admin item defs with inventory off", code, http.StatusOK, body)

	// Rewards OFF, inventory ON: the mirror image.
	setRewardsInventory(t, app, false, true)
	code, body = grantItem("inv-split-item-2")
	want("item grant with rewards off", code, http.StatusOK, body)
	code, body = grantAward("inv-split-award-2")
	want("award grant with rewards off", code, http.StatusForbidden, body)
	code, body = call(http.MethodGet, "/api/aerun/me/economy/inventory", "", authHeaders(player))
	want("my inventory with rewards off", code, http.StatusOK, body)
	if !strings.Contains(body, `"enabled":true`) {
		t.Fatalf("inventory read must answer enabled:true while on: %s", body)
	}

	// The toggles-only settings PATCH carries enableInventory (root
	// here; the manage_economy narrow path shares the same allowlist).
	code, body = call(http.MethodPatch, "/api/aerun/admin/settings",
		`{"enableInventory":false}`, withIdem(root, "inv-split-patch-off"))
	want("patch enableInventory off", code, http.StatusOK, body)
	if loadEconomySettings(app).InventoryEnabled {
		t.Fatal("enableInventory PATCH did not turn the inventory off")
	}
	code, body = call(http.MethodPatch, "/api/aerun/admin/settings",
		`{"enableInventory":true}`, withIdem(root, "inv-split-patch-on"))
	want("patch enableInventory on", code, http.StatusOK, body)
	if !loadEconomySettings(app).InventoryEnabled {
		t.Fatal("enableInventory PATCH did not turn the inventory on")
	}
}
