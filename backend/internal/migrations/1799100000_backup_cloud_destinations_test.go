package migrations

import (
	"testing"

	"github.com/pocketbase/pocketbase/tests"
)

// TestBackupCloudDestinationsMigration verifies the phase-6 schema:
// the destinations collection exists server-only (nil browser rules),
// carries the fields the uploader uses, and the passphrase column lands
// on forum_settings without disturbing existing backup defaults.
func TestBackupCloudDestinationsMigration(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()
	if err := app.RunAllMigrations(); err != nil {
		t.Fatal(err)
	}
	col, err := app.FindCollectionByNameOrId(backupCloudDestinationsCollectionName)
	if err != nil {
		t.Fatalf("destinations collection missing: %v", err)
	}
	if col.ListRule != nil || col.ViewRule != nil || col.CreateRule != nil || col.UpdateRule != nil || col.DeleteRule != nil {
		t.Fatal("destinations must be server-only (nil browser rules)")
	}
	for _, name := range []string{
		"provider", "enabled", "label", "endpoint", "bucket", "prefix",
		"region", "access_key_id", "secret_access_key", "client_id",
		"client_secret", "refresh_token", "oauth_state", "folder_id",
		"folder_path", "last_status", "last_error", "last_attempt_at",
		"last_success_at", "last_backup_name", "last_size_bytes",
	} {
		if col.Fields.GetByName(name) == nil {
			t.Fatalf("field %s missing after migration", name)
		}
	}
	settings, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	if settings.Fields.GetByName("backup_cloud_encryption_passphrase") == nil {
		t.Fatal("passphrase field missing on forum_settings")
	}
	rec, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || rec == nil {
		t.Fatalf("settings row missing: %v", err)
	}
	if rec.GetString("backup_cloud_encryption_passphrase") != "" {
		t.Fatal("passphrase must start empty (operator sets it in the panel)")
	}
	if rec.GetInt("backup_retention_count") != 7 {
		t.Fatal("earlier backup defaults must survive the new migration")
	}
}
