package migrations

import (
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// TestNoHiddenTextFieldCaps is the guard against the recurring
// validation_max_text_constraint / max 5000 incident
// (CLOSED_INCIDENT_post_validation_5000_limit.md, then designs.css in
// 2026-12): PocketBase treats TextField Max 0 as a 5000-character cap, NOT
// as unlimited. Every app collection must therefore declare an explicit
// Max on every text field — a Max of 0 is a hidden cap that only surfaces
// when a user saves something longer than 5000 characters.
func TestNoHiddenTextFieldCaps(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	if err := app.RunAllMigrations(); err != nil {
		t.Fatal(err)
	}
	cols, err := app.FindAllCollections()
	if err != nil {
		t.Fatal(err)
	}
	for _, col := range cols {
		if strings.HasPrefix(col.Name, "_") {
			continue // PocketBase system collections are not ours to cap
		}
		for _, f := range col.Fields {
			if textField, ok := f.(*core.TextField); ok && textField.Max == 0 {
				t.Errorf("%s.%s: TextField Max is 0, which PocketBase silently treats as a 5000-character cap (validation_max_text_constraint), not unlimited — set an explicit Max in a new migration", col.Name, textField.Name)
			}
		}
	}
}

// TestEditableZoneCaps pins the caps raised by
// 1799300000_raise_editable_zone_caps so a later migration cannot quietly
// shrink an editable zone back under its transport/response limits.
func TestEditableZoneCaps(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	if err := app.RunAllMigrations(); err != nil {
		t.Fatal(err)
	}

	textCaps := []struct {
		collection, field string
		want              int
	}{
		{"designs", "css", 524288},
		{"designs", "js", 524288},
		{"default_designs", "css", 524288},
		{"default_designs", "js", 524288},
		{"idempotency_keys", "response_json", 4000000},
	}
	for _, tc := range textCaps {
		col, err := app.FindCollectionByNameOrId(tc.collection)
		if err != nil {
			t.Fatalf("%s: %v", tc.collection, err)
		}
		field, ok := col.Fields.GetByName(tc.field).(*core.TextField)
		if !ok {
			t.Fatalf("%s.%s: not a TextField", tc.collection, tc.field)
		}
		if field.Max != tc.want {
			t.Errorf("%s.%s Max = %d, want %d", tc.collection, tc.field, field.Max, tc.want)
		}
	}

	jsonCaps := []struct {
		field string
		want  int
	}{
		{"email_templates", 262144},
		{"maintenance_message", 1048576},
	}
	settings, err := app.FindCollectionByNameOrId("forum_settings")
	if err != nil {
		t.Fatal(err)
	}
	for _, jc := range jsonCaps {
		field, ok := settings.Fields.GetByName(jc.field).(*core.JSONField)
		if !ok {
			t.Fatalf("forum_settings.%s: not a JSONField", jc.field)
		}
		if int(field.MaxSize) != jc.want {
			t.Errorf("forum_settings.%s MaxSize = %d, want %d", jc.field, field.MaxSize, jc.want)
		}
	}
}
