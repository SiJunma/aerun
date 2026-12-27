package migrations

import (
	"fmt"
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
	"slices"
)

// Only this data migration needs the historical spelling. Do not restore
// privileges on rollback: there is no record of which roles held them.
const retiredPanelKey = "admin_access"

func init() { m.Register(retirePanelPermission, nil) }

func retirePanelPermission(app core.App) error {
	col, err := app.FindCollectionByNameOrId("roles")
	if err != nil {
		return err
	}
	field, ok := col.Fields.GetByName("permissions").(*core.SelectField)
	if !ok {
		return fmt.Errorf("roles.permissions is not a SelectField")
	}
	rows, err := app.FindAllRecords(col)
	if err != nil {
		return err
	}
	// Clean records before narrowing the allowed vocabulary.
	for _, row := range rows {
		keys := row.GetStringSlice("permissions")
		if !slices.Contains(keys, retiredPanelKey) {
			continue
		}
		row.Set("permissions", slices.DeleteFunc(slices.Clone(keys), func(k string) bool { return k == retiredPanelKey }))
		if err := app.Save(row); err != nil {
			return fmt.Errorf("role %s: %w", row.GetString("role_id"), err)
		}
	}
	if !slices.Contains(field.Values, retiredPanelKey) {
		return nil
	}
	field.Values = slices.DeleteFunc(field.Values, func(k string) bool { return k == retiredPanelKey })
	field.MaxSelect = len(field.Values)
	return app.Save(col)
}
