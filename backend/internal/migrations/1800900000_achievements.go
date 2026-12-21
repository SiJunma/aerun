package migrations

// Migration 1800900000: achievements — the third gamification system,
// beside the economy (currency) and rewards (awards + inventory) split
// apart by 1800800000.
//
//   - `forum_settings.enable_achievements` — the achievements master
//     toggle, sibling of `enable_economy` / `enable_rewards`. Seeded
//     OFF (opt-in): achievements are a new system nobody enabled yet,
//     and an upgrade must never unfreeze a surface by itself. A
//     re-run never re-seeds — the column existing means an admin may
//     already have flipped it.
//   - `achievement_categories` — groupings for the profile card,
//     patterned on `economy_award_categories`.
//   - `achievement_defs` — definitions: bilingual title/description,
//     badge icon/image/color, category, secret (hidden until
//     unlocked), enabled, sort order, condition (type + target +
//     threshold), mode (single | levels), the levels list (JSON:
//     per-level threshold, optional title/icon, and the payload legs
//     FOR THAT LEVEL), and the top-level payload legs used in single
//     mode. Payload-leg placement is a recorded decision: in levels
//     mode each level carries its own item/award/currency legs; the
//     top-level fields serve single mode (and read as defaults the
//     admin form may copy into a level).
//   - `achievement_unlocks` — one row per (user, def, level); level 0
//     is the single-mode unlock. `source` is auto | claim | manual.
//     `skipped_legs` is the JSON array of payload leg names
//     ("currency" / "item" / "award") NOT paid because that leg's
//     system was disabled (or its definition unavailable) when the
//     badge unlocked — skipped, never deferred, no backfill (the
//     economy_rule_grants.skipped_legs pattern). The unique index on
//     (user_id, def_id, level) is what makes evaluation idempotent
//     by construction.
//
// No progress table: progress is computed from existing counters and
// metrics (users.posts_count / game_post_count / topics_count /
// reputation / economy_earned_total, economy_user_metrics streak,
// account creation date, approved posts, shop orders).
//
// Idempotent: existing collections/column are left untouched.

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

const (
	achievementCategoriesTable = "achievement_categories"
	achievementDefsTable       = "achievement_defs"
	achievementUnlocksTable    = "achievement_unlocks"
)

func init() {
	m.Register(applyAchievementsSchema, revertAchievementsSchema)
}

func applyAchievementsSchema(app core.App) error {
	if err := applyAchievementsToggle(app); err != nil {
		return fmt.Errorf("forum_settings enable_achievements: %w", err)
	}
	if err := createAchievementCategories(app); err != nil {
		return fmt.Errorf("achievement_categories: %w", err)
	}
	if err := createAchievementDefs(app); err != nil {
		return fmt.Errorf("achievement_defs: %w", err)
	}
	if err := createAchievementUnlocks(app); err != nil {
		return fmt.Errorf("achievement_unlocks: %w", err)
	}
	return nil
}

// applyAchievementsToggle adds `enable_achievements` to forum_settings.
// The singleton keeps the zero value: achievements seed OFF.
func applyAchievementsToggle(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("%s: %w", forumSettingsCollectionName, err)
	}
	if col.Fields.GetByName("enable_achievements") != nil {
		return nil
	}
	ensureField(col, &core.BoolField{Name: "enable_achievements"})
	if err := app.Save(col); err != nil {
		return fmt.Errorf("save forum_settings enable_achievements field: %w", err)
	}
	return nil
}

func createAchievementCategories(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(achievementCategoriesTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(achievementCategoriesTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "slug", Required: true, Max: 64},
		&core.JSONField{Name: "title", MaxSize: 8192},
		&core.NumberField{Name: "sort_order", OnlyInt: true},
		&core.BoolField{Name: "enabled"},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_achievement_categories_slug", true, "slug", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create achievement_categories: %w", err)
	}
	return nil
}

func createAchievementDefs(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(achievementDefsTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(achievementDefsTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.JSONField{Name: "title", Required: true, MaxSize: 8192},
		&core.JSONField{Name: "description", MaxSize: 16384},
		&core.TextField{Name: "icon", Max: 64},
		&core.TextField{Name: "image_url", Max: 512},
		&core.TextField{Name: "color", Max: 32},
		&core.TextField{Name: "category_id", Max: 15},
		&core.BoolField{Name: "secret"},
		&core.BoolField{Name: "enabled"},
		&core.NumberField{Name: "sort_order", OnlyInt: true},
		&core.TextField{Name: "condition_type", Required: true, Max: 32},
		// condition_target: topic id (post_in_topic) or category id
		// (post_in_category); empty for every other condition.
		&core.TextField{Name: "condition_target", Max: 15},
		// mode: "single" (one badge, level 0, threshold below) or
		// "levels" (thresholds live in the levels list).
		&core.TextField{Name: "mode", Max: 16},
		&core.NumberField{Name: "threshold", OnlyInt: true},
		// levels: JSON array of {level, threshold, title?, icon?,
		// payload_item_def_id?, payload_award_def_id?,
		// payload_currency?} — payload legs are PER LEVEL here.
		&core.JSONField{Name: "levels", MaxSize: 65536},
		// Top-level payload legs: single mode (defaults otherwise).
		&core.TextField{Name: "payload_item_def_id", Max: 15},
		&core.TextField{Name: "payload_award_def_id", Max: 15},
		&core.NumberField{Name: "payload_currency", OnlyInt: true},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_achievement_defs_category", false, "category_id, sort_order", "")
	collection.AddIndex("idx_achievement_defs_condition", false, "condition_type, enabled", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create achievement_defs: %w", err)
	}
	return nil
}

func createAchievementUnlocks(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(achievementUnlocksTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(achievementUnlocksTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.TextField{Name: "user_id", Required: true, Max: 15},
		&core.TextField{Name: "def_id", Required: true, Max: 15},
		&core.NumberField{Name: "level", OnlyInt: true},
		&core.TextField{Name: "source", Max: 16},
		&core.TextField{Name: "skipped_legs", Max: 128},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_achievement_unlocks_unique", true, "user_id, def_id, level", "")
	collection.AddIndex("idx_achievement_unlocks_user", false, "user_id, created", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create achievement_unlocks: %w", err)
	}
	return nil
}

func revertAchievementsSchema(app core.App) error {
	for _, name := range []string{achievementUnlocksTable, achievementDefsTable, achievementCategoriesTable} {
		col, err := app.FindCollectionByNameOrId(name)
		if err != nil || col == nil {
			continue
		}
		if err := app.Delete(col); err != nil {
			return err
		}
	}
	if col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName); err == nil && col != nil && col.Fields.GetByName("enable_achievements") != nil {
		col.Fields.RemoveByName("enable_achievements")
		if err := app.Save(col); err != nil {
			return err
		}
	}
	return nil
}
