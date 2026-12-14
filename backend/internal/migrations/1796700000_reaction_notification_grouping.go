package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1796700000_reaction_notification_grouping.go adds the `notification_id`
// TextField to `post_reaction_notifications`: the in-app notification a dedupe
// row belongs to. Reaction notifications are grouped per (post, actor) inside
// a short sliding window, so a second reaction from the same user on the same
// post updates the existing notification instead of creating a new one —
// the latest dedupe row with a notification_id is the group's anchor, and
// its `created` is what the window is measured against. Rows written before
// this migration have an empty notification_id and are never picked up as a
// group anchor, so old notifications keep their old behaviour.
func init() {
	m.Register(applyReactionNotificationGrouping, revertReactionNotificationGrouping)
}

func applyReactionNotificationGrouping(app core.App) error {
	col, err := app.FindCollectionByNameOrId(postReactionNotificationsCollectionName)
	if err != nil {
		return fmt.Errorf("post_reaction_notifications: %w", err)
	}
	ensureField(col, &core.TextField{Name: "notification_id", Max: 64})
	if err := app.Save(col); err != nil {
		return fmt.Errorf("post_reaction_notifications notification_id: %w", err)
	}
	return nil
}

func revertReactionNotificationGrouping(app core.App) error {
	col, err := app.FindCollectionByNameOrId(postReactionNotificationsCollectionName)
	if err != nil || col == nil {
		return nil
	}
	if col.Fields.GetByName("notification_id") == nil {
		return nil
	}
	col.Fields.RemoveByName("notification_id")
	return app.Save(col)
}
