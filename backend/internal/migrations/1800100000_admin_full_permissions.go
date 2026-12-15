package migrations

// Migration 1800100000: the Administrator role holds EVERY permission
// by default.
//
// adminDefaultPermissions in internal/auth used to withhold
// `view_raw_ip` and `edit_assigned_designs` from the administrator
// role (reserved to the chief admin / handed out per custom role).
// The owner ruled the other way: an ordinary administrator holds the
// whole matrix by default, like the chief admin. Root-only powers
// (backups, raw-IP routes) stay root-only at the ROUTE level
// (requireRoot in run.go) — they were never actually gated by these
// two keys withheld from the role, only hidden behind them.
//
// Same shape as 1798900000_profile_fields_admin_permission.go: the
// compiled spec in internal/auth is what changed; this migration is
// the delivery vehicle for databases that already applied the older
// reconciles, because PocketBase migrations run once. Reconciling
// rewrites SYSTEM role rows to the compiled specs (admin gains the
// two keys, root already holds them, player/moderator/spectator/
// guest match their specs as before); custom roles are untouched.
// Idempotent: a second run finds nothing to change.

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applyAdminFullPermissions, revertAdminFullPermissions)
}

func applyAdminFullPermissions(app core.App) error {
	if err := repairRolePermissionDictionary(app); err != nil {
		return fmt.Errorf("roles permissions dictionary: %w", err)
	}
	if err := reconcileSystemRolePermissions(app); err != nil {
		return fmt.Errorf("roles permissions reconcile: %w", err)
	}
	return nil
}

func revertAdminFullPermissions(app core.App) error {
	// No-op: dictionary keeps its keys and rows keep the compiled truth —
	// the same reasoning as the other permission repairs. Rolling back
	// would strand administrators below the full matrix the panel offers.
	return nil
}
