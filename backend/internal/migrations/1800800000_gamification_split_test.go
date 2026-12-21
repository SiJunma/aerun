package migrations

import (
	"slices"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// TestGamificationSplitMigration pins migration 1800800000: the
// enable_rewards seed preserving the pre-split visible state (live
// only when the economy master AND either sub-toggle were on; fresh
// install stays off; never re-seeded over an admin's later choice), the
// skipped_legs column, and the view_economy_logs strip from every role
// row and from the permissions dictionary.
func TestGamificationSplitMigration(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()

	// Fresh database: the sub-toggles seed on but the economy master
	// is off, so rewards were never live and must seed OFF — the
	// split does not opt a new forum into a system.
	fs, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || fs == nil {
		t.Fatalf("forum_settings missing: %v", err)
	}
	if fs.GetBool("enable_rewards") {
		t.Fatal("enable_rewards must seed off on a fresh database (economy master off)")
	}
	// The seed matrix below runs with the economy master on, as on a
	// forum where awards/inventory were actually live.
	fs.Set("enable_economy", true)
	if err := app.Save(fs); err != nil {
		t.Fatal(err)
	}
	grants, err := app.FindCollectionByNameOrId(economyRuleGrantsTable)
	if err != nil || grants == nil || grants.Fields.GetByName("skipped_legs") == nil {
		t.Fatal("economy_rule_grants.skipped_legs missing")
	}

	setSubToggles := func(awards, inventory bool) {
		row, err := app.FindRecordById(economySettingsTable, economySettingsID)
		if err != nil || row == nil {
			t.Fatalf("economy_settings missing: %v", err)
		}
		row.Set("enable_awards", awards)
		row.Set("enable_inventory", inventory)
		if err := app.Save(row); err != nil {
			t.Fatal(err)
		}
	}
	// Simulate the pre-split schema: drop the column, re-apply.
	dropRewardsColumn := func() {
		col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
		if err != nil {
			t.Fatal(err)
		}
		col.Fields.RemoveByName("enable_rewards")
		if err := app.Save(col); err != nil {
			t.Fatal(err)
		}
	}
	rewardsValue := func() bool {
		row, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
		if err != nil || row == nil {
			t.Fatalf("forum_settings missing: %v", err)
		}
		return row.GetBool("enable_rewards")
	}

	for _, tc := range []struct {
		name           string
		awards, invent bool
		want           bool
	}{
		{"both on", true, true, true},
		{"awards only", true, false, true},
		{"inventory only", false, true, true},
		{"both off", false, false, false},
	} {
		setSubToggles(tc.awards, tc.invent)
		dropRewardsColumn()
		if err := applyGamificationSplit(app); err != nil {
			t.Fatalf("%s: re-apply: %v", tc.name, err)
		}
		if got := rewardsValue(); got != tc.want {
			t.Errorf("%s: enable_rewards = %v, want %v", tc.name, got, tc.want)
		}
	}

	// Idempotent / no re-seed: an admin turned rewards on while both
	// sub-toggles are off; a re-run must not flip it back.
	setSubToggles(false, false)
	row, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil {
		t.Fatal(err)
	}
	row.Set("enable_rewards", true)
	if err := app.Save(row); err != nil {
		t.Fatal(err)
	}
	if err := applyGamificationSplit(app); err != nil {
		t.Fatalf("idempotent re-apply: %v", err)
	}
	if !rewardsValue() {
		t.Fatal("re-apply re-seeded enable_rewards over the admin's choice")
	}

	// Retired key: put it back into the dictionary and onto rows
	// (a custom role holding ONLY it, plus a system role), then the
	// migration must strip it everywhere without touching the pair.
	rolesCol, err := app.FindCollectionByNameOrId("roles")
	if err != nil {
		t.Fatal(err)
	}
	field, ok := rolesCol.Fields.GetByName("permissions").(*core.SelectField)
	if !ok {
		t.Fatal("roles.permissions is not a SelectField")
	}
	if slices.Contains(field.Values, retiredEconomyLogsKey) {
		t.Fatal("dictionary still carries view_economy_logs after the split")
	}
	field.Values = append(field.Values, retiredEconomyLogsKey)
	field.MaxSelect = len(field.Values)
	if err := app.Save(rolesCol); err != nil {
		t.Fatal(err)
	}
	custom := core.NewRecord(rolesCol)
	custom.Set("role_id", "logviewer")
	custom.Set("name", "Log viewer")
	custom.Set("rank", 10)
	custom.Set("is_system", false)
	custom.Set("permissions", []string{"view_forum", retiredEconomyLogsKey, "economy_grant"})
	if err := app.Save(custom); err != nil {
		t.Fatalf("create custom role: %v", err)
	}
	player, err := app.FindFirstRecordByData("roles", "role_id", "player")
	if err != nil || player == nil {
		t.Fatalf("player role missing: %v", err)
	}
	player.Set("permissions", append(player.GetStringSlice("permissions"), retiredEconomyLogsKey))
	if err := app.Save(player); err != nil {
		t.Fatal(err)
	}

	if err := applyGamificationSplit(app); err != nil {
		t.Fatalf("strip re-apply: %v", err)
	}
	roles, err := app.FindAllRecords("roles")
	if err != nil {
		t.Fatal(err)
	}
	for _, role := range roles {
		if slices.Contains(role.GetStringSlice("permissions"), retiredEconomyLogsKey) {
			t.Errorf("role %s still holds %s", role.GetString("role_id"), retiredEconomyLogsKey)
		}
	}
	custom, err = app.FindRecordById("roles", custom.Id)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(custom.GetStringSlice("permissions"), "economy_grant") {
		t.Errorf("custom role lost economy_grant in the strip: %v", custom.GetStringSlice("permissions"))
	}
	rolesCol, err = app.FindCollectionByNameOrId("roles")
	if err != nil {
		t.Fatal(err)
	}
	field, _ = rolesCol.Fields.GetByName("permissions").(*core.SelectField)
	if slices.Contains(field.Values, retiredEconomyLogsKey) {
		t.Fatal("dictionary still carries view_economy_logs after strip")
	}
	for _, want := range []string{"manage_economy", "economy_grant"} {
		if !slices.Contains(field.Values, want) {
			t.Errorf("dictionary lost %s", want)
		}
	}
}
