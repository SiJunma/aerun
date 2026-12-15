package migrations

// Migration 1799300000: economy module, phase 1 core
// (CONCEPT_ECONOMY.md §12 phase 1, decisions §13).
//
// Two command-owned collections, one singleton settings row, two cached
// wallet projections on `users`, one feature toggle on `forum_settings`,
// and three permission keys:
//
//   - `economy_settings` — the singleton currency/config row (fixed id
//     `economyconfig01`, the same pattern as `forum_settings`). All
//     currency naming (RU three forms / EN two, §3), display toggles,
//     visibility mode, starting balance, transfer limits, sub-toggles and
//     the forum timezone (day boundary for phase-5 activity triggers, §8)
//     live HERE rather than as columns on forum_settings: twenty toggles
//     as twenty one-field migrations would drown the history, and a
//     dedicated row is read through one clamped loader exactly like
//     loadForumSettings. The master toggle itself still lives on
//     forum_settings (`enable_economy`) because the brief pins it to
//     Настройки → Возможности next to reputation and masks (§2):
//     `loadEconomySettings` combines both rows — forum_settings owns
//     "is the feature on", economy_settings owns "how it behaves", and
//     turning the master off freezes public surfaces and mutations while
//     the admin section stays visible and editable.
//   - `economy_ledger` — the source of truth (§4). One row per movement:
//     type, status, initiator/sender/recipient, signed whole `amount`,
//     `balance_after` (the wallet balance right after this row, §15.8
//     п.2) and `earned_after`, `currency_id` (one currency in v1, column
//     present from day one), source + source_id, reason, a domain
//     `idempotency_key` unique per currency, `reverses_id` for compensating
//     transactions, and `expires_at`/`hold_id` for pending rows. No path
//     edits a balance without writing here; a rollback is a compensating
//     row pointing back through reverses_id, never an edit of history.
//   - `economy_holds` — reservations of a sender's funds for pending
//     transfers (§1, §5). A hold is money promised once; it cannot be
//     promised twice because the spender sums active holds inside the
//     same transaction that creates a new one. Released on acceptance,
//     rejection, expiry or the sender's ban.
//   - `users.economy_balance` / `users.economy_earned_total` — cached
//     projections, exactly like posts_count/reputation: written only by
//     the ledger writer, in the same transaction. `earned_total` is the
//     "заработано всего" status metric (§15.8 п.1): it rises on credits
//     that are income and never falls on spending.
//   - `manage_economy` / `economy_grant` / `view_economy_logs` — the
//     three economy keys (§2), dictionary + system-role reconcile through
//     the 1769400000 repair helpers, vocabulary BEFORE rows.
//
// Relations are plain text ids, not RelationFields — the schema-wide
// convention (profile fields, reactions): a RelationField would break
// when the referenced account is soft-deleted, and the ledger must
// survive its accounts (§11: journal preserved, anonymised).
//
// All rules nil (lockBrowserRules): the browser never touches these
// collections; every read/write goes through /api/aerun/*.
//
// The down migration removes the collections and the added columns; the
// permission dictionary keeps its keys (1769500000 reasoning: stored rows
// may still carry them, and removing dictionary values would break
// validation on the next save).

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

const (
	economySettingsTable = "economy_settings"
	economyLedgerTable   = "economy_ledger"
	economyHoldsTable    = "economy_holds"
	// economySettingsID is the fixed id of the singleton row, mirroring
	// forumSettingsID ("forumsettings01").
	economySettingsID = "economyconfig01"
)

func init() {
	m.Register(applyEconomyCoreSchema, revertEconomyCoreSchema)
}

func applyEconomyCoreSchema(app core.App) error {
	if err := applyEconomySettingsToggle(app); err != nil {
		return fmt.Errorf("forum_settings enable_economy: %w", err)
	}
	if err := createEconomySettingsCollection(app); err != nil {
		return fmt.Errorf("economy_settings: %w", err)
	}
	if err := createEconomyLedgerCollection(app); err != nil {
		return fmt.Errorf("economy_ledger: %w", err)
	}
	if err := createEconomyHoldsCollection(app); err != nil {
		return fmt.Errorf("economy_holds: %w", err)
	}
	if err := applyEconomyUserColumns(app); err != nil {
		return fmt.Errorf("users economy columns: %w", err)
	}
	if err := repairRolePermissionDictionary(app); err != nil {
		return fmt.Errorf("roles permissions dictionary: %w", err)
	}
	if err := reconcileSystemRolePermissions(app); err != nil {
		return fmt.Errorf("roles permissions reconcile: %w", err)
	}
	return nil
}

