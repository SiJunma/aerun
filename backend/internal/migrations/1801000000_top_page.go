package migrations

// Migration 1801000000: the public Top page (markdowns/PLAN_TOP_PAGE.md)
// and the general forum timezone.
//
//   - `forum_settings.enable_top_page` — the Top page master switch.
//     Seeded OFF: the page publishes aggregates (money included), so
//     enabling it is a deliberate admin act, never an upgrade surprise.
//   - `forum_settings.top_page_config` — JSON {order, disabled} for the
//     narrowing configurator: the admin may only disable catalog tops
//     and reorder them. Empty/absent reads as the full catalog in
//     catalog order (the read path normalizes).
//   - `forum_settings.forum_timezone` — the ONE general forum timezone
//     every date range and timer is tied to. The value is copied from
//     `economy_settings.forum_timezone`, where the setting lived while
//     only economy day boundaries consumed it; the old column stays in
//     place, dormant and unread (the enable_inventory precedent from
//     1800800000). Backups keep their own timezone on purpose.
//
// Idempotent: existing columns are left untouched and the timezone is
// copied only when the new column is first added, so a re-run never
// overwrites an admin's later choice.

import (
	"fmt"
	"strings"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applyTopPageSchema, revertTopPageSchema)
}

func applyTopPageSchema(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("%s: %w", forumSettingsCollectionName, err)
	}
	timezoneIsNew := col.Fields.GetByName("forum_timezone") == nil
	ensureField(col, &core.BoolField{Name: "enable_top_page"})
	ensureField(col, &core.JSONField{Name: "top_page_config", MaxSize: 8192})
	ensureField(col, &core.TextField{Name: "forum_timezone", Max: 64})
	if err := app.Save(col); err != nil {
		return fmt.Errorf("save forum_settings top page fields: %w", err)
	}
	if !timezoneIsNew {
		return nil
	}
	// First add: carry the economy-era value over so day boundaries do
	// not silently jump to UTC on upgrade.
	tz := "UTC"
	if eco, err := app.FindRecordById("economy_settings", "economyconfig01"); err == nil && eco != nil {
		if v := strings.TrimSpace(eco.GetString("forum_timezone")); v != "" {
			tz = v
		}
	}
	row, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || row == nil {
		return nil
	}
	if strings.TrimSpace(row.GetString("forum_timezone")) == "" {
		row.Set("forum_timezone", tz)
		if err := app.Save(row); err != nil {
			return fmt.Errorf("seed forum_settings forum_timezone: %w", err)
		}
	}
	return nil
}

func revertTopPageSchema(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil || col == nil {
		return nil
	}
	for _, name := range []string{"enable_top_page", "top_page_config", "forum_timezone"} {
		if col.Fields.GetByName(name) != nil {
			col.Fields.RemoveByName(name)
		}
	}
	return app.Save(col)
}
