package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1800600000_blacklist.go implements CONCEPT_Blacklist.md (blacklist &
// content filters) plus the 2026-12-17 feature-toggle decision.
//
//   - `user_blocks` — one compact table for every personal filter:
//     target_type user (blacklist), topic (hidden topic) or category
//     (hidden category), with an optional private note. The unique
//     index makes add idempotent at the storage layer; the reverse
//     index serves the DM/notification check ("did the recipient
//     block the sender?").
//   - forum_settings.enable_blacklist — the master toggle, next to
//     the other feature toggles. Unlike economy/premoderation it
//     defaults ON: it is a personal-comfort feature with no public
//     surface change until a member blocks someone, so the migration
//     switches the existing singleton row on. Turning it off later
//     hides every surface and stops enforcement; rows are kept, so
//     re-enabling restores each member's lists as they were.
func init() {
	m.Register(applyBlacklist, revertBlacklist)
}

const userBlocksCollectionTable = "user_blocks"

func applyBlacklist(app core.App) error {
	if err := createUserBlocks(app); err != nil {
		return fmt.Errorf("user_blocks: %w", err)
	}
	if err := addBlacklistToggle(app); err != nil {
		return fmt.Errorf("forum_settings enable_blacklist: %w", err)
	}
	return nil
}

func createUserBlocks(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(userBlocksCollectionTable); err == nil && existing != nil {
		return nil
	}
	col := core.NewBaseCollection(userBlocksCollectionTable)
	col.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "user_id", Required: true, Max: 15},
		&core.TextField{Name: "target_type", Required: true, Max: 16},
		&core.TextField{Name: "target_id", Required: true, Max: 15},
		&core.TextField{Name: "reason", Max: 255},
	)
	lockBrowserRules(col)
	col.AddIndex("idx_blocks_unique", true, "user_id, target_type, target_id", "")
	col.AddIndex("idx_blocks_user_type", false, "user_id, target_type, created, id", "")
	col.AddIndex("idx_blocks_target_lookup", false, "target_type, target_id, user_id", "")
	return app.Save(col)
}

func addBlacklistToggle(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("%s: %w", forumSettingsCollectionName, err)
	}
	if col.Fields.GetByName("enable_blacklist") == nil {
		ensureField(col, &core.BoolField{Name: "enable_blacklist"})
		if err := app.Save(col); err != nil {
			return fmt.Errorf("save forum_settings enable_blacklist field: %w", err)
		}
		// Default ON for the existing singleton (see header). Only on
		// first creation of the field: a re-run must never override an
		// admin who switched it off deliberately.
		if record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID); err == nil && record != nil {
			record.Set("enable_blacklist", true)
			if err := app.Save(record); err != nil {
				return fmt.Errorf("seed enable_blacklist on: %w", err)
			}
		}
	}
	return nil
}

func revertBlacklist(app core.App) error {
	if col, err := app.FindCollectionByNameOrId(userBlocksCollectionTable); err == nil && col != nil {
		if err := app.Delete(col); err != nil {
			return err
		}
	}
	if col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName); err == nil && col != nil {
		if field := col.Fields.GetByName("enable_blacklist"); field != nil {
			col.Fields.RemoveById(field.GetId())
			return app.Save(col)
		}
	}
	return nil
}
