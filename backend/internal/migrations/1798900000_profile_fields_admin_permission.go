package migrations

// Migration 1798900000: `manage_profile_fields` for administrators.
//
// 1798800000 seeded the key onto the chief admin only, mirroring the
// `view_raw_ip` reservation. The owner ruled the other way: administrators
// hold the key by default, like every other admin-suite right except
// `view_raw_ip`. The compiled spec in internal/auth is what changed; this
// migration is the delivery vehicle for databases that already applied
// 1798800000, because PocketBase migrations run once.
//
// Same shape as 1769500000_mention_all_permission.go: extend the
// `roles.permissions` dictionary, then reconcile system rows to the
// compiled specs (admin gains the key, root keeps it, custom roles are
// untouched). Idempotent: a second run finds nothing to change.

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applyProfileFieldsAdminPermission, revertProfileFieldsAdminPermission)
}

func applyProfileFieldsAdminPermission(app core.App) error {
	if err := repairRolePermissionDictionary(app); err != nil {
		return fmt.Errorf("roles permissions dictionary: %w", err)
	}
	if err := reconcileSystemRolePermissions(app); err != nil {
		return fmt.Errorf("roles permissions reconcile: %w", err)
	}
	return nil
}

func revertProfileFieldsAdminPermission(app core.App) error {
	// No-op: dictionary keeps its keys and rows keep the compiled truth —
	// the same reasoning as the other permission repairs. Rolling back
	// would strand administrators without a right the panel offers them.
	return nil
}
