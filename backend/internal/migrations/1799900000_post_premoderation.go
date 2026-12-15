package migrations

// 1799900000_post_premoderation.go adds the post-premoderation schema
// (renumbered from 1799300000 at the new-features integration: the economy
// branch already owns 1799300000–1799800000, and PocketBase applies files
// by name, so the premoderation migrations move after them. Both are
// additive/idempotent, so the order between the two features is free.)
// (PLAN_Post_Premoderation.md §1):
//
//   - posts.moderation_state — "approved" (default, every pre-existing row),
//     "pending", "rejected". A tri-state, not a bool: "not yet reviewed" and
//     "rejected" are different facts and the author sees them differently.
//   - posts.moderated_by / posts.moderated_at / posts.moderation_reason — who
//     decided, when, and why (the reason is shown to the author on rejection).
//   - topics.require_post_approval — per-topic trigger, set by the author at
//     topic creation or switched later by author/staff.
//   - categories.require_post_approval — per-category trigger, stronger than
//     any topic in the category.
//   - forum_settings.enable_post_premoderation — the master feature toggle
//     (column added here; the Go field lives in forum_settings.go),
//     off by default. While off, no trigger fires, the queue is not shown and
//     existing pending rows stay as they are; the per-category/per-topic
//     toggles remain editable so they can be configured before switching on.
//
// Nothing here rewrites existing content: every pre-existing post reads as
// approved through the column default, and every pre-existing topic/category
// carries no approval requirement. The default strings are the contract the
// read path relies on — a NULL or "" moderation_state (a row written before
// this migration, or by an older binary) reads as approved everywhere.
//
// Future sprints append new timestamped migrations; never edit an applied
// migration, always add a new one.

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applyPostPremoderationSchema, revertPostPremoderationSchema)
}

func applyPostPremoderationSchema(app core.App) error {
	if err := ensurePostModerationFields(app); err != nil {
		return err
	}
	if err := ensureTopicApprovalField(app); err != nil {
		return err
	}
	if err := ensureCategoryApprovalField(app); err != nil {
		return err
	}
	return ensurePremoderationSetting(app)
}

func revertPostPremoderationSchema(app core.App) error {
	for _, drop := range []struct {
		collection string
		fields     []string
	}{
		{"posts", []string{"moderation_state", "moderated_by", "moderated_at", "moderation_reason"}},
		{"topics", []string{"require_post_approval"}},
		{"categories", []string{"require_post_approval"}},
		{"forum_settings", []string{"enable_post_premoderation"}},
	} {
		col, err := app.FindCollectionByNameOrId(drop.collection)
		if err != nil || col == nil {
			continue
		}
		changed := false
		for _, name := range drop.fields {
			if col.Fields.GetByName(name) != nil {
				col.Fields.RemoveByName(name)
				changed = true
			}
		}
		if changed {
			if err := app.Save(col); err != nil {
				return fmt.Errorf("%s revert: %w", drop.collection, err)
			}
		}
	}
	return nil
}

func ensurePostModerationFields(app core.App) error {
	col, err := app.FindCollectionByNameOrId(postsCollectionTable)
	if err != nil {
		return fmt.Errorf("%s: %w", postsCollectionTable, err)
	}
	if col.Fields.GetByName("moderation_state") == nil {
		ensureField(col, &core.SelectField{
			Name:      "moderation_state",
			MaxSelect: 1,
			Values:    []string{"approved", "pending", "rejected"},
		})
	}
	if col.Fields.GetByName("moderated_by") == nil {
		ensureField(col, &core.TextField{Name: "moderated_by", Max: 64})
	}
	if col.Fields.GetByName("moderated_at") == nil {
		ensureField(col, &core.DateField{Name: "moderated_at"})
	}
	if col.Fields.GetByName("moderation_reason") == nil {
		ensureField(col, &core.TextField{Name: "moderation_reason", Max: 512})
	}
	if err := app.Save(col); err != nil {
		return fmt.Errorf("posts moderation fields: %w", err)
	}
	return nil
}

func ensureTopicApprovalField(app core.App) error {
	col, err := app.FindCollectionByNameOrId(topicsCollectionTable)
	if err != nil {
		return fmt.Errorf("%s: %w", topicsCollectionTable, err)
	}
	if col.Fields.GetByName("require_post_approval") == nil {
		ensureField(col, &core.BoolField{Name: "require_post_approval"})
		if err := app.Save(col); err != nil {
			return fmt.Errorf("topics require_post_approval: %w", err)
		}
	}
	return nil
}

func ensureCategoryApprovalField(app core.App) error {
	col, err := app.FindCollectionByNameOrId(categoriesCollectionTable)
	if err != nil {
		return fmt.Errorf("%s: %w", categoriesCollectionTable, err)
	}
	if col.Fields.GetByName("require_post_approval") == nil {
		ensureField(col, &core.BoolField{Name: "require_post_approval"})
		if err := app.Save(col); err != nil {
			return fmt.Errorf("categories require_post_approval: %w", err)
		}
	}
	return nil
}

func ensurePremoderationSetting(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("%s: %w", forumSettingsCollectionName, err)
	}
	if col.Fields.GetByName("enable_post_premoderation") == nil {
		ensureField(col, &core.BoolField{Name: "enable_post_premoderation"})
		if err := app.Save(col); err != nil {
			return fmt.Errorf("forum_settings enable_post_premoderation: %w", err)
		}
	}
	// Seed the singleton row explicitly off: the master toggle defaults OFF
	// (plan §0), and an unset column would read the same as off, but an
	// explicit false keeps the stored row truthful for the snapshot read.
	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err == nil && record != nil {
		record.Set("enable_post_premoderation", false)
		if err := app.Save(record); err != nil {
			return fmt.Errorf("seed forum_settings enable_post_premoderation: %w", err)
		}
	}
	return nil
}
