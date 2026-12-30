package migrations

import "testing"

// TestInventorySplitMigration pins migration 1801800000: the
// enable_inventory seed copies enable_rewards on first creation (a
// live inventory stays live, an off one stays off, fresh installs
// included) and never re-seeds over an admin's later choice.
func TestInventorySplitMigration(t *testing.T) {
	app := testDB.NewApp(t)
	defer app.Cleanup()

	setRewards := func(on bool) {
		row, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
		if err != nil || row == nil {
			t.Fatalf("forum_settings missing: %v", err)
		}
		row.Set("enable_rewards", on)
		if err := app.Save(row); err != nil {
			t.Fatal(err)
		}
	}
	inventoryValue := func() bool {
		row, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
		if err != nil || row == nil {
			t.Fatalf("forum_settings missing: %v", err)
		}
		return row.GetBool("enable_inventory")
	}
	// Simulate the pre-split schema: drop the column, re-apply.
	dropInventoryColumn := func() {
		col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
		if err != nil {
			t.Fatal(err)
		}
		col.Fields.RemoveByName("enable_inventory")
		if err := app.Save(col); err != nil {
			t.Fatal(err)
		}
	}

	// Fresh database: rewards seed off, so the inventory must too.
	if inventoryValue() {
		t.Fatal("enable_inventory must seed off on a fresh database (rewards off)")
	}

	for _, tc := range []struct {
		name    string
		rewards bool
		want    bool
	}{
		{"rewards on keeps inventory", true, true},
		{"rewards off keeps inventory off", false, false},
	} {
		setRewards(tc.rewards)
		dropInventoryColumn()
		if err := applyInventorySplit(app); err != nil {
			t.Fatalf("%s: re-apply: %v", tc.name, err)
		}
		if got := inventoryValue(); got != tc.want {
			t.Errorf("%s: enable_inventory = %v, want %v", tc.name, got, tc.want)
		}
	}

	// Idempotent / no re-seed: rewards on, admin turned the inventory
	// off on purpose; a re-run must not flip it back.
	setRewards(true)
	row, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil {
		t.Fatal(err)
	}
	row.Set("enable_inventory", false)
	if err := app.Save(row); err != nil {
		t.Fatal(err)
	}
	if err := applyInventorySplit(app); err != nil {
		t.Fatalf("idempotent re-apply: %v", err)
	}
	if inventoryValue() {
		t.Fatal("re-apply re-seeded enable_inventory over the admin's choice")
	}
}
