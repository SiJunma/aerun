package migrations

// Migration 1799600000: economy inventory (CONCEPT_ECONOMY.md §7, phase 4).
//
//   - `economy_item_defs` — item definitions: bilingual name/description,
//     icon, rarity tier (key into the configurable tier list in
//     economy_settings-shaped JSON on the row: `rarity_tier` names a tier
//     whose color/label live in economy_rarity_tiers), display-only role
//     attributes (`attributes` JSON, no mechanics in v1), flags (§7):
//     can_gift / tradeable (reserved — trade is later, flag now) /
//     sellable_back / destructible / account_bound, and an equip slot
//     (profile display, and in posts when the owner opts in).
//   - `economy_rarity_tiers` — configurable rarity tiers with colors:
//     key, bilingual label, color token, sort order.
//   - `economy_items` — instances: owner (ACCOUNT, never a mask — §1),
//     definition, quantity for stackables (unique items are single rows
//     with a serial), origin (shop / gift / admin / raffle / rule),
//     origin_id, equipped slot ("" = not equipped), destroyed flag.
//   - `economy_item_history` — ownership chain: from/to accounts, the
//     transaction that moved it, quantity, timestamp. Gifts and shop
//     deliveries append here; the current owner lives on the item row.
//
// All rules nil; relations are plain text ids (schema convention), so a
// soft-deleted account's items and history survive for the journal (§11).

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

const (
	economyItemDefsTable    = "economy_item_defs"
	economyRarityTiersTable = "economy_rarity_tiers"
	economyItemsTable       = "economy_items"
	economyItemHistoryTable = "economy_item_history"
)

func init() {
	m.Register(applyEconomyInventorySchema, revertEconomyInventorySchema)
}

func applyEconomyInventorySchema(app core.App) error {
	if err := createEconomyRarityTiers(app); err != nil {
		return fmt.Errorf("economy_rarity_tiers: %w", err)
	}
	if err := createEconomyItemDefs(app); err != nil {
		return fmt.Errorf("economy_item_defs: %w", err)
	}
	if err := createEconomyItems(app); err != nil {
		return fmt.Errorf("economy_items: %w", err)
	}
	if err := createEconomyItemHistory(app); err != nil {
		return fmt.Errorf("economy_item_history: %w", err)
	}
	return nil
}

func createEconomyRarityTiers(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyRarityTiersTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyRarityTiersTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "key", Required: true, Max: 32},
		&core.JSONField{Name: "label", MaxSize: 8192},
		&core.TextField{Name: "color", Max: 32},
		&core.NumberField{Name: "sort_order", OnlyInt: true},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_rarity_key", true, "key", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_rarity_tiers: %w", err)
	}
	// Seed the five classic tiers.
	seeds := []struct {
		key, color string
		label      map[string]string
		order      int
	}{
		{"common", "secondary", map[string]string{"en": "Common", "ru": "Обычный"}, 0},
		{"uncommon", "success", map[string]string{"en": "Uncommon", "ru": "Необычный"}, 1},
		{"rare", "primary", map[string]string{"en": "Rare", "ru": "Редкий"}, 2},
		{"epic", "dark", map[string]string{"en": "Epic", "ru": "Эпический"}, 3},
		{"legendary", "danger", map[string]string{"en": "Legendary", "ru": "Легендарный"}, 4},
	}
	for _, seed := range seeds {
		row := core.NewRecord(collection)
		row.Set("key", seed.key)
		row.Set("label", seed.label)
		row.Set("color", seed.color)
		row.Set("sort_order", seed.order)
		if err := app.Save(row); err != nil {
			return fmt.Errorf("seed rarity tier %s: %w", seed.key, err)
		}
	}
	return nil
}

func createEconomyItemDefs(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyItemDefsTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyItemDefsTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.JSONField{Name: "name", Required: true, MaxSize: 8192},
		&core.JSONField{Name: "description", MaxSize: 16384},
		&core.TextField{Name: "icon", Max: 64},
		&core.TextField{Name: "image_url", Max: 512},
		&core.TextField{Name: "rarity_tier", Max: 32},
		&core.JSONField{Name: "attributes", MaxSize: 16384},
		&core.BoolField{Name: "stackable"},
		&core.BoolField{Name: "can_gift"},
		&core.BoolField{Name: "tradeable"},
		&core.BoolField{Name: "sellable_back"},
		&core.BoolField{Name: "destructible"},
		&core.BoolField{Name: "account_bound"},
		&core.TextField{Name: "equip_slot", Max: 32},
		&core.BoolField{Name: "enabled"},
		&core.NumberField{Name: "sort_order", OnlyInt: true},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_item_defs_rarity", false, "rarity_tier", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_item_defs: %w", err)
	}
	return nil
}

func createEconomyItems(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyItemsTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyItemsTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "owner_id", Required: true, Max: 15},
		&core.TextField{Name: "item_def_id", Required: true, Max: 15},
		&core.NumberField{Name: "quantity", OnlyInt: true},
		&core.TextField{Name: "serial", Max: 64},
		&core.TextField{Name: "origin", Max: 32},
		&core.TextField{Name: "origin_id", Max: 64},
		&core.TextField{Name: "equipped_slot", Max: 32},
		&core.BoolField{Name: "destroyed"},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_items_owner", false, "owner_id, item_def_id, destroyed", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_items: %w", err)
	}
	return nil
}

func createEconomyItemHistory(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyItemHistoryTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyItemHistoryTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.TextField{Name: "item_id", Required: true, Max: 15},
		&core.TextField{Name: "item_def_id", Max: 15},
		&core.TextField{Name: "from_user_id", Max: 15},
		&core.TextField{Name: "to_user_id", Required: true, Max: 15},
		&core.NumberField{Name: "quantity", OnlyInt: true},
		&core.TextField{Name: "reason", Max: 32},
		&core.TextField{Name: "origin_id", Max: 64},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_item_history_item", false, "item_id, created", "")
	collection.AddIndex("idx_economy_item_history_user", false, "to_user_id, created", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_item_history: %w", err)
	}
	return nil
}

func revertEconomyInventorySchema(app core.App) error {
	for _, name := range []string{economyItemHistoryTable, economyItemsTable, economyItemDefsTable, economyRarityTiersTable} {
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
