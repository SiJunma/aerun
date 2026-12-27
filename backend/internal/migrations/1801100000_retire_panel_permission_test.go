package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"slices"
	"testing"
)

func TestRetirePanelPermission(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()
	col, err := app.FindCollectionByNameOrId("roles")
	if err != nil {
		t.Fatal(err)
	}
	field := col.Fields.GetByName("permissions").(*core.SelectField)
	if slices.Contains(field.Values, retiredPanelKey) {
		t.Fatal("retired permission seeded")
	}
	field.Values = append(field.Values, retiredPanelKey)
	field.MaxSelect = len(field.Values)
	if err := app.Save(col); err != nil {
		t.Fatal(err)
	}
	for id, keys := range map[string][]string{"onlyold": {retiredPanelKey}, "mixed": {retiredPanelKey, "delete_users"}} {
		row := core.NewRecord(col)
		row.Set("role_id", id)
		row.Set("name", id)
		row.Set("rank", 10)
		row.Set("permissions", keys)
		if err := app.Save(row); err != nil {
			t.Fatal(err)
		}
	}
	for range 2 {
		if err := retirePanelPermission(app); err != nil {
			t.Fatal(err)
		}
	}
	col, err = app.FindCollectionByNameOrId("roles")
	if err != nil {
		t.Fatal(err)
	}
	if slices.Contains(col.Fields.GetByName("permissions").(*core.SelectField).Values, retiredPanelKey) {
		t.Fatal("old key still assignable")
	}
	for id, want := range map[string][]string{"onlyold": {}, "mixed": {"delete_users"}} {
		row, err := app.FindFirstRecordByData("roles", "role_id", id)
		if err != nil {
			t.Fatal(err)
		}
		if got := row.GetStringSlice("permissions"); !slices.Equal(got, want) {
			t.Errorf("%s: %v", id, got)
		}
	}
}
