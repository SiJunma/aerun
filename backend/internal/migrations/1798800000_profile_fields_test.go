package migrations

// Migration 1798800000 (custom profile fields) receipts, in the shape of
// 1769500000_mention_all_permission_test.go: strip the key (and the
// collections) to simulate a pre-migration database, apply the migration,
// and assert the dictionary, the system roles and the schema are restored
// — twice, because a migration that is not idempotent is one re-run away
// from breaking a production boot.

import (
	"slices"
	"testing"

	"github.com/pocketbase/pocketbase/tests"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

func TestProfileFieldsMigrationRestoresDictionaryRolesAndSchema(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()

	// Simulate a pre-migration database: no key in the dictionary, no key on
	// the admin row, and no profile-field collections.
	stripFromDictionary(t, app, string(auth.PermManageProfileFields))
	adminRecord := adminRole(t, app, string(auth.RoleAdmin))
	stripped := make([]string, 0)
	for _, p := range adminRecord.GetStringSlice("permissions") {
		if p != string(auth.PermManageProfileFields) {
			stripped = append(stripped, p)
		}
	}
	adminRecord.Set("permissions", stripped)
	if err := app.Save(adminRecord); err != nil {
		t.Fatalf("save admin role without manage_profile_fields: %v", err)
	}
	dropCollectionIfExists(t, app, profileFieldValuesTable)
	dropCollectionIfExists(t, app, profileFieldDefinitionsTable)

	if err := applyProfileFieldsSchema(app); err != nil {
		t.Fatalf("applyProfileFieldsSchema failed: %v", err)
	}

	if !slices.Contains(permissionDictionary(t, app), string(auth.PermManageProfileFields)) {
		t.Fatal("migration did not restore manage_profile_fields to the dictionary")
	}
	// Root holds the key (AllPermissions); admin deliberately does NOT by
	// default (the view_raw_ip reservation, §11.4) — reconcile rewrites
	// system rows to the compiled specs, so admin stays without it.
	reloadedRoot := adminRole(t, app, string(auth.RoleRoot))
	if !slices.Contains(reloadedRoot.GetStringSlice("permissions"), string(auth.PermManageProfileFields)) {
		t.Fatal("root role still missing manage_profile_fields after migration")
	}
	reloadedAdmin := adminRole(t, app, string(auth.RoleAdmin))
	if slices.Contains(reloadedAdmin.GetStringSlice("permissions"), string(auth.PermManageProfileFields)) {
		t.Fatal("admin role must NOT gain manage_profile_fields by default")
	}

	for _, table := range []string{profileFieldDefinitionsTable, profileFieldValuesTable} {
		collection, err := app.FindCollectionByNameOrId(table)
		if err != nil || collection == nil {
			t.Fatalf("collection %s missing after migration: %v", table, err)
		}
		if collection.ListRule != nil || collection.ViewRule != nil ||
			collection.CreateRule != nil || collection.UpdateRule != nil || collection.DeleteRule != nil {
			t.Fatalf("collection %s must have all rules nil (conncept §2)", table)
		}
	}
	defs, err := app.FindCollectionByNameOrId(profileFieldDefinitionsTable)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"key", "label", "type", "max_length", "placeholder", "sort_order", "is_active", "show_in_profile", "show_in_posts", "visibility", "visible_roles", "owner_can_edit"} {
		if defs.Fields.GetByName(want) == nil {
			t.Fatalf("profile_field_definitions missing field %q", want)
		}
	}
	values, err := app.FindCollectionByNameOrId(profileFieldValuesTable)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"user_id", "field_id", "value"} {
		if values.Fields.GetByName(want) == nil {
			t.Fatalf("profile_field_values missing field %q", want)
		}
	}

	// Second run must be idempotent (dictionary and rows unchanged).
	beforePerms, beforeDict := snapshotRoles(t, app)
	if err := applyProfileFieldsSchema(app); err != nil {
		t.Fatalf("second run failed: %v", err)
	}
	afterPerms, afterDict := snapshotRoles(t, app)
	if !slices.Equal(beforeDict, afterDict) {
		t.Fatal("second run modified the dictionary (not idempotent)")
	}
	for id, before := range beforePerms {
		if after := afterPerms[id]; !slices.Equal(before, after) {
			t.Fatalf("second run modified role %q (not idempotent)", id)
		}
	}
}

func dropCollectionIfExists(t *testing.T, app *tests.TestApp, name string) {
	t.Helper()
	collection, err := app.FindCollectionByNameOrId(name)
	if err != nil || collection == nil {
		return
	}
	if err := app.Delete(collection); err != nil {
		t.Fatalf("drop %s: %v", name, err)
	}
}
