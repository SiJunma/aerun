package migrations

import (
	"slices"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// TestNavbarLogoFieldsSchema verifies the 1798300000 contract on a fresh
// database: `forum_settings` carries the `navbar_logo` FileField and the
// `navbar_logo_url` reference. The design-card copies of the same fields
// (1798400000) are verified by TestDesignNavbarLogoFieldsSchema; this test
// only pins the settings-row shape and that the row carries no toggle.
func TestNavbarLogoFieldsSchema(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	if err := app.RunAllMigrations(); err != nil {
		t.Fatal(err)
	}

	for _, colName := range []string{forumSettingsCollectionName} {
		col, err := app.FindCollectionByNameOrId(colName)
		if err != nil {
			t.Fatalf("%s collection missing: %v", colName, err)
		}

		field := col.Fields.GetByName("navbar_logo")
		urlField := col.Fields.GetByName("navbar_logo_url")
		if col.Fields.GetByName("overwrite_navbar_logo") != nil {
			t.Errorf("%s must not carry overwrite_navbar_logo: the settings row has no surface to fall back to", colName)
		}

		if field == nil {
			t.Fatalf("%s.navbar_logo is missing", colName)
		}
		fileField, ok := field.(*core.FileField)
		if !ok {
			t.Fatalf("%s.navbar_logo must be a FileField, got %T", colName, field)
		}
		if fileField.MaxSelect != 1 {
			t.Errorf("%s.navbar_logo MaxSelect = %d, want 1", colName, fileField.MaxSelect)
		}
		if fileField.MaxSize != navbarLogoFileMaxSize {
			t.Errorf("%s.navbar_logo MaxSize = %d, want %d", colName, fileField.MaxSize, navbarLogoFileMaxSize)
		}
		for _, want := range []string{"image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"} {
			if !slices.Contains(fileField.MimeTypes, want) {
				t.Errorf("%s.navbar_logo MimeTypes must allow %s", colName, want)
			}
		}
		for _, banned := range []string{"image/x-icon", "image/vnd.microsoft.icon"} {
			if slices.Contains(fileField.MimeTypes, banned) {
				t.Errorf("%s.navbar_logo MimeTypes must not allow ICO (%s)", colName, banned)
			}
		}

		if urlField == nil {
			t.Fatalf("%s.navbar_logo_url is missing", colName)
		}
		textField, ok := urlField.(*core.TextField)
		if !ok {
			t.Fatalf("%s.navbar_logo_url must be a TextField, got %T", colName, urlField)
		}
		if textField.Max != 2048 {
			t.Errorf("%s.navbar_logo_url Max = %d, want 2048", colName, textField.Max)
		}
	}
}

// TestNavbarLogoFieldsApplyIsIdempotent runs the migration twice over the
// migrated schema: the second run must be a no-op that neither errors nor
// drops the fields — and the revert must remove exactly the logo fields.
func TestNavbarLogoFieldsApplyIsIdempotent(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	if err := app.RunAllMigrations(); err != nil {
		t.Fatal(err)
	}

	if err := applyNavbarLogoFields(app); err != nil {
		t.Fatalf("second applyNavbarLogoFields failed: %v", err)
	}
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"navbar_logo", "navbar_logo_url"} {
		if col.Fields.GetByName(name) == nil {
			t.Errorf("second run dropped forum_settings.%s", name)
		}
	}

	if err := revertNavbarLogoFields(app); err != nil {
		t.Fatalf("revertNavbarLogoFields failed: %v", err)
	}
	col, err = app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"navbar_logo", "navbar_logo_url"} {
		if col.Fields.GetByName(name) != nil {
			t.Errorf("revert left forum_settings.%s behind", name)
		}
	}

	// Re-apply after the revert: the fields come back, proving the
	// round-trip is clean.
	if err := applyNavbarLogoFields(app); err != nil {
		t.Fatalf("re-apply after revert failed: %v", err)
	}
	col, err = app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	if col.Fields.GetByName("navbar_logo") == nil || col.Fields.GetByName("navbar_logo_url") == nil {
		t.Error("forum_settings navbar logo fields missing after re-apply")
	}
}
