package migrations

import (
	"testing"

	"github.com/pocketbase/pocketbase/tests"
)

// TestForumAssetsSchema verifies the 1796094907 contract on a fresh
// database: forum_assets exists server-only with the upload fields
// (name/file/url/size_bytes/created_at/updated_at) and no browser rules.
func TestForumAssetsSchema(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	if err := app.RunAllMigrations(); err != nil {
		t.Fatal(err)
	}

	col, err := app.FindCollectionByNameOrId("forum_assets")
	if err != nil {
		t.Fatalf("forum_assets collection missing: %v", err)
	}
	for _, name := range []string{
		"name", "file", "url", "size_bytes", "created_at", "updated_at",
	} {
		if col.Fields.GetByName(name) == nil {
			t.Errorf("forum_assets.%s is missing", name)
		}
	}
	for _, rule := range []*string{col.ListRule, col.ViewRule, col.CreateRule, col.UpdateRule, col.DeleteRule} {
		if rule != nil {
			t.Error("forum_assets must be server-only (nil browser rules)")
		}
	}

	fileField := col.Fields.GetByName("file")
	if fileField == nil {
		t.Fatal("forum_assets.file is missing")
	}
}
