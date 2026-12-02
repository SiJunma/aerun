package migrations

import (
	"slices"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// TestSpinnerFieldsSchema verifies the 1796300001 contract on a fresh
// database: forum_settings, designs and default_designs all carry the
// `spinner` FileField and the `spinner_url` reference, and the two design
// collections carry the `overwrite_spinner` toggle the settings row does
// not need.
func TestSpinnerFieldsSchema(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	if err := app.RunAllMigrations(); err != nil {
		t.Fatal(err)
	}

	for _, colName := range []string{forumSettingsCollectionName, "designs", defaultDesignsCollectionName} {
		col, err := app.FindCollectionByNameOrId(colName)
		if err != nil {
			t.Fatalf("%s collection missing: %v", colName, err)
		}

		field := col.Fields.GetByName("spinner")
		if field == nil {
			t.Errorf("%s.spinner is missing", colName)
		} else if fileField, ok := field.(*core.FileField); !ok {
			t.Errorf("%s.spinner must be a FileField, got %T", colName, field)
		} else {
			if fileField.MaxSelect != 1 {
				t.Errorf("%s.spinner MaxSelect = %d, want 1", colName, fileField.MaxSelect)
			}
			if fileField.MaxSize != spinnerFileMaxSize {
				t.Errorf("%s.spinner MaxSize = %d, want %d", colName, fileField.MaxSize, spinnerFileMaxSize)
			}
			for _, want := range []string{"image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"} {
				if !slices.Contains(fileField.MimeTypes, want) {
					t.Errorf("%s.spinner MimeTypes must allow %s", colName, want)
				}
			}
			for _, banned := range []string{"image/x-icon", "image/vnd.microsoft.icon"} {
				if slices.Contains(fileField.MimeTypes, banned) {
					t.Errorf("%s.spinner MimeTypes must not allow ICO (%s)", colName, banned)
				}
			}
		}

		urlField := col.Fields.GetByName("spinner_url")
		if urlField == nil {
			t.Errorf("%s.spinner_url is missing", colName)
		} else if textField, ok := urlField.(*core.TextField); !ok {
			t.Errorf("%s.spinner_url must be a TextField, got %T", colName, urlField)
		} else if textField.Max != 2048 {
			t.Errorf("%s.spinner_url Max = %d, want 2048", colName, textField.Max)
		}

		toggle := col.Fields.GetByName("overwrite_spinner")
		if colName == forumSettingsCollectionName {
			if toggle != nil {
				t.Error("forum_settings.overwrite_spinner must not exist: the settings row has no surface to fall back to")
			}
			continue
		}
		if toggle == nil {
			t.Errorf("%s.overwrite_spinner is missing", colName)
		} else if _, ok := toggle.(*core.BoolField); !ok {
			t.Errorf("%s.overwrite_spinner must be a BoolField, got %T", colName, toggle)
		}
	}
}

// TestSpinnerFieldsApplyIsIdempotent runs the migration twice over the
// migrated schema: the second run must be a no-op that neither errors nor
// drops the fields — and the revert must remove exactly the spinner fields.
func TestSpinnerFieldsApplyIsIdempotent(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	if err := app.RunAllMigrations(); err != nil {
		t.Fatal(err)
	}

	if err := applySpinnerFields(app); err != nil {
		t.Fatalf("second applySpinnerFields failed: %v", err)
	}
	for _, colName := range []string{forumSettingsCollectionName, "designs", defaultDesignsCollectionName} {
		col, err := app.FindCollectionByNameOrId(colName)
		if err != nil {
			t.Fatal(err)
		}
		for _, name := range []string{"spinner", "spinner_url"} {
			if col.Fields.GetByName(name) == nil {
				t.Errorf("second run dropped %s.%s", colName, name)
			}
		}
	}

	if err := revertSpinnerFields(app); err != nil {
		t.Fatalf("revertSpinnerFields failed: %v", err)
	}
	for _, colName := range []string{forumSettingsCollectionName, "designs", defaultDesignsCollectionName} {
		col, err := app.FindCollectionByNameOrId(colName)
		if err != nil {
			t.Fatal(err)
		}
		for _, name := range []string{"spinner", "spinner_url", "overwrite_spinner"} {
			if col.Fields.GetByName(name) != nil {
				t.Errorf("revert left %s.%s behind", colName, name)
			}
		}
	}

	// Re-apply after the revert: the fields come back, proving the
	// round-trip is clean.
	if err := applySpinnerFields(app); err != nil {
		t.Fatalf("re-apply after revert failed: %v", err)
	}
	col, err := app.FindCollectionByNameOrId("designs")
	if err != nil {
		t.Fatal(err)
	}
	if col.Fields.GetByName("spinner") == nil || col.Fields.GetByName("spinner_url") == nil || col.Fields.GetByName("overwrite_spinner") == nil {
		t.Error("designs spinner fields missing after re-apply")
	}
}
