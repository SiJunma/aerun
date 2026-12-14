package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1796500000_enable_reactions_setting.go adds the `enable_reactions` boolean
// toggle to `forum_settings` and seeds it to `true` on the existing singleton
// row so forums keep post reactions enabled until an administrator switches
// them off.
func init() {
	m.Register(applyEnableReactionsSetting, revertEnableReactionsSetting)
}

func applyEnableReactionsSetting(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("%s: %w", forumSettingsCollectionName, err)
	}

	if col.Fields.GetByName("enable_reactions") == nil {
		ensureField(col, &core.BoolField{Name: "enable_reactions"})
		if err := app.Save(col); err != nil {
			return fmt.Errorf("save forum_settings enable_reactions field: %w", err)
		}
	}

	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err == nil && record != nil {
		record.Set("enable_reactions", true)
		if err := app.Save(record); err != nil {
			return fmt.Errorf("seed forum_settings enable_reactions: %w", err)
		}
	}
	return nil
}

func revertEnableReactionsSetting(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil || col == nil {
		return nil
	}
	if col.Fields.GetByName("enable_reactions") == nil {
		return nil
	}
	col.Fields.RemoveByName("enable_reactions")
	return app.Save(col)
}
