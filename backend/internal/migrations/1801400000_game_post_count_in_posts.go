package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// Independent opt-in. Switching game topics off does not erase the preference.
func init() {
	const field = "show_game_post_count_in_posts"
	m.Register(func(app core.App) error {
		col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
		if err != nil || col.Fields.GetByName(field) != nil {
			return err
		}
		col.Fields.Add(&core.BoolField{Name: field})
		return app.Save(col)
	}, func(app core.App) error {
		col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
		if err != nil || col.Fields.GetByName(field) == nil {
			return err
		}
		col.Fields.RemoveByName(field)
		return app.Save(col)
	})
}
