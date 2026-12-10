package migrations

// 1798200000_user_ban_fields.go adds the account-ban explanation fields
// every interstitial channel reads: `ban_reason` (free text the admin
// writes when banning; IP bans already carry one, accounts did not) and
// `ban_until` (optional expiry; empty = permanent).
//
// Both are written ONLY by the admin ban/unban commands (single PATCH and
// the bulk update share the same applyBanDetails path) and are read back
// by GET /me for the banned account itself, so the login interstitial can
// name the reason and the term. ensureField keeps the migration
// idempotent on fresh installs.

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applyUserBanFields, revertUserBanFields)
}

func applyUserBanFields(app core.App) error {
	col, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		return fmt.Errorf("users: %w", err)
	}

	ensureField(col, &core.TextField{Name: "ban_reason", Max: 512})
	ensureField(col, &core.DateField{Name: "ban_until"})

	if err := app.Save(col); err != nil {
		return fmt.Errorf("users ban fields: %w", err)
	}
	return nil
}

func revertUserBanFields(app core.App) error {
	col, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		return err
	}

	col.Fields.RemoveByName("ban_reason")
	col.Fields.RemoveByName("ban_until")

	return app.Save(col)
}
