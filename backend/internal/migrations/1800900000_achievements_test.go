package migrations

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// TestAchievementsMigration pins migration 1800900000: the
// enable_achievements toggle seeds OFF (opt-in, never on by upgrade),
// the three collections exist, the unlock unique index refuses a
// duplicate (user, def, level), and a re-apply neither re-seeds the
// toggle over an admin's choice nor disturbs the schema.
func TestAchievementsMigration(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()

	fs, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || fs == nil {
		t.Fatalf("forum_settings missing: %v", err)
	}
	if fs.GetBool("enable_achievements") {
		t.Fatal("enable_achievements must seed off on a fresh database")
	}
	for _, name := range []string{achievementCategoriesTable, achievementDefsTable, achievementUnlocksTable} {
		col, err := app.FindCollectionByNameOrId(name)
		if err != nil || col == nil {
			t.Fatalf("collection %s missing: %v", name, err)
		}
	}

	// Unique (user_id, def_id, level): the idempotency backbone.
	unlocks, err := app.FindCollectionByNameOrId(achievementUnlocksTable)
	if err != nil {
		t.Fatal(err)
	}
	mkUnlock := func(level int) *core.Record {
		row := core.NewRecord(unlocks)
		row.Set("user_id", "userachtest0001")
		row.Set("def_id", "defachtest00001")
		row.Set("level", level)
		row.Set("source", "claim")
		return row
	}
	if err := app.Save(mkUnlock(0)); err != nil {
		t.Fatalf("first unlock save: %v", err)
	}
	if err := app.Save(mkUnlock(0)); err == nil {
		t.Fatal("duplicate (user, def, level) unlock must be refused by the unique index")
	}
	if err := app.Save(mkUnlock(1)); err != nil {
		t.Fatalf("different level must save: %v", err)
	}

	// Idempotent re-apply: an admin turned achievements on; a re-run
	// must not flip it back or fail on existing collections.
	fs.Set("enable_achievements", true)
	if err := app.Save(fs); err != nil {
		t.Fatal(err)
	}
	if err := applyAchievementsSchema(app); err != nil {
		t.Fatalf("idempotent re-apply: %v", err)
	}
	row, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || row == nil || !row.GetBool("enable_achievements") {
		t.Fatal("re-apply re-seeded enable_achievements over the admin's choice")
	}
}
