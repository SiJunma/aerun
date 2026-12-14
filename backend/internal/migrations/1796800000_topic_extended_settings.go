package migrations

import (
	"fmt"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1796800000_topic_extended_settings.go adds the per-topic display and special
// settings columns to `topics` using the direct ALTER TABLE + _collections
// update pattern (see 1780000000_topic_description.go) to avoid PocketBase's
// index re-parse hang on `topics`.
func init() {
	m.Register(applyTopicExtendedSettings, revertTopicExtendedSettings)
}

type topicColumnSpec struct {
	name    string
	sqlType string
	field   core.Field
}

func topicExtendedColumnSpecs() []topicColumnSpec {
	return []topicColumnSpec{
		{
			name:    "show_char_count_chips",
			sqlType: "BOOLEAN DEFAULT 0 NOT NULL",
			field:   &core.BoolField{Name: "show_char_count_chips"},
		},
		{
			name:    "show_edited_note",
			sqlType: "BOOLEAN DEFAULT 1 NOT NULL",
			field:   &core.BoolField{Name: "show_edited_note"},
		},
		{
			name:    "show_profile_fields",
			sqlType: "JSON DEFAULT NULL",
			field:   &core.JSONField{Name: "show_profile_fields", MaxSize: 4096},
		},
		{
			name:    "forbid_mask_posts",
			sqlType: "BOOLEAN DEFAULT 0 NOT NULL",
			field:   &core.BoolField{Name: "forbid_mask_posts"},
		},
		{
			name:    "forbid_dice",
			sqlType: "BOOLEAN DEFAULT 0 NOT NULL",
			field:   &core.BoolField{Name: "forbid_dice"},
		},
		{
			name:    "allowed_posters_enabled",
			sqlType: "BOOLEAN DEFAULT 0 NOT NULL",
			field:   &core.BoolField{Name: "allowed_posters_enabled"},
		},
		{
			name:    "allowed_posters",
			sqlType: "JSON DEFAULT NULL",
			field:   &core.JSONField{Name: "allowed_posters", MaxSize: 16384},
		},
		{
			name:    "is_game_topic",
			sqlType: "BOOLEAN DEFAULT 0 NOT NULL",
			field:   &core.BoolField{Name: "is_game_topic"},
		},
		{
			name:    "reply_min_chars",
			sqlType: "INTEGER DEFAULT 0 NOT NULL",
			field:   &core.NumberField{Name: "reply_min_chars", OnlyInt: true},
		},
		{
			name:    "reply_max_chars",
			sqlType: "INTEGER DEFAULT 0 NOT NULL",
			field:   &core.NumberField{Name: "reply_max_chars", OnlyInt: true},
		},
		{
			name:    "forbid_delete_posts",
			sqlType: "BOOLEAN DEFAULT 0 NOT NULL",
			field:   &core.BoolField{Name: "forbid_delete_posts"},
		},
	}
}

func applyTopicExtendedSettings(app core.App) error {
	topics, err := mutateCollectionForSchema(app, "topics")
	if err != nil {
		return fmt.Errorf("topics: %w", err)
	}

	changed := false
	for _, spec := range topicExtendedColumnSpecs() {
		if topics.Fields.GetByName(spec.name) != nil {
			continue
		}
		if _, err := app.DB().NewQuery(
			fmt.Sprintf("ALTER TABLE topics ADD COLUMN %s %s", spec.name, spec.sqlType),
		).Execute(); err != nil {
			return fmt.Errorf("alter table %s: %w", spec.name, err)
		}
		ensureField(topics, spec.field)
		changed = true
	}

	if !changed {
		return nil
	}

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

func revertTopicExtendedSettings(app core.App) error {
	topics, err := mutateCollectionForSchema(app, "topics")
	if err != nil || topics == nil {
		return nil
	}

	changed := false
	for _, spec := range topicExtendedColumnSpecs() {
		if topics.Fields.GetByName(spec.name) == nil {
			continue
		}
		if _, err := app.DB().NewQuery(
			fmt.Sprintf("ALTER TABLE topics DROP COLUMN %s", spec.name),
		).Execute(); err != nil {
			return fmt.Errorf("drop column %s: %w", spec.name, err)
		}
		topics.Fields.RemoveByName(spec.name)
		changed = true
	}

	if !changed {
		return nil
	}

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
