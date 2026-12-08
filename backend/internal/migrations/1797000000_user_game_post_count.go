package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1797000000_user_game_post_count.go adds `game_post_count` to `users` to
// track replies inside game topics (`topics.is_game_topic = true`, excluding
// the opening post of each topic).
func init() {
	m.Register(applyUserGamePostCount, revertUserGamePostCount)
}

func applyUserGamePostCount(app core.App) error {
	users, err := mutateCollectionForSchema(app, usersCollectionName)
	if err != nil {
		return fmt.Errorf("users: %w", err)
	}
	ensureField(users, &core.NumberField{Name: "game_post_count", OnlyInt: true})
	if err := app.Save(users); err != nil {
		return fmt.Errorf("users game_post_count: %w", err)
	}
	return nil
}

func revertUserGamePostCount(app core.App) error {
	users, err := mutateCollectionForSchema(app, usersCollectionName)
	if err != nil || users == nil {
		return nil
	}
	users.Fields.RemoveByName("game_post_count")
	return app.Save(users)
}
