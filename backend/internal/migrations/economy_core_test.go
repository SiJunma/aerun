package migrations

import (
	"slices"
	"testing"

	"github.com/pocketbase/pocketbase/tests"
)

// TestEconomyCoreSchema pins the phase-1 economy schema (migration
// 1799300000): three server-only collections, the seeded singleton, the
// wallet projection columns, the master toggle and the gamification
// permission pair reconciled into the system roles (the third key,
// view_economy_logs, was retired by 1800800000).
func TestEconomyCoreSchema(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	for _, name := range []string{"economy_settings", "economy_ledger", "economy_holds"} {
		col, err := app.FindCollectionByNameOrId(name)
		if err != nil || col == nil {
			t.Fatalf("collection %s missing: %v", name, err)
		}
		if col.ListRule != nil || col.ViewRule != nil || col.CreateRule != nil || col.UpdateRule != nil || col.DeleteRule != nil {
			t.Errorf("collection %s must be server-only (nil rules)", name)
		}
	}

	settings, err := app.FindRecordById("economy_settings", "economyconfig01")
	if err != nil || settings == nil {
		t.Fatalf("economy_settings singleton missing: %v", err)
	}
	if settings.GetString("name_ru_one") != "монета" || settings.GetString("balance_visibility") != "members" {
		t.Errorf("seeded singleton = ru_one %q visibility %q", settings.GetString("name_ru_one"), settings.GetString("balance_visibility"))
	}

	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"economy_balance", "economy_earned_total"} {
		if users.Fields.GetByName(field) == nil {
			t.Errorf("users.%s missing", field)
		}
	}

	fs, err := app.FindCollectionByNameOrId("forum_settings")
	if err != nil {
		t.Fatal(err)
	}
	if fs.Fields.GetByName("enable_economy") == nil {
		t.Error("forum_settings.enable_economy missing")
	}

	ledger, err := app.FindCollectionByNameOrId("economy_ledger")
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"type", "status", "currency_id", "sender_id", "recipient_id", "amount", "balance_after", "earned_after", "source", "idempotency_key", "reverses_id", "hold_id", "expires_at"} {
		if ledger.Fields.GetByName(field) == nil {
			t.Errorf("economy_ledger.%s missing", field)
		}
	}

	// Permissions: root and admin hold both gamification keys; player and
	// moderator hold none by default (the GM right is granted deliberately).
	roles, err := app.FindAllRecords("roles")
	if err != nil {
		t.Fatal(err)
	}
	byRole := map[string][]string{}
	for _, row := range roles {
		byRole[row.GetString("role_id")] = row.GetStringSlice("permissions")
	}
	for _, roleID := range []string{"root", "admin"} {
		for _, want := range []string{"manage_economy", "economy_grant"} {
			if !slices.Contains(byRole[roleID], want) {
				t.Errorf("role %s missing %s: %v", roleID, want, byRole[roleID])
			}
		}
	}
	for roleID, perms := range byRole {
		if slices.Contains(perms, "view_economy_logs") {
			t.Errorf("role %s still holds retired view_economy_logs", roleID)
		}
	}
	for _, roleID := range []string{"player", "moderator", "spectator"} {
		for _, want := range []string{"manage_economy", "economy_grant"} {
			if slices.Contains(byRole[roleID], want) {
				t.Errorf("role %s must not hold %s by default", roleID, want)
			}
		}
	}
}
