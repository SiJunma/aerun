package migrations

import (
	"slices"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/tests"
)

func TestPostReactionsSchemaAndSeed(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()

	if err := app.RunAllMigrations(); err != nil {
		t.Fatal(err)
	}

	// All 4 reaction collections must exist and be server-only (nil rules).
	for _, name := range []string{
		reactionGroupsCollectionName,
		reactionItemsCollectionName,
		postReactionsCollectionName,
		postReactionNotificationsCollectionName,
	} {
		col, err := app.FindCollectionByNameOrId(name)
		if err != nil {
			t.Fatalf("%s collection missing: %v", name, err)
		}
		for _, rule := range []*string{col.ListRule, col.ViewRule, col.CreateRule, col.UpdateRule, col.DeleteRule} {
			if rule != nil {
				t.Fatalf("%s must remain server-only (nil rules)", name)
			}
		}
	}

	// Verify seeded groups and standard Unicode items.
	groups, err := app.FindAllRecords(reactionGroupsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	if len(groups) != len(defaultReactionGroups) {
		t.Fatalf("expected %d seeded reaction_groups, got %d", len(defaultReactionGroups), len(groups))
	}

	items, err := app.FindAllRecords(reactionItemsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != len(defaultUnicodeReactions) {
		t.Fatalf("expected %d seeded reaction_items, got %d", len(defaultUnicodeReactions), len(items))
	}

	fire, err := app.FindFirstRecordByData(reactionItemsCollectionName, "key", "u_1f525")
	if err != nil || fire == nil {
		t.Fatalf("missing seeded u_1f525 reaction: %v", err)
	}
	if fire.GetString("emoji") != "🔥" || fire.GetString("kind") != "unicode" || !fire.GetBool("enabled") {
		t.Fatalf("unexpected u_1f525 fields: emoji=%q kind=%q enabled=%v", fire.GetString("emoji"), fire.GetString("kind"), fire.GetBool("enabled"))
	}

	// Verify idempotency when migration runs a second time.
	if err := applyPostReactionsSchema(app); err != nil {
		t.Fatalf("idempotent re-apply failed: %v", err)
	}
	count, err := app.CountRecords(reactionItemsCollectionName, dbx.HashExp{"enabled": true})
	if err != nil {
		t.Fatal(err)
	}
	if count != int64(len(defaultUnicodeReactions)) {
		t.Fatalf("enabled count after re-apply = %d, want %d", count, len(defaultUnicodeReactions))
	}

	// Verify RBAC roles reconciliation: spectator holds use_reactions, root/admin hold manage_reactions.
	for _, roleID := range []string{"root", "admin", "moderator", "player", "spectator"} {
		perms := roleRow(t, app, roleID)
		if !slices.Contains(perms, "use_reactions") {
			t.Errorf("role %s missing use_reactions: %v", roleID, perms)
		}
		if roleID == "root" || roleID == "admin" {
			if !slices.Contains(perms, "manage_reactions") {
				t.Errorf("role %s missing manage_reactions: %v", roleID, perms)
			}
		} else {
			if slices.Contains(perms, "manage_reactions") {
				t.Errorf("role %s must not hold manage_reactions by default: %v", roleID, perms)
			}
		}
	}
	guestPerms := roleRow(t, app, "guest")
	if slices.Contains(guestPerms, "use_reactions") {
		t.Errorf("guest must not hold use_reactions: %v", guestPerms)
	}
}
