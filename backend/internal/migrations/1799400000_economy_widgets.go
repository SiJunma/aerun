package migrations

// Migration 1799400000: economy widgets (CONCEPT_ECONOMY.md §5, phase 2).
//
// A widget is a separate entity bound to a post, never text in the post:
// quoting a post does not duplicate it, deleting the post cancels its
// pending widgets with their holds returned (§5).
//
//   - `economy_widgets` — one row per widget: kind (offer / request /
//     donation / accrual / raffle), status lifecycle shared with the
//     ledger (pending / completed / cancelled / expired / rejected),
//     creator/recipient (account ids, never masks), amount economics per
//     kind (fixed offer amount, donation goal/ceiling), expiry for offers,
//     and a JSON `spec` carrying the kind-specific payload (raffle pool,
//     donation allowances, accrual reason). The amount columns stay
//     numeric so the journal can filter without decoding JSON.
//   - `economy_widget_donations` — one row per contribution to a public
//     collection: donor, amount, visibility of the amount, message.
//   - `economy_raffle_tickets` — one row per pulled ticket: the pool slot
//     taken atomically (a UNIQUE(widget, slot) is the no-return guarantee
//     of §5.1), the prize kind/value, and the ledger leg that paid it.
//   - `economy_redeem_codes` — event codes (§15.8 п.6): a code string,
//     amount/items it grants, per-code limit and window. The hash is
//     stored, never the plaintext: an export leak must not mint money.
//   - `posts.economy_widget_spec` — the DRAFT-side specification: a draft
//     stores the widget it intends to activate; publication activates it
//     atomically in the publish transaction (§5). NULL on published posts
//     that never carried one (the widget row itself is the activation).
//
// All rules nil (server-only), relations plain text ids — the schema-wide
// convention. Down removes the collections and the post column; the
// ledger rows widgets produced stay (they are history).

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

const (
	economyWidgetsTable   = "economy_widgets"
	economyDonationsTable = "economy_widget_donations"
	economyTicketsTable   = "economy_raffle_tickets"
	economyRedeemTable    = "economy_redeem_codes"
)

func init() {
	m.Register(applyEconomyWidgetsSchema, revertEconomyWidgetsSchema)
}

func applyEconomyWidgetsSchema(app core.App) error {
	if err := createEconomyWidgetsCollection(app); err != nil {
		return fmt.Errorf("economy_widgets: %w", err)
	}
	if err := createEconomyDonationsCollection(app); err != nil {
		return fmt.Errorf("economy_widget_donations: %w", err)
	}
	if err := createEconomyTicketsCollection(app); err != nil {
		return fmt.Errorf("economy_raffle_tickets: %w", err)
	}
	if err := createEconomyRedeemCollection(app); err != nil {
		return fmt.Errorf("economy_redeem_codes: %w", err)
	}
	if err := applyEconomyPostColumn(app); err != nil {
		return fmt.Errorf("posts economy column: %w", err)
	}
	return nil
}

func createEconomyWidgetsCollection(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyWidgetsTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyWidgetsTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "kind", Required: true, Max: 16},
		&core.TextField{Name: "status", Required: true, Max: 16},
		&core.TextField{Name: "post_id", Required: true, Max: 15},
		&core.TextField{Name: "topic_id", Max: 15},
		&core.TextField{Name: "creator_id", Required: true, Max: 15},
		&core.TextField{Name: "recipient_id", Max: 15},
		&core.NumberField{Name: "amount", OnlyInt: true},
		&core.NumberField{Name: "goal_amount", OnlyInt: true},
		&core.NumberField{Name: "collected_amount", OnlyInt: true},
		&core.TextField{Name: "hold_id", Max: 15},
		&core.TextField{Name: "ledger_id", Max: 15},
		&core.DateField{Name: "expires_at"},
		&core.TextField{Name: "caption", Max: 512},
		&core.JSONField{Name: "spec", MaxSize: 32768},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_widgets_post", false, "post_id, status", "")
	collection.AddIndex("idx_economy_widgets_creator", false, "creator_id, created", "")
	collection.AddIndex("idx_economy_widgets_recipient", false, "recipient_id, status", "")
	collection.AddIndex("idx_economy_widgets_expiry", false, "status, expires_at", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_widgets: %w", err)
	}
	return nil
}

func createEconomyDonationsCollection(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyDonationsTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyDonationsTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.TextField{Name: "widget_id", Required: true, Max: 15},
		&core.TextField{Name: "donor_id", Required: true, Max: 15},
		&core.NumberField{Name: "amount", OnlyInt: true},
		&core.BoolField{Name: "amount_hidden"},
		&core.TextField{Name: "message", Max: 512},
		&core.TextField{Name: "ledger_id", Max: 15},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_donations_widget", false, "widget_id, created", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_widget_donations: %w", err)
	}
	return nil
}

func createEconomyTicketsCollection(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyTicketsTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyTicketsTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.TextField{Name: "widget_id", Required: true, Max: 15},
		&core.TextField{Name: "user_id", Required: true, Max: 15},
		// The pool slot (0..total-1) this ticket took. UNIQUE(widget, slot)
		// is the §5.1 atomicity: one prize can never be drawn twice, and a
		// slot taken by a rolled-back draw leaves no row to collide with.
		&core.NumberField{Name: "slot", OnlyInt: true},
		&core.TextField{Name: "prize_kind", Required: true, Max: 16},
		&core.NumberField{Name: "prize_amount", OnlyInt: true},
		&core.TextField{Name: "prize_ref", Max: 64},
		&core.TextField{Name: "ledger_id", Max: 15},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_tickets_unique", true, "widget_id, slot", "")
	collection.AddIndex("idx_economy_tickets_user", false, "widget_id, user_id", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_raffle_tickets: %w", err)
	}
	return nil
}

func createEconomyRedeemCollection(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyRedeemTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyRedeemTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "code_hash", Required: true, Max: 128},
		&core.NumberField{Name: "amount", OnlyInt: true},
		&core.NumberField{Name: "redemptions", OnlyInt: true},
		&core.NumberField{Name: "max_redemptions", OnlyInt: true},
		&core.DateField{Name: "starts_at"},
		&core.DateField{Name: "expires_at"},
		&core.BoolField{Name: "enabled"},
		&core.TextField{Name: "created_by", Max: 15},
		&core.TextField{Name: "reason", Max: 512},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_redeem_hash", true, "code_hash", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_redeem_codes: %w", err)
	}
	return nil
}

// applyEconomyPostColumn adds the draft-side widget specification to
// posts: JSON, NULL until a draft names the widget it will activate.
func applyEconomyPostColumn(app core.App) error {
	posts, err := app.FindCollectionByNameOrId("posts")
	if err != nil {
		return fmt.Errorf("posts: %w", err)
	}
	ensureField(posts, &core.JSONField{Name: "economy_widget_spec", MaxSize: 32768})
	if err := app.Save(posts); err != nil {
		return fmt.Errorf("save posts economy_widget_spec: %w", err)
	}
	return nil
}

func revertEconomyWidgetsSchema(app core.App) error {
	for _, name := range []string{economyTicketsTable, economyDonationsTable, economyRedeemTable, economyWidgetsTable} {
		col, err := app.FindCollectionByNameOrId(name)
		if err != nil || col == nil {
			continue
		}
		if err := app.Delete(col); err != nil {
			return err
		}
	}
	if posts, err := app.FindCollectionByNameOrId("posts"); err == nil && posts != nil {
		posts.Fields.RemoveByName("economy_widget_spec")
		if err := app.Save(posts); err != nil {
			return err
		}
	}
	return nil
}
