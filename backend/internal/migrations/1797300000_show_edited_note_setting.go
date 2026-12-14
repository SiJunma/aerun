package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1797300000_show_edited_note_setting.go adds the `show_edited_note`
// boolean toggle to `forum_settings` (default true).
//
// The flag is the global gate for the "(edited …)" mark on posts: when it
// is off, the mark is hidden everywhere, even in topics where the topic's
// own show_edited_note allows it. The topic setting alone can only narrow
// what the global flag permits, never widen it.
func init() {
	m.Register(applyShowEditedNoteSetting, revertShowEditedNoteSetting)
}

func applyShowEditedNoteSetting(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("%s: %w", forumSettingsCollectionName, err)
	}

	if col.Fields.GetByName("show_edited_note") == nil {
		ensureField(col, &core.BoolField{Name: "show_edited_note"})
		if err := app.Save(col); err != nil {
			return fmt.Errorf("save forum_settings show_edited_note field: %w", err)
		}
	}

	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err == nil && record != nil {
		record.Set("show_edited_note", true)
		if err := app.Save(record); err != nil {
			return fmt.Errorf("seed forum_settings show_edited_note: %w", err)
		}
	}
	return nil
}

func revertShowEditedNoteSetting(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil || col == nil {
		return nil
	}
	if col.Fields.GetByName("show_edited_note") == nil {
		return nil
	}
	col.Fields.RemoveByName("show_edited_note")
	return app.Save(col)
}