// applyEconomySettingsToggle adds `enable_economy` to forum_settings
// (default false — a feature this size is never on by upgrade; the admin
// turns it on deliberately) without seeding a value onto the singleton:
// the column default is the truth until someone switches it on.
func applyEconomySettingsToggle(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("%s: %w", forumSettingsCollectionName, err)
	}
	if col.Fields.GetByName("enable_economy") != nil {
		return nil
	}
	ensureField(col, &core.BoolField{Name: "enable_economy"})
	if err := app.Save(col); err != nil {
		return fmt.Errorf("save forum_settings enable_economy field: %w", err)
	}
	return nil
}

func createEconomySettingsCollection(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economySettingsTable); err == nil && existing != nil {
		return seedEconomySettingsRow(app, existing)
	}
	collection := core.NewBaseCollection(economySettingsTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		// Currency naming (§3): RU three forms, EN two.
		&core.TextField{Name: "name_ru_one", Max: 32},
		&core.TextField{Name: "name_ru_few", Max: 32},
		&core.TextField{Name: "name_ru_many", Max: 32},
		&core.TextField{Name: "name_en_one", Max: 32},
		&core.TextField{Name: "name_en_other", Max: 32},
		&core.TextField{Name: "symbol", Max: 8},
		&core.TextField{Name: "icon_emoji", Max: 32},
		&core.TextField{Name: "icon_url", Max: 512},
		&core.TextField{Name: "icon_color", Max: 32},
		// Display toggles (§3): profile tile is always on while the
		// feature is on; posts/members/navbar are independent toggles.
		&core.BoolField{Name: "show_in_posts"},
		&core.BoolField{Name: "show_in_members"},
		&core.BoolField{Name: "show_in_navbar"},
		// Balance visibility: all / members / owner_staff (default members).
		&core.TextField{Name: "balance_visibility", Max: 16},
		// Starting balance for new accounts; 0 = none.
		&core.NumberField{Name: "starting_balance", OnlyInt: true},
		// Transfer limits (§3): 0 = unlimited.
		&core.NumberField{Name: "max_transfer_amount", OnlyInt: true},
		&core.NumberField{Name: "daily_transfer_limit", OnlyInt: true},
		// Sub-toggles (§2): each subsystem freezes independently.
		&core.BoolField{Name: "enable_transfers"},
		&core.BoolField{Name: "enable_shop"},
		&core.BoolField{Name: "enable_inventory"},
		&core.BoolField{Name: "enable_automation"},
		&core.BoolField{Name: "enable_awards"},
		// Forum timezone (IANA): the day boundary for phase-5 activity
		// triggers and streaks (§8) — the forum's, never the visitor's.
		&core.TextField{Name: "forum_timezone", Max: 64},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_settings: %w", err)
	}
	return seedEconomySettingsRow(app, collection)
}

// seedEconomySettingsRow writes the singleton with the seeded defaults on
// first creation only; a retried migration never overwrites an admin's edits.
func seedEconomySettingsRow(app core.App, collection *core.Collection) error {
	if existing, err := app.FindRecordById(economySettingsTable, economySettingsID); err == nil && existing != nil {
		return nil
	}
	record := core.NewRecord(collection)
	record.Set("id", economySettingsID)
	record.Set("name_ru_one", "монета")
	record.Set("name_ru_few", "монеты")
	record.Set("name_ru_many", "монет")
	record.Set("name_en_one", "coin")
	record.Set("name_en_other", "coins")
	record.Set("balance_visibility", "members")
	record.Set("starting_balance", 0)
	record.Set("show_in_posts", true)
	record.Set("show_in_members", false)
	record.Set("show_in_navbar", false)
	record.Set("enable_transfers", true)
	record.Set("enable_shop", true)
	record.Set("enable_inventory", true)
	record.Set("enable_automation", true)
	record.Set("enable_awards", true)
	record.Set("forum_timezone", "UTC")
	if err := app.Save(record); err != nil {
		return fmt.Errorf("seed economy_settings row: %w", err)
	}
	return nil
}

