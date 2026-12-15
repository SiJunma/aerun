package migrations

// Migration 1799500000: economy shop (CONCEPT_ECONOMY.md §6, phase 3).
//
//   - `economy_shop_categories` — merchant categories with a revenue
//     beneficiary slot (§15.1: category beneficiary — revenue goes to one
//     account; forum-owned categories leave it empty, a sink).
//   - `economy_goods` — products: bilingual names, price, stock (null =
//     unlimited), per-user limit, availability window, requirements
//     (role / min posts / required award), visibility roles, sell-back
//     price and its window, and the delivery kind:
//       profile_field — entitlement value worn on a custom field (§6):
//         the field must have owner_can_edit=false, otherwise the value
//         could be forged by typing the same CSS class.
//       item    — inventory instance (phase 4).
//       award   — badge grant (phase 6).
//       nickname_color / mask_slot / nickname_token / status_style —
//         the approved §13 п.17 variants, all entitlement-backed.
//   - `economy_orders` — purchases: buyer (payer), recipient (gift
//     target), anonymous flag, gift message, ledger legs, status
//     (completed / refunded). A refund reverses the legs and revokes the
//     delivery — admin-only (§6: возврат только администрацией).
//   - `economy_entitlements` — ownership rights: (user, kind, key) with
//     the worn value, source order, and an active flag. The server
//     validates entitlement before wearing a profile-field value or a
//     nickname colour; spent tokens deactivate instead of deleting, so
//     the audit trail (who bought what, when) survives.
//
// All rules nil; relations are plain text ids (schema convention).

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

const (
	economyShopCategoriesTable = "economy_shop_categories"
	economyGoodsTable          = "economy_goods"
	economyOrdersTable         = "economy_orders"
	economyEntitlementsTable   = "economy_entitlements"
)

func init() {
	m.Register(applyEconomyShopSchema, revertEconomyShopSchema)
}

func applyEconomyShopSchema(app core.App) error {
	if err := createEconomyShopCategories(app); err != nil {
		return fmt.Errorf("economy_shop_categories: %w", err)
	}
	if err := createEconomyGoods(app); err != nil {
		return fmt.Errorf("economy_goods: %w", err)
	}
	if err := createEconomyOrders(app); err != nil {
		return fmt.Errorf("economy_orders: %w", err)
	}
	if err := createEconomyEntitlements(app); err != nil {
		return fmt.Errorf("economy_entitlements: %w", err)
	}
	return nil
}

func createEconomyShopCategories(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyShopCategoriesTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyShopCategoriesTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "slug", Required: true, Max: 64},
		&core.JSONField{Name: "title", MaxSize: 8192},
		&core.TextField{Name: "beneficiary_id", Max: 15},
		&core.NumberField{Name: "sort_order", OnlyInt: true},
		&core.BoolField{Name: "enabled"},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_shop_categories_slug", true, "slug", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_shop_categories: %w", err)
	}
	return nil
}

func createEconomyGoods(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyGoodsTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyGoodsTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "category_id", Max: 15},
		&core.JSONField{Name: "title", Required: true, MaxSize: 8192},
		&core.JSONField{Name: "description", MaxSize: 16384},
		&core.TextField{Name: "image_url", Max: 512},
		&core.NumberField{Name: "price", OnlyInt: true},
		&core.NumberField{Name: "stock", OnlyInt: true},
		&core.BoolField{Name: "unlimited_stock"},
		&core.NumberField{Name: "per_user_limit", OnlyInt: true},
		&core.DateField{Name: "available_from"},
		&core.DateField{Name: "available_until"},
		&core.TextField{Name: "required_role", Max: 32},
		&core.NumberField{Name: "min_posts", OnlyInt: true},
		&core.TextField{Name: "required_award_id", Max: 15},
		&core.JSONField{Name: "visible_roles", MaxSize: 8192},
		&core.NumberField{Name: "sort_order", OnlyInt: true},
		&core.BoolField{Name: "enabled"},
		&core.TextField{Name: "kind", Required: true, Max: 32},
		&core.TextField{Name: "profile_field_key", Max: 64},
		&core.TextField{Name: "profile_field_value", Max: 512},
		&core.TextField{Name: "item_def_id", Max: 15},
		&core.TextField{Name: "award_def_id", Max: 15},
		&core.TextField{Name: "style_value", Max: 512},
		&core.TextField{Name: "token_key", Max: 64},
		&core.NumberField{Name: "sellback_price", OnlyInt: true},
		&core.DateField{Name: "sellback_until"},
		&core.NumberField{Name: "restock_interval_hours", OnlyInt: true},
		&core.NumberField{Name: "restock_amount", OnlyInt: true},
		&core.DateField{Name: "last_restocked_at"},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_goods_category", false, "category_id, sort_order", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_goods: %w", err)
	}
	return nil
}

func createEconomyOrders(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyOrdersTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyOrdersTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "good_id", Required: true, Max: 15},
		&core.TextField{Name: "buyer_id", Required: true, Max: 15},
		&core.TextField{Name: "recipient_id", Max: 15},
		&core.BoolField{Name: "anonymous"},
		&core.TextField{Name: "gift_message", Max: 512},
		&core.NumberField{Name: "price", OnlyInt: true},
		&core.TextField{Name: "status", Required: true, Max: 16},
		&core.TextField{Name: "ledger_id", Max: 15},
		&core.TextField{Name: "refund_ledger_id", Max: 15},
		&core.TextField{Name: "idempotency_key", Max: 255},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_orders_idem", true, "idempotency_key", "idempotency_key != ''")
	collection.AddIndex("idx_economy_orders_buyer", false, "buyer_id, created", "")
	collection.AddIndex("idx_economy_orders_recipient", false, "recipient_id, created", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_orders: %w", err)
	}
	return nil
}

func createEconomyEntitlements(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyEntitlementsTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyEntitlementsTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "user_id", Required: true, Max: 15},
		&core.TextField{Name: "kind", Required: true, Max: 32},
		&core.TextField{Name: "key", Required: true, Max: 128},
		&core.TextField{Name: "value", Max: 512},
		&core.TextField{Name: "good_id", Max: 15},
		&core.TextField{Name: "order_id", Max: 15},
		&core.BoolField{Name: "active"},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_entitlements_user", false, "user_id, kind, active", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_entitlements: %w", err)
	}
	return nil
}

func revertEconomyShopSchema(app core.App) error {
	for _, name := range []string{economyEntitlementsTable, economyOrdersTable, economyGoodsTable, economyShopCategoriesTable} {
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
