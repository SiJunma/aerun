package migrations

// Migration 1799700000: economy automation (CONCEPT_ECONOMY.md §8, phase 5).
//
//   - `economy_rules` — declarative accrual rules: trigger + conditions
//     (JSON: место/рубеж/тип per §15.8 п.4) + rewards (JSON: currency
//     fixed/range/per-sign, item, award) + limits (frequency Nth action,
//     per-user caps total/day, cooldown, chance bps, once-per scope,
//     best|all mode, moderation queue flag). `version` bumps on edit;
//     every grant snapshots the rule version it fired under (§8).
//   - `economy_events` — the automation outbox (§8, decision 14): source
//     events written inside the publishing transaction; a cron worker
//     applies rules asynchronously and idempotently
//     (event + rule + user), so a broken rule never fails a post.
//   - `economy_rule_grants` — one row per applied reward: rule version
//     snapshot, event ref, amount/item, ledger link, clawback state.
//   - `economy_user_metrics` — per-account counters (posts, game posts,
//     total signs, topics, active days, current streak, last active
//     forum day): the shared metric model for rules now and award
//     progress later (§9, decision 21).
//
// All rules nil; relations are plain text ids (schema convention).

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

const (
	economyRulesTable       = "economy_rules"
	economyEventsTable      = "economy_events"
	economyRuleGrantsTable  = "economy_rule_grants"
	economyUserMetricsTable = "economy_user_metrics"
)

func init() {
	m.Register(applyEconomyAutomationSchema, revertEconomyAutomationSchema)
}

func applyEconomyAutomationSchema(app core.App) error {
	if err := createEconomyRules(app); err != nil {
		return fmt.Errorf("economy_rules: %w", err)
	}
	if err := createEconomyEvents(app); err != nil {
		return fmt.Errorf("economy_events: %w", err)
	}
	if err := createEconomyRuleGrants(app); err != nil {
		return fmt.Errorf("economy_rule_grants: %w", err)
	}
	if err := createEconomyUserMetrics(app); err != nil {
		return fmt.Errorf("economy_user_metrics: %w", err)
	}
	return nil
}

func createEconomyRules(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyRulesTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyRulesTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.JSONField{Name: "title", Required: true, MaxSize: 8192},
		&core.TextField{Name: "trigger", Required: true, Max: 32},
		&core.JSONField{Name: "conditions", MaxSize: 16384},
		&core.JSONField{Name: "rewards", MaxSize: 16384},
		&core.NumberField{Name: "frequency_every", OnlyInt: true},
		&core.NumberField{Name: "cap_total_per_user", OnlyInt: true},
		&core.NumberField{Name: "cap_per_day_per_user", OnlyInt: true},
		&core.NumberField{Name: "cooldown_hours", OnlyInt: true},
		&core.NumberField{Name: "chance_bps", OnlyInt: true},
		&core.TextField{Name: "once_per", Max: 16},
		&core.TextField{Name: "mode", Max: 8},
		&core.BoolField{Name: "moderated"},
		&core.BoolField{Name: "enabled"},
		&core.NumberField{Name: "version", OnlyInt: true},
		&core.NumberField{Name: "sort_order", OnlyInt: true},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_rules_trigger", false, "trigger, enabled", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_rules: %w", err)
	}
	return nil
}

func createEconomyEvents(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyEventsTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyEventsTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.TextField{Name: "type", Required: true, Max: 32},
		&core.TextField{Name: "user_id", Max: 15},
		&core.TextField{Name: "post_id", Max: 15},
		&core.TextField{Name: "topic_id", Max: 15},
		&core.TextField{Name: "category_id", Max: 15},
		&core.JSONField{Name: "payload", MaxSize: 16384},
		&core.TextField{Name: "status", Max: 16},
		&core.TextField{Name: "last_error", Max: 512},
		&core.NumberField{Name: "attempts", OnlyInt: true},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_events_status", false, "status, created", "")
	collection.AddIndex("idx_economy_events_user", false, "user_id, created", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_events: %w", err)
	}
	return nil
}

func createEconomyRuleGrants(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyRuleGrantsTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyRuleGrantsTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.TextField{Name: "rule_id", Required: true, Max: 15},
		&core.NumberField{Name: "rule_version", OnlyInt: true},
		&core.TextField{Name: "event_id", Max: 15},
		&core.TextField{Name: "user_id", Required: true, Max: 15},
		&core.TextField{Name: "post_id", Max: 15},
		&core.TextField{Name: "topic_id", Max: 15},
		&core.NumberField{Name: "amount", OnlyInt: true},
		&core.TextField{Name: "item_def_id", Max: 15},
		&core.TextField{Name: "award_def_id", Max: 15},
		&core.TextField{Name: "ledger_id", Max: 15},
		&core.TextField{Name: "status", Max: 16},
		&core.TextField{Name: "idempotency_key", Max: 128},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_rule_grants_idem", true, "idempotency_key", "idempotency_key != ''")
	collection.AddIndex("idx_economy_rule_grants_rule_user", false, "rule_id, user_id, created", "")
	collection.AddIndex("idx_economy_rule_grants_post", false, "post_id, status", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_rule_grants: %w", err)
	}
	return nil
}

func createEconomyUserMetrics(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(economyUserMetricsTable); err == nil && existing != nil {
		return nil
	}
	collection := core.NewBaseCollection(economyUserMetricsTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "user_id", Required: true, Max: 15},
		&core.NumberField{Name: "posts_count", OnlyInt: true},
		&core.NumberField{Name: "game_posts_count", OnlyInt: true},
		&core.NumberField{Name: "total_signs", OnlyInt: true},
		&core.NumberField{Name: "topics_count", OnlyInt: true},
		&core.NumberField{Name: "active_days", OnlyInt: true},
		&core.NumberField{Name: "current_streak", OnlyInt: true},
		&core.TextField{Name: "last_active_day", Max: 10},
	)
	collection.ListRule = nil
	collection.ViewRule = nil
	collection.CreateRule = nil
	collection.UpdateRule = nil
	collection.DeleteRule = nil
	collection.AddIndex("idx_economy_metrics_user", true, "user_id", "")
	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create economy_user_metrics: %w", err)
	}
	return nil
}

func revertEconomyAutomationSchema(app core.App) error {
	for _, name := range []string{economyRuleGrantsTable, economyEventsTable, economyRulesTable, economyUserMetricsTable} {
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
