package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1799200000_design_assigned_user.go adds `designs.assigned_user_id` — the
// hired-designer assignment of Theme Sandbox S9 (plan §2.4): the custom
// card a `manage_designs` holder assigns to one account, which the holder
// of `edit_assigned_designs` may then edit (and open in the sandbox).
// Custom cards only: default designs are never assigned.
//
// The column is a plain optional TextField holding the users record id
// (empty = unassigned), mirroring how other cross-references in this
// schema are stored host-agnostically. The permission dictionary repair
// runs first so `edit_assigned_designs` is a known roles.permissions key
// on databases that predate it.
func init() {
	m.Register(applyDesignAssignedUser, revertDesignAssignedUser)
}

func applyDesignAssignedUser(app core.App) error {
	if err := repairRolePermissionDictionary(app); err != nil {
		return fmt.Errorf("roles permissions dictionary: %w", err)
	}

	col, err := app.FindCollectionByNameOrId("designs")
	if err != nil {
		return fmt.Errorf("designs: %w", err)
	}
	ensureField(col, &core.TextField{Name: "assigned_user_id", Max: 64})
	if err := app.Save(col); err != nil {
		return fmt.Errorf("designs assigned_user_id: %w", err)
	}
	return nil
}

func revertDesignAssignedUser(app core.App) error {
	col, err := app.FindCollectionByNameOrId("designs")
	if err != nil || col == nil {
		return nil
	}
	if col.Fields.GetByName("assigned_user_id") == nil {
		return nil
	}
	col.Fields.RemoveByName("assigned_user_id")
	if err := app.Save(col); err != nil {
		return fmt.Errorf("designs assigned_user_id revert: %w", err)
	}
	return nil
}
