package migrations

import (
	"testing"

	"github.com/pocketbase/pocketbase/tests"
)

// TestTopPageMigration pins migration 1801000000: the Top page seeds
// OFF, the general forum timezone lands in forum_settings (copied
// from the economy-era value on first add), and a re-apply never
// overwrites an admin's later choices.
func TestTopPageMigration(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()

	fs, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || fs == nil {
		t.Fatalf("forum_settings missing: %v", err)
	}
	if fs.GetBool("enable_top_page") {
		t.Fatal("enable_top_page must seed off on a fresh database")
	}
	if got := fs.GetString("forum_timezone"); got != "UTC" {
		t.Fatalf("forum_timezone seed = %q, want UTC (economy seed)", got)
	}

	// Admin choices survive a re-apply.
	fs.Set("enable_top_page", true)
	fs.Set("forum_timezone", "America/Toronto")
	if err := app.Save(fs); err != nil {
		t.Fatal(err)
	}
	if err := applyTopPageSchema(app); err != nil {
		t.Fatalf("idempotent re-apply: %v", err)
	}
	row, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || row == nil {
		t.Fatal(err)
	}
	if !row.GetBool("enable_top_page") || row.GetString("forum_timezone") != "America/Toronto" {
		t.Fatal("re-apply overwrote admin choices")
	}
}
