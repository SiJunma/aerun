package migrations

import (
	"fmt"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1797200000_topic_allowed_roles.go adds the `allowed_roles` JSON column to
// `topics`: the role ids whose holders may post in a restricted topic, the
// role-based half of the "who can post" restriction next to `allowed_posters`.
// It uses the direct ALTER TABLE + _collections update pattern (see
// 1780000000_topic_description.go) to avoid PocketBase's index re-parse hang
// on `topics`.
func init() {
	m.Register(applyTopicAllowedRoles, revertTopicAllowedRoles)
}

func applyTopicAllowedRoles(app core.App) error {
	topics, err := mutateCollectionForSchema(app, "topics")
	if err != nil {
		return fmt.Errorf("topics: %w", err)
	}

	if topics.Fields.GetByName("allowed_roles") != nil {
		return nil
	}
	if _, err := app.DB().NewQuery(
		"ALTER TABLE topics ADD COLUMN allowed_roles JSON DEFAULT NULL",
	).Execute(); err != nil {
		return fmt.Errorf("alter table allowed_roles: %w", err)
	}
	ensureField(topics, &core.JSONField{Name: "allowed_roles", MaxSize: 16384})

	raw, err := topics.Fields.MarshalJSON()
	if err != nil {
		return fmt.Errorf("marshal fields: %w", err)
	}
	if _, err := app.DB().NewQuery(
		"UPDATE _collections SET fields = {:fields} WHERE id = {:id}",
	).Bind(dbx.Params{"fields": string(raw), "id": topics.Id}).Execute(); err != nil {
		return fmt.Errorf("update collection fields: %w", err)
	}

	if err := app.ReloadCachedCollections(); err != nil {
		return fmt.Errorf("reload collections cache: %w", err)
	}
	return nil
}

func revertTopicAllowedRoles(app core.App) error {
	topics, err := mutateCollectionForSchema(app, "topics")
	if err != nil || topics == nil {
		return nil
	}

	if topics.Fields.GetByName("allowed_roles") == nil {
		return nil
	}
	if _, err := app.DB().NewQuery(
		"ALTER TABLE topics DROP COLUMN allowed_roles",
	).Execute(); err != nil {
		return fmt.Errorf("drop column allowed_roles: %w", err)
	}
	topics.Fields.RemoveByName("allowed_roles")

	raw, err := topics.Fields.MarshalJSON()
	if err != nil {
		return fmt.Errorf("marshal fields: %w", err)
	}
	if _, err := app.DB().NewQuery(
		"UPDATE _collections SET fields = {:fields} WHERE id = {:id}",
	).Bind(dbx.Params{"fields": string(raw), "id": topics.Id}).Execute(); err != nil {
		return fmt.Errorf("update collection fields: %w", err)
	}

	if err := app.ReloadCachedCollections(); err != nil {
		return fmt.Errorf("reload collections cache: %w", err)
	}
	return nil
}
