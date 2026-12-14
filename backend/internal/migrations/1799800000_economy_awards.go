package migrations

// Migration 1799800000: economy awards (CONCEPT_ECONOMY.md §9, phase 6).
//
//   - `economy_award_categories` — award groupings for the profile grid.
//   - `economy_award_defs` — definitions: bilingual title/description,
//     icon/image, color, rarity tier (shared with the inventory tier
//     list), category, repeatable (counter) vs one-time, secret (hidden
//     until earned), grant mode (manual/auto/both — informational for
//     the admin UI; enforcement lives in the grant paths).
//   - `economy_awards` — grant rows: user, definition, source
//     (manual/rule/shop/admin), source_id, reason, level counter for
//     repeatables, revoked flag (revocation marks, never deletes — the
//     journal keeps the history, §9 «всё в журнале»).
//
// Progress/levels/pinned-in-posts are deliberately NOT built (§13 п.8);
// the metrics model from phase 5 is the future progress source.

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

const (
	economyAwardCategoriesTable = "economy_award_categories"
	economyAwardDefsTable       = "economy_award_defs"
	economyAwardsTable          = "economy_awards"
)

func init() {
	m.Register(applyEconomyAwardsSchema, revertEconomyAwardsSchema)
}

func applyEconomyAwardsSchema(app core.App) error {
	if err := createEconomyAwardCategories(app); err != nil {
		return fmt.Errorf("economy_award_categories: %w", err)
	}
	if err := createEconomyAwardDefs(app); err != nil {
		return fmt.Errorf("economy_award_defs: %w", err)
	}
	if err := createEconomyAwards(app); err != nil {
		return fmt.Errorf("economy_awards: %w", err)
	}
	return nil
}

func createEconomyAwardCategories(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyAwardCategoriesTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyAwardCategoriesTable)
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
	collection.AddIndex("idx_economy_award_categories_slug", true, "slug", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_award_categories: %w", err)
	}
	return nil
}

func createEconomyAwardDefs(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyAwardDefsTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyAwardDefsTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.JSONField{Name: "title", Required: true, MaxSize: 8192},
		&core.JSONField{Name: "description", MaxSize: 16384},
		&core.TextField{Name: "icon", Max: 64},
		&core.TextField{Name: "image_url", Max: 512},
		&core.TextField{Name: "color", Max: 32},
		&core.TextField{Name: "rarity_tier", Max: 32},
		&core.TextField{Name: "category_id", Max: 15},
		&core.BoolField{Name: "repeatable"},
		&core.BoolField{Name: "secret"},
		&core.TextField{Name: "grant_mode", Max: 16},
		&core.BoolField{Name: "enabled"},
		&core.NumberField{Name: "sort_order", OnlyInt: true},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_award_defs_category", false, "category_id, sort_order", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_award_defs: %w", err)
	}
	return nil
}

func createEconomyAwards(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyAwardsTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyAwardsTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.TextField{Name: "user_id", Required: true, Max: 15},
		&core.TextField{Name: "award_def_id", Required: true, Max: 15},
		&core.TextField{Name: "source", Max: 32},
		&core.TextField{Name: "source_id", Max: 64},
		&core.TextField{Name: "reason", Max: 512},
		&core.NumberField{Name: "level", OnlyInt: true},
		&core.BoolField{Name: "revoked"},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_awards_user", false, "user_id, created", "")
	collection.AddIndex("idx_economy_awards_def", false, "award_def_id, revoked", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_awards: %w", err)
	}
	return nil
}

func revertEconomyAwardsSchema(app core.App) error {
	for _, name := range []string{economyAwardsTable, economyAwardDefsTable, economyAwardCategoriesTable} {
		col, err := app.FindCollectionByNameOrId(name)
		if err != nil || col == nil {
			continue
		}
		if err := app.Delete(col); err != nil {
			return err
		}
	}
	return nil
}
