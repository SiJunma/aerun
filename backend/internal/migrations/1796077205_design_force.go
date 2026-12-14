// 1796077205_design_force.go adds the design-force marker to the
// forum_settings singleton (brief «Форс дизайна», §4):
//
//   - design_force_enabled (Bool): the toggle. The forced design itself is
//     NOT a separate column — it is the current default_design_id, and this
//     flag only says "rewrite everyone to the default once, on enable".
//   - design_force_version (Int): bumped on every enable, so guests can tell
//     a choice made after the force from one made before it without
//     comparing wall clocks (guest clock vs server clock skew breaks a
//     timestamp comparison in both directions).
//
// Seed: false / 0. Only the force endpoint writes these columns; the generic
// admin settings write deliberately has no allowlist entry for them.
package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applyDesignForce, revertDesignForce)
}

func applyDesignForce(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("forum_settings: %w", err)
	}

	ensureField(col, &core.BoolField{Name: "design_force_enabled"})
	ensureField(col, &core.NumberField{Name: "design_force_version", OnlyInt: true})
	if err := app.Save(col); err != nil {
		return fmt.Errorf("forum_settings design force fields: %w", err)
	}

	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		// No singleton row yet: the columns default to false / 0 on the
		// first row the admin settings save creates, so there is nothing
		// to seed here.
		return nil
	}
	record.Set("design_force_enabled", false)
	record.Set("design_force_version", 0)
	return app.Save(record)
}

func revertDesignForce(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return err
	}

	col.Fields.RemoveByName("design_force_enabled")
	col.Fields.RemoveByName("design_force_version")

	return app.Save(col)
}
