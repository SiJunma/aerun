package migrations

// Migration 1800800000: gamification split — economy and rewards become
// separate systems with separate master toggles, the shop stays a
// sub-toggle of the economy, and the permission pair
// manage_economy / economy_grant covers the whole gamification group
// (the journal is readable by either key).
//
//   - `forum_settings.enable_rewards` — the rewards master toggle
//     (awards + inventory together), sibling of `enable_economy`.
//     Seeded ONCE, when the column is first added, preserving the
//     pre-split visible state: on only when the old master toggle
//     `enable_economy` was on AND either old sub-toggle
//     (`economy_settings.enable_awards` OR `enable_inventory`) was
//     on — that is exactly when awards/inventory surfaces were live.
//     A forum with the economy off (including a fresh install, where
//     the sub-toggles seed true under a false master) keeps rewards
//     off until an admin opts in; the split must not unfreeze a
//     system nobody enabled.
//     A re-run never re-seeds — the column existing means an admin may
//     already have flipped it, and the stored value is the truth.
//     The old `enable_inventory` / `enable_awards` columns are left in
//     place, unused: dropping them would be a destructive migration
//     for no benefit, and the code no longer reads them.
//   - `economy_rule_grants.skipped_legs` — JSON array of leg names
//     ("currency" / "item" / "award") a rule grant did NOT pay because
//     that leg's system was disabled when the rule fired. Disabled
//     legs are skipped, never deferred, and the skip is part of the
//     grant record so the journal of grants stays truthful.
//   - `view_economy_logs` is retired: stripped from every role row
//     (system and custom — a role that held only it loses journal
//     access; there is no view-only key any more) and removed from the
//     roles.permissions dictionary AFTER the rows are clean (a
//     SelectField rejects values outside its list, so the dictionary
//     must keep accepting the key until no row carries it — the same
//     ordering as 1768600000). System roles then reconcile to the
//     compiled specs, which no longer contain the key.
//
// Idempotent: a second run finds the column present (no re-seed), no
// row carrying the retired key, and the dictionary already clean.

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// retiredEconomyLogsKey is the permission key this migration retires.
// It is a literal on purpose: the compiled registry in internal/auth
// no longer knows it, and the migration must still name what it strips
// from stored rows.
const retiredEconomyLogsKey = "view_economy_logs"

func init() {
	m.Register(applyGamificationSplit, revertGamificationSplit)
}

func applyGamificationSplit(app core.App) error {
	if err := applyRewardsToggle(app); err != nil {
		return fmt.Errorf("forum_settings enable_rewards: %w", err)
	}
	if err := applyRuleGrantSkippedLegs(app); err != nil {
		return fmt.Errorf("economy_rule_grants skipped_legs: %w", err)
	}
	if err := stripRetiredEconomyLogsKey(app); err != nil {
		return fmt.Errorf("roles strip %s: %w", retiredEconomyLogsKey, err)
	}
	if err := removeRetiredEconomyLogsFromDictionary(app); err != nil {
		return fmt.Errorf("roles permissions dictionary: %w", err)
	}
	if err := repairRolePermissionDictionary(app); err != nil {
		return fmt.Errorf("roles permissions dictionary repair: %w", err)
	}
	if err := reconcileSystemRolePermissions(app); err != nil {
		return fmt.Errorf("roles permissions reconcile: %w", err)
	}
	return nil
}

// applyRewardsToggle adds `enable_rewards` to forum_settings and seeds
// the singleton from the old sub-toggles on first creation only.
func applyRewardsToggle(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("%s: %w", forumSettingsCollectionName, err)
	}
	if col.Fields.GetByName("enable_rewards") != nil {
		return nil
	}
	ensureField(col, &core.BoolField{Name: "enable_rewards"})
	if err := app.Save(col); err != nil {
		return fmt.Errorf("save forum_settings enable_rewards field: %w", err)
	}
	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		return nil
	}
	// Seed: rewards start on only when they were actually live before
	// the split — master economy on AND either old half (awards,
	// inventory) on. A missing economy_settings row reads as both
	// halves off.
	seed := false
	if record.GetBool("enable_economy") {
		if row, err := app.FindRecordById(economySettingsTable, economySettingsID); err == nil && row != nil {
			seed = row.GetBool("enable_awards") || row.GetBool("enable_inventory")
		}
	}
	if !seed {
		return nil
	}
	record.Set("enable_rewards", true)
	if err := app.Save(record); err != nil {
		return fmt.Errorf("seed forum_settings enable_rewards: %w", err)
	}
	return nil
}

