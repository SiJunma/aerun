package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error { return deliveryReceipts(app, true) }, func(app core.App) error { return deliveryReceipts(app, false) })
}

// Optional for existing installations. Never infer a historic delivery
// from an editable catalogue card.
func deliveryReceipts(app core.App, add bool) error {
	for _, name := range []string{economyRuleGrantsTable, economyOrdersTable} {
		col, err := app.FindCollectionByNameOrId(name)
		if err != nil {
			return err
		}
		if add {
			ensureField(col, &core.JSONField{Name: "delivery", MaxSize: 262144})
		} else {
			col.Fields.RemoveByName("delivery")
		}
		if err := app.Save(col); err != nil {
			return err
		}
	}
	return nil
}
