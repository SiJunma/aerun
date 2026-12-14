package migrations

import (
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// setLegacyFileValue writes a FileField value straight into its column,
// bypassing record validation. A FileField rejects a bare filename on save
// ("Invalid new files") because a plain string is only accepted when it was
// already the stored value — and seeding a real upload would test the
// uploader, not the rename. The migration only copies the stored string, so
// the column is exactly what the test needs to prove.
func setLegacyFileValue(t *testing.T, app core.App, collection, id, field, filename string) {
	t.Helper()
	if _, err := app.DB().NewQuery(
		"UPDATE `" + collection + "` SET `" + field + "` = {:file} WHERE `id` = {:id}",
	).Bind(dbx.Params{"file": filename, "id": id}).Execute(); err != nil {
		t.Fatalf("seed legacy %s.%s: %v", collection, field, err)
	}
}

// TestPlaceholderNoAvatarRenameCopiesValue re-creates the pre-rename state (a
// custom design, a seeded default design and the forum_settings singleton,
// each holding a stored deleted placeholder) and runs the migration, proving
// the values survive the rename under the no-avatar names instead of being
// dropped with the old columns — and that the old fields are gone after it.
func TestPlaceholderNoAvatarRenameCopiesValue(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	if err := app.RunAllMigrations(); err != nil {
		t.Fatal(err)
	}

	// Re-create the legacy schema on top of the migrated one.
	designsCol, err := app.FindCollectionByNameOrId("designs")
	if err != nil {
		t.Fatal(err)
	}
	designsCol.Fields.Add(&core.FileField{
		Name:      "placeholder_deleted",
		MaxSelect: 1,
		MaxSize:   identityPlaceholderFileMaxSize,
		MimeTypes: identityPlaceholderMimeTypes,
	})
	designsCol.Fields.Add(&core.TextField{Name: "placeholder_deleted_url", Max: 512})
	designsCol.Fields.Add(&core.BoolField{Name: "overwrite_placeholder_deleted"})
	if err := app.Save(designsCol); err != nil {
		t.Fatal(err)
	}
	design := core.NewRecord(designsCol)
	design.Set("name", "Rename Probe")
	design.Set("placeholder_deleted_url", "/api/files/designs/rename-probe/del.png")
	design.Set("overwrite_placeholder_deleted", true)
	if err := app.Save(design); err != nil {
		t.Fatalf("seed legacy design: %v", err)
	}
	setLegacyFileValue(t, app, "designs", design.Id, "placeholder_deleted", "del.png")

	defaultsCol, err := app.FindCollectionByNameOrId("default_designs")
	if err != nil {
		t.Fatal(err)
	}
	defaultsCol.Fields.Add(&core.FileField{
		Name:      "placeholder_deleted",
		MaxSelect: 1,
		MaxSize:   identityPlaceholderFileMaxSize,
		MimeTypes: identityPlaceholderMimeTypes,
	})
	defaultsCol.Fields.Add(&core.TextField{Name: "placeholder_deleted_url", Max: 512})
	defaultsCol.Fields.Add(&core.BoolField{Name: "overwrite_placeholder_deleted"})
	if err := app.Save(defaultsCol); err != nil {
		t.Fatal(err)
	}
	dark, err := app.FindFirstRecordByFilter(defaultsCol, "key = {:key}", dbx.Params{"key": "dark"})
	if err != nil || dark == nil {
		t.Fatalf("seeded dark card missing: %v", err)
	}
	dark.Set("placeholder_deleted_url", "/api/files/default_designs/dark-id/dark-del.png")
	dark.Set("overwrite_placeholder_deleted", true)
	if err := app.Save(dark); err != nil {
		t.Fatalf("seed legacy default design: %v", err)
	}
	setLegacyFileValue(t, app, "default_designs", dark.Id, "placeholder_deleted", "dark-del.png")

	settingsCol, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	settingsCol.Fields.Add(&core.FileField{
		Name:      "deleted_avatar",
		MaxSelect: 1,
		MaxSize:   identityPlaceholderFileMaxSize,
		MimeTypes: identityPlaceholderMimeTypes,
	})
	settingsCol.Fields.Add(&core.TextField{Name: "deleted_avatar_url", Max: 512})
	if err := app.Save(settingsCol); err != nil {
		t.Fatal(err)
	}
	row, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || row == nil {
		t.Fatalf("forum_settings row missing: %v", err)
	}
	row.Set("deleted_avatar_url", "/api/files/forum_settings/forumsettings01/noav.png")
	if err := app.Save(row); err != nil {
		t.Fatalf("seed legacy settings: %v", err)
	}
	setLegacyFileValue(t, app, forumSettingsCollectionName, forumSettingsID, "deleted_avatar", "noav.png")

	if err := applyPlaceholderNoAvatar(app); err != nil {
		t.Fatalf("applyPlaceholderNoAvatar failed: %v", err)
	}

	reloadedDesign, err := app.FindRecordById("designs", design.Id)
	if err != nil {
		t.Fatalf("reload design: %v", err)
	}
	if got := reloadedDesign.GetString("placeholder_no_avatar"); got != "del.png" {
		t.Fatalf("design placeholder_no_avatar = %q, want the copied file", got)
	}
	if got := reloadedDesign.GetString("placeholder_no_avatar_url"); got != "/api/files/designs/rename-probe/del.png" {
		t.Fatalf("design placeholder_no_avatar_url = %q, want the copied reference", got)
	}
	if !reloadedDesign.GetBool("overwrite_placeholder_no_avatar") {
		t.Fatal("design overwrite_placeholder_no_avatar must be true after the copy")
	}

	reloadedDark, err := app.FindRecordById("default_designs", dark.Id)
	if err != nil {
		t.Fatalf("reload dark card: %v", err)
	}
	if got := reloadedDark.GetString("placeholder_no_avatar"); got != "dark-del.png" {
		t.Fatalf("default design placeholder_no_avatar = %q, want the copied file", got)
	}
	if got := reloadedDark.GetString("placeholder_no_avatar_url"); got != "/api/files/default_designs/dark-id/dark-del.png" {
		t.Fatalf("default design placeholder_no_avatar_url = %q, want the copied reference", got)
	}
	if !reloadedDark.GetBool("overwrite_placeholder_no_avatar") {
		t.Fatal("default design overwrite_placeholder_no_avatar must be true after the copy")
	}

	reloadedRow, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil {
		t.Fatalf("reload settings: %v", err)
	}
	if got := reloadedRow.GetString("no_avatar"); got != "noav.png" {
		t.Fatalf("forum_settings no_avatar = %q, want the copied file", got)
	}
	if got := reloadedRow.GetString("no_avatar_url"); got != "/api/files/forum_settings/forumsettings01/noav.png" {
		t.Fatalf("forum_settings no_avatar_url = %q, want the copied reference", got)
	}

	for colName, oldNames := range map[string][]string{
		"designs":         {"placeholder_deleted", "placeholder_deleted_url", "overwrite_placeholder_deleted"},
		"default_designs": {"placeholder_deleted", "placeholder_deleted_url", "overwrite_placeholder_deleted"},
		"forum_settings":  {"deleted_avatar", "deleted_avatar_url"},
	} {
		after, err := app.FindCollectionByNameOrId(colName)
		if err != nil {
			t.Fatal(err)
		}
		for _, name := range oldNames {
			if after.Fields.GetByName(name) != nil {
				t.Errorf("%s.%s must be removed after the rename", colName, name)
			}
		}
	}

	// Second run: no-op, must not wipe the copied values — including one the
	// admin changed after the move.
	reloadedDesign.Set("placeholder_no_avatar_url", "/api/files/designs/rename-probe/edited.png")
	if err := app.Save(reloadedDesign); err != nil {
		t.Fatal(err)
	}
	if err := applyPlaceholderNoAvatar(app); err != nil {
		t.Fatalf("second applyPlaceholderNoAvatar failed: %v", err)
	}
	again, err := app.FindRecordById("designs", design.Id)
	if err != nil {
		t.Fatal(err)
	}
	if got := again.GetString("placeholder_no_avatar_url"); got != "/api/files/designs/rename-probe/edited.png" {
		t.Fatalf("second run changed placeholder_no_avatar_url to %q", got)
	}
	if got := again.GetString("placeholder_no_avatar"); got != "del.png" {
		t.Fatalf("second run changed placeholder_no_avatar to %q", got)
	}
}
