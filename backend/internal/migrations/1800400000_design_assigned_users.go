package migrations

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
	"github.com/pocketbase/pocketbase/tools/types"
)

// 1800400000_design_assigned_users.go replaces the single hired-designer
// assignment with a list and drops the permission that gated it (owner
// ruling 2026-12-16): creating a custom role just to hold
// `edit_assigned_designs` was redundant ceremony. The card itself now
// carries `designs.assigned_user_ids`, a JSON list of users record ids,
// and whoever an administrator put on the card may edit that card —
// the assignment list IS the right (canMutateCustomDesign compares the
// caller against it). Custom cards only: default designs are never
// assigned.
//
// Existing single assignments move into a one-element list. The retired
// permission key is stripped from the roles.permissions dictionary and
// from every role row that still carries it, so the role editor never
// shows a dead checkbox.
func init() {
	m.Register(applyDesignAssignedUsers, revertDesignAssignedUsers)
}

const retiredEditAssignedDesigns = "edit_assigned_designs"

func applyDesignAssignedUsers(app core.App) error {
	col, err := app.FindCollectionByNameOrId("designs")
	if err != nil {
		return fmt.Errorf("designs: %w", err)
	}
	ensureField(col, &core.JSONField{Name: "assigned_user_ids", MaxSize: 16384})
	if err := app.Save(col); err != nil {
		return fmt.Errorf("designs assigned_user_ids: %w", err)
	}

	records, err := app.FindAllRecords("designs")
	if err != nil {
		return fmt.Errorf("designs records: %w", err)
	}
	for _, rec := range records {
		if len(decodeMigrationIDList(rec.Get("assigned_user_ids"))) > 0 {
			continue
		}
		legacy := strings.TrimSpace(rec.GetString("assigned_user_id"))
		if legacy == "" {
			continue
		}
		raw, err := json.Marshal([]string{legacy})
		if err != nil {
			return fmt.Errorf("design %s assigned_user_ids: %w", rec.Id, err)
		}
		rec.Set("assigned_user_ids", types.JSONRaw(raw))
		if err := app.Save(rec); err != nil {
			return fmt.Errorf("design %s assigned_user_ids: %w", rec.Id, err)
		}
	}

	if col.Fields.GetByName("assigned_user_id") != nil {
		col.Fields.RemoveByName("assigned_user_id")
		if err := app.Save(col); err != nil {
			return fmt.Errorf("designs assigned_user_id drop: %w", err)
		}
	}

	return stripRetiredDesignPermission(app)
}

// stripRetiredDesignPermission removes the retired key from the
// roles.permissions select dictionary and from every role row.
func stripRetiredDesignPermission(app core.App) error {
	col, err := app.FindCollectionByNameOrId("roles")
	if err != nil || col == nil {
		return nil
	}
	roles, err := app.FindAllRecords("roles")
	if err != nil {
		return fmt.Errorf("roles records: %w", err)
	}
	for _, role := range roles {
		current := role.GetStringSlice("permissions")
		kept := make([]string, 0, len(current))
		changed := false
		for _, key := range current {
			if key == retiredEditAssignedDesigns {
				changed = true
				continue
			}
			kept = append(kept, key)
		}
		if !changed {
			continue
		}
		role.Set("permissions", kept)
		if err := app.Save(role); err != nil {
			return fmt.Errorf("role %s permissions: %w", role.Id, err)
		}
	}

	field, ok := col.Fields.GetByName("permissions").(*core.SelectField)
	if !ok {
		return nil
	}
	kept := make([]string, 0, len(field.Values))
	changed := false
	for _, value := range field.Values {
		if value == retiredEditAssignedDesigns {
			changed = true
			continue
		}
		kept = append(kept, value)
	}
	if !changed {
		return nil
	}
	field.Values = kept
	field.MaxSelect = len(field.Values)
	if err := app.Save(col); err != nil {
		return fmt.Errorf("roles permissions dictionary: %w", err)
	}
	return nil
}

// decodeMigrationIDList normalises a JSON list field value the way the
// runtime decoder does (types.JSONRaw, plain slice, or encoded string).
func decodeMigrationIDList(raw any) []string {
	switch value := raw.(type) {
	case nil:
		return nil
	case types.JSONRaw:
		if len(value) == 0 {
			return nil
		}
		var decoded []string
		if err := json.Unmarshal(value, &decoded); err != nil {
			return nil
		}
		return decoded
	case string:
		if value == "" {
			return nil
		}
		var decoded []string
		if err := json.Unmarshal([]byte(value), &decoded); err != nil {
			return nil
		}
		return decoded
	case []string:
		return value
	default:
		data, err := json.Marshal(value)
		if err != nil {
			return nil
		}
		var decoded []string
		if err := json.Unmarshal(data, &decoded); err != nil {
			return nil
		}
		return decoded
	}
}

func revertDesignAssignedUsers(app core.App) error {
	col, err := app.FindCollectionByNameOrId("designs")
	if err != nil || col == nil {
		return nil
	}
	ensureField(col, &core.TextField{Name: "assigned_user_id", Max: 64})
	if err := app.Save(col); err != nil {
		return fmt.Errorf("designs assigned_user_id restore: %w", err)
	}
	records, err := app.FindAllRecords("designs")
	if err != nil {
		return fmt.Errorf("designs records: %w", err)
	}
	for _, rec := range records {
		ids := decodeMigrationIDList(rec.Get("assigned_user_ids"))
		if len(ids) == 0 {
			continue
		}
		// The old schema held one assignee; the first list entry wins.
		rec.Set("assigned_user_id", ids[0])
		if err := app.Save(rec); err != nil {
			return fmt.Errorf("design %s assigned_user_id: %w", rec.Id, err)
		}
	}
	if col.Fields.GetByName("assigned_user_ids") != nil {
		col.Fields.RemoveByName("assigned_user_ids")
		if err := app.Save(col); err != nil {
			return fmt.Errorf("designs assigned_user_ids revert: %w", err)
		}
	}
	// The retired permission key is not restored: the compiled registry
	// no longer knows it, and resurrecting a dead dictionary entry would
	// only confuse the role editor.
	return nil
}
