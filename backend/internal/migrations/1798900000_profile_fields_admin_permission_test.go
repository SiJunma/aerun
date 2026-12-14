package migrations

// Migration 1798900000 receipt: an administrator row seeded by 1798800000
// (key on root only) gains manage_profile_fields; the dictionary gains it
// too; a second run changes nothing. Shape follows
// 1769500000_mention_all_permission_test.go.

import (
	"slices"
	"testing"

	"github.com/pocketbase/pocketbase/tests"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

func TestProfileFieldsAdminPermissionRepair(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()

	// Simulate a database that applied 1798800000 with the root-only
	// default: the key is in the dictionary (root has it) but the admin
	// row lacks it.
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
	if slices.Contains(adminRole(t, app, string(auth.RoleAdmin)).GetStringSlice("permissions"), string(auth.PermManageProfileFields)) {
		t.Fatal("setup failed: admin row still has manage_profile_fields")
	}

	if err := applyProfileFieldsAdminPermission(app); err != nil {
		t.Fatalf("applyProfileFieldsAdminPermission failed: %v", err)
	}

	if !slices.Contains(permissionDictionary(t, app), string(auth.PermManageProfileFields)) {
		t.Fatal("repair did not keep manage_profile_fields in the dictionary")
	}
	if !slices.Contains(adminRole(t, app, string(auth.RoleAdmin)).GetStringSlice("permissions"), string(auth.PermManageProfileFields)) {
		t.Fatal("admin role still missing manage_profile_fields after repair")
	}
	// Root keeps the key throughout.
	if !slices.Contains(adminRole(t, app, string(auth.RoleRoot)).GetStringSlice("permissions"), string(auth.PermManageProfileFields)) {
		t.Fatal("root role lost manage_profile_fields")
	}

	// Second run must be idempotent.
	beforePerms, beforeDict := snapshotRoles(t, app)
	if err := applyProfileFieldsAdminPermission(app); err != nil {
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
