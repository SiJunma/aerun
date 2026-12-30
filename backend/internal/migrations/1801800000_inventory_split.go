package migrations

// Migration 1801800000: inventory split — item inventory becomes its
// own gamification system, separate from rewards (awards), beside the
// economy and achievements.
//
//   - `forum_settings.enable_inventory` — the inventory master toggle,
//     sibling of `enable_economy` / `enable_rewards` /
//     `enable_achievements`. (Not to confuse with the dormant
//     `economy_settings.enable_inventory` sub-toggle retired by
//     1800800000: that column stays unread; this one lives on
//     forum_settings with the other master toggles.)
//   - Seeded ONCE, when the column is first added, by COPYING
//     `enable_rewards`: before this split the inventory was live
//     exactly while rewards were on, so the copy preserves the
//     visible state in both directions — a forum with rewards on
//     keeps its inventory working, a forum with rewards off (fresh
//     installs included) does not get a system nobody enabled.
//   - A re-run never re-seeds — the column existing means an admin may
//     already have flipped it, and the stored value is the truth.
//     Until this migration runs, loadForumSettings applies the same
//     fallback on read (absent column => inventory follows rewards),
//     so no window exists where a live inventory reads as off.

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applyInventorySplit, revertInventorySplit)
}

func applyInventorySplit(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("%s: %w", forumSettingsCollectionName, err)
	}
	if col.Fields.GetByName("enable_inventory") != nil {
		return nil
	}
	ensureField(col, &core.BoolField{Name: "enable_inventory"})
	if err := app.Save(col); err != nil {
		return fmt.Errorf("save forum_settings enable_inventory field: %w", err)
	}
	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		return nil
	}
	if !record.GetBool("enable_rewards") {
		return nil
	}
	record.Set("enable_inventory", true)
	if err := app.Save(record); err != nil {
		return fmt.Errorf("seed forum_settings enable_inventory: %w", err)
	}
	return nil
}

func revertInventorySplit(app core.App) error {
	if col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName); err == nil && col != nil && col.Fields.GetByName("enable_inventory") != nil {
		col.Fields.RemoveByName("enable_inventory")
		if err := app.Save(col); err != nil {
			return err
		}
	}
	return nil
}
