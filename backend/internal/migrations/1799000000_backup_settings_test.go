package migrations

import (
	"testing"

	"github.com/pocketbase/pocketbase/tests"
)

// TestBackupSettingsMigrationSeedsDefaults verifies the 1799000000
// fields land with the plan's defaults and that instance_id is stable
// across a re-run (minting a new identity would orphan every existing
// backup as "foreign").
func TestBackupSettingsMigrationSeedsDefaults(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()
	if err := app.RunAllMigrations(); err != nil {
		t.Fatal(err)
	}
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{
		"instance_id", "backup_retention_count", "auto_backup_enabled",
		"auto_backup_frequency", "auto_backup_interval_days", "auto_backup_time",
		"auto_backup_weekday", "auto_backup_timezone", "backup_last_run_at",
		"backup_last_run_status", "backup_last_run_error", "backup_last_success_at",
	} {
		if col.Fields.GetByName(name) == nil {
			t.Fatalf("field %s missing after migration", name)
		}
	}
	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		t.Fatalf("settings row missing: %v", err)
	}
	if record.GetString("instance_id") == "" {
		t.Fatal("instance_id must be seeded")
	}
	if record.GetInt("backup_retention_count") != 7 {
		t.Fatalf("retention seed = %d, want 7", record.GetInt("backup_retention_count"))
	}
	if record.GetString("auto_backup_frequency") != "daily" {
		t.Fatalf("frequency seed = %q", record.GetString("auto_backup_frequency"))
	}
	if record.GetString("auto_backup_time") != "03:00" {
		t.Fatalf("time seed = %q", record.GetString("auto_backup_time"))
	}
	if record.GetString("auto_backup_timezone") != "America/Toronto" {
		t.Fatalf("timezone seed = %q", record.GetString("auto_backup_timezone"))
	}
	if record.GetBool("auto_backup_enabled") {
		t.Fatal("auto-backup must default OFF")
	}
	firstID := record.GetString("instance_id")

	// Re-running the apply must keep the same identity and values.
	if err := applyBackupSettings(app); err != nil {
		t.Fatal(err)
	}
	again, _ := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if again.GetString("instance_id") != firstID {
		t.Fatalf("instance_id changed on re-run: %q -> %q", firstID, again.GetString("instance_id"))
	}
}