// applyRuleGrantSkippedLegs adds the skipped-legs record to rule grants.
func applyRuleGrantSkippedLegs(app core.App) error {
	col, err := app.FindCollectionByNameOrId(economyRuleGrantsTable)
	if err != nil || col == nil {
		// No automation schema yet (a database older than 1799700000
		// applying migrations out of order cannot happen — the runner
		// is sequential — but a missing collection must not fail the
		// whole split; the column arrives with that schema's own
		// creation only on fresh databases, where this migration runs
		// after it anyway).
		return nil
	}
	if col.Fields.GetByName("skipped_legs") != nil {
		return nil
	}
	ensureField(col, &core.TextField{Name: "skipped_legs", Max: 128})
	if err := app.Save(col); err != nil {
		return fmt.Errorf("save economy_rule_grants skipped_legs field: %w", err)
	}
	return nil
}

// stripRetiredEconomyLogsKey removes the retired key from every role
// row, custom roles included: the key grants nothing any more, and a
// row still carrying it would fail validation once the dictionary
// drops it. Manage/grant keys are untouched.
func stripRetiredEconomyLogsKey(app core.App) error {
	col, err := app.FindCollectionByNameOrId("roles")
	if err != nil {
		return err
	}
	rows, err := app.FindAllRecords(col)
	if err != nil {
		return err
	}
	for _, row := range rows {
		current := row.GetStringSlice("permissions")
		if !permissionListHas(current, retiredEconomyLogsKey) {
			continue
		}
		kept := make([]string, 0, len(current))
		for _, p := range current {
			if p == retiredEconomyLogsKey {
				continue
			}
			kept = append(kept, p)
		}
		row.Set("permissions", kept)
		if err := app.Save(row); err != nil {
			return fmt.Errorf("role %s: %w", row.GetString("role_id"), err)
		}
	}
	return nil
}

// removeRetiredEconomyLogsFromDictionary drops the retired key from the
// SelectField vocabulary once no row holds it.
func removeRetiredEconomyLogsFromDictionary(app core.App) error {
	col, err := app.FindCollectionByNameOrId("roles")
	if err != nil {
		return err
	}
	field, ok := col.Fields.GetByName("permissions").(*core.SelectField)
	if !ok {
		return fmt.Errorf("roles.permissions is not a SelectField")
	}
	kept := make([]string, 0, len(field.Values))
	changed := false
	for _, v := range field.Values {
		if v == retiredEconomyLogsKey {
			changed = true
			continue
		}
		kept = append(kept, v)
	}
	if !changed {
		return nil
	}
	field.Values = kept
	field.MaxSelect = len(kept)
	return app.Save(col)
}

func revertGamificationSplit(app core.App) error {
	if col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName); err == nil && col != nil && col.Fields.GetByName("enable_rewards") != nil {
		col.Fields.RemoveByName("enable_rewards")
		if err := app.Save(col); err != nil {
			return err
		}
	}
	if col, err := app.FindCollectionByNameOrId(economyRuleGrantsTable); err == nil && col != nil && col.Fields.GetByName("skipped_legs") != nil {
		col.Fields.RemoveByName("skipped_legs")
		if err := app.Save(col); err != nil {
			return err
		}
	}
	// The retired permission key is not restored to rows or the
	// dictionary: which roles held it is exactly the information the
	// split removed, and inventing it back would grant journal access
	// nobody re-approved (the same reasoning as the other permission
	// repairs' no-op reverts).
	return nil
}
