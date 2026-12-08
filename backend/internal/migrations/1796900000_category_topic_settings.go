package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1796900000_category_topic_settings.go adds per-category topic defaults and
// visibility switches (`default_game_topic`, `show_special_settings`).
func init() {
	m.Register(applyCategoryTopicSettings, revertCategoryTopicSettings)
}

func applyCategoryTopicSettings(app core.App) error {
	categories, err := mutateCollectionForSchema(app, "categories")
	if err != nil {
		return fmt.Errorf("categories: %w", err)
	}
	ensureField(categories, &core.BoolField{Name: "default_game_topic"})
	ensureField(categories, &core.BoolField{Name: "show_special_settings"})
	if err := app.Save(categories); err != nil {
		return fmt.Errorf("save categories topic settings: %w", err)
	}
	return nil
}

func revertCategoryTopicSettings(app core.App) error {
	categories, err := mutateCollectionForSchema(app, "categories")
	if err != nil || categories == nil {
		return nil
	}
	categories.Fields.RemoveByName("default_game_topic")
	categories.Fields.RemoveByName("show_special_settings")
	return app.Save(categories)
}
