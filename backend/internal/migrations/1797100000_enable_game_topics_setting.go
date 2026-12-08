package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1797100000_enable_game_topics_setting.go adds the `enable_game_topics`
// boolean toggle to `forum_settings` (default false).
func init() {
	m.Register(applyEnableGameTopicsSetting, revertEnableGameTopicsSetting)
}

func applyEnableGameTopicsSetting(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("%s: %w", forumSettingsCollectionName, err)
	}

	if col.Fields.GetByName("enable_game_topics") == nil {
		ensureField(col, &core.BoolField{Name: "enable_game_topics"})
		if err := app.Save(col); err != nil {
			return fmt.Errorf("save forum_settings enable_game_topics field: %w", err)
		}
	}

	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err == nil && record != nil {
		record.Set("enable_game_topics", false)
		if err := app.Save(record); err != nil {
			return fmt.Errorf("seed forum_settings enable_game_topics: %w", err)
		}
	}
	return nil
}

func revertEnableGameTopicsSetting(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil || col == nil {
		return nil
	}
	if col.Fields.GetByName("enable_game_topics") == nil {
		return nil
	}
	col.Fields.RemoveByName("enable_game_topics")
	return app.Save(col)
}