func createEconomyLedgerCollection(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyLedgerTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyLedgerTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "type", Required: true, Max: 32},
		&core.TextField{Name: "status", Required: true, Max: 16},
		&core.TextField{Name: "currency_id", Required: true, Max: 32},
		// Parties (§4): initiator triggered the command; sender loses the
		// money, recipient gains it. For a mint (admin grant, rule reward,
		// starting balance) sender is empty and the amount is pure
		// emission; for a sink (shop purchase to the forum) recipient is
		// empty.
		&core.TextField{Name: "initiator_id", Max: 15},
		&core.TextField{Name: "sender_id", Max: 15},
		&core.TextField{Name: "recipient_id", Max: 15},
		// Signed whole amount: positive = recipient gains, negative =
		// sender loses. A two-wallet movement writes two legs (debit +
		// credit) sharing source/source_id; each leg's balance_after is
		// ITS wallet's balance right after that leg (§15.8 п.2).
		&core.NumberField{Name: "amount", OnlyInt: true},
		// The wallet balance and earned-total right after this row
		// (§15.8 п.2) — dispute resolution without resumming history.
		&core.NumberField{Name: "balance_after", OnlyInt: true},
		&core.NumberField{Name: "earned_after", OnlyInt: true},
		&core.TextField{Name: "source", Required: true, Max: 32},
		&core.TextField{Name: "source_id", Max: 64},
		&core.TextField{Name: "reason", Max: 512},
		// Domain idempotency (§4, brief invariant): a repeated logical
		// mutation (rule grant, retroactive pass, raffle payout) returns
		// this row instead of writing a second. Unique per currency;
		// empty never collides because the partial index excludes ''.
		&core.TextField{Name: "idempotency_key", Max: 255},
		// Compensating transactions (§4): a reversal points at the row
		// it undoes; the original is never edited.
		&core.TextField{Name: "reverses_id", Max: 15},
		// Pending rows (transfer offers): the money sits in a hold until
		// accept/reject/expiry. hold_id links the reservation; the row's
		// status moves pending -> completed/cancelled/expired.
		&core.TextField{Name: "hold_id", Max: 15},
		&core.DateField{Name: "expires_at"},
		// Rule version snapshot (phase 5): the earning amount is frozen
		// at grant time so editing a rule never rewrites history (§8).
		&core.TextField{Name: "rule_snapshot", Max: 64},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_ledger_idem", true, "currency_id, idempotency_key", "idempotency_key != ''")
	collection.AddIndex("idx_economy_ledger_recipient", false, "recipient_id, created", "")
	collection.AddIndex("idx_economy_ledger_sender", false, "sender_id, created", "")
	collection.AddIndex("idx_economy_ledger_status", false, "status, expires_at", "")
	collection.AddIndex("idx_economy_ledger_source", false, "source, source_id", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_ledger: %w", err)
	}
	return nil
}

func createEconomyHoldsCollection(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyHoldsTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyHoldsTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "user_id", Required: true, Max: 15},
		&core.TextField{Name: "currency_id", Required: true, Max: 32},
		&core.NumberField{Name: "amount", OnlyInt: true},
		&core.TextField{Name: "status", Required: true, Max: 16},
		&core.TextField{Name: "source", Max: 32},
		&core.TextField{Name: "source_id", Max: 64},
		&core.DateField{Name: "expires_at"},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_holds_user", false, "user_id, status", "")
	collection.AddIndex("idx_economy_holds_expiry", false, "status, expires_at", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_holds: %w", err)
	}
	return nil
}

// applyEconomyUserColumns adds the two cached wallet projections to users.
// They start at 0; the ledger writer is the only writer reaching them.
func applyEconomyUserColumns(app core.App) error {
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return fmt.Errorf("users: %w", err)
	}
	ensureField(users, &core.NumberField{Name: "economy_balance", OnlyInt: true})
	ensureField(users, &core.NumberField{Name: "economy_earned_total", OnlyInt: true})
	if err := app.Save(users); err != nil {
		return fmt.Errorf("users economy columns: %w", err)
	}
	return nil
}

func revertEconomyCoreSchema(app core.App) error {
	for _, name := range []string{economyHoldsTable, economyLedgerTable, economySettingsTable} {
		col, err := app.FindCollectionByNameOrId(name)
		if err != nil || col == nil {
			continue
		}
		if err := app.Delete(col); err != nil {
			return err
		}
	}
	if users, err := app.FindCollectionByNameOrId("users"); err == nil && users != nil {
		users.Fields.RemoveByName("economy_balance")
		users.Fields.RemoveByName("economy_earned_total")
		if err := app.Save(users); err != nil {
			return err
		}
	}
	if col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName); err == nil && col != nil && col.Fields.GetByName("enable_economy") != nil {
		col.Fields.RemoveByName("enable_economy")
		if err := app.Save(col); err != nil {
			return err
		}
	}
	// The permission dictionary deliberately keeps its keys (see header).
	return nil
}
