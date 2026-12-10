package migrations

import (
	"slices"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// TestDesignNavbarLogoFieldsSchema verifies the 1798400000 contract: both
// design-card collections carry the `navbar_logo` FileField, the
// `navbar_logo_url` reference and the `overwrite_navbar_logo` toggle, while
// the settings row (1798300000) keeps its logo columns and gains NO toggle —
// it has no surface to fall back to.
func TestDesignNavbarLogoFieldsSchema(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	if err := app.RunAllMigrations(); err != nil {
		t.Fatal(err)
	}

	for _, colName := range []string{"designs", defaultDesignsCollectionName} {
		col, err := app.FindCollectionByNameOrId(colName)
		if err != nil {
			t.Fatalf("%s collection missing: %v", colName, err)
		}

		field := col.Fields.GetByName("navbar_logo")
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

		urlField := col.Fields.GetByName("navbar_logo_url")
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

		toggle := col.Fields.GetByName("overwrite_navbar_logo")
		if toggle == nil {
			t.Fatalf("%s.overwrite_navbar_logo is missing", colName)
		}
		if _, ok := toggle.(*core.BoolField); !ok {
			t.Errorf("%s.overwrite_navbar_logo must be a BoolField, got %T", colName, toggle)
		}
	}

	settings, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	if settings.Fields.GetByName("overwrite_navbar_logo") != nil {
		t.Error("forum_settings.overwrite_navbar_logo must not exist: the settings row has no surface to fall back to")
	}
}

// TestDesignNavbarLogoFieldsApplyIsIdempotent runs the migration twice over
// the migrated schema: the second run must be a no-op that neither errors
// nor drops the fields — and the revert must remove exactly the three logo
// fields from both design collections (and leave the settings-row logo from
// 1798300000 alone).
func TestDesignNavbarLogoFieldsApplyIsIdempotent(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	if err := app.RunAllMigrations(); err != nil {
		t.Fatal(err)
	}

	if err := applyDesignNavbarLogoFields(app); err != nil {
		t.Fatalf("second applyDesignNavbarLogoFields failed: %v", err)
	}
	for _, colName := range []string{"designs", defaultDesignsCollectionName} {
		col, err := app.FindCollectionByNameOrId(colName)
		if err != nil {
			t.Fatal(err)
		}
		for _, name := range []string{"navbar_logo", "navbar_logo_url", "overwrite_navbar_logo"} {
			if col.Fields.GetByName(name) == nil {
				t.Errorf("second run dropped %s.%s", colName, name)
			}
		}
	}

	if err := revertDesignNavbarLogoFields(app); err != nil {
		t.Fatalf("revertDesignNavbarLogoFields failed: %v", err)
	}
	for _, colName := range []string{"designs", defaultDesignsCollectionName} {
		col, err := app.FindCollectionByNameOrId(colName)
		if err != nil {
			t.Fatal(err)
		}
		for _, name := range []string{"navbar_logo", "navbar_logo_url", "overwrite_navbar_logo"} {
			if col.Fields.GetByName(name) != nil {
				t.Errorf("revert left %s.%s behind", colName, name)
			}
		}
	}
	settings, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"navbar_logo", "navbar_logo_url"} {
		if settings.Fields.GetByName(name) == nil {
			t.Errorf("revert must not touch forum_settings.%s (owned by 1798300000)", name)
		}
	}

	// Re-apply after the revert: the fields come back, proving the
	// round-trip is clean.
	if err := applyDesignNavbarLogoFields(app); err != nil {
		t.Fatalf("re-apply after revert failed: %v", err)
	}
	col, err := app.FindCollectionByNameOrId("designs")
	if err != nil {
		t.Fatal(err)
	}
	if col.Fields.GetByName("navbar_logo") == nil || col.Fields.GetByName("navbar_logo_url") == nil || col.Fields.GetByName("overwrite_navbar_logo") == nil {
		t.Error("designs navbar logo fields missing after re-apply")
	}
}
