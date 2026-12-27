package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(addLedgerOwner, removeLedgerOwner)
}

func addLedgerOwner(app core.App) error {
	col, err := app.FindCollectionByNameOrId(economyLedgerTable)
	if err != nil {
		return err
	}
	ensureField(col, &core.TextField{Name: "owner_id", Max: 15, Required: true})
	col.AddIndex("idx_economy_ledger_owner", false, "owner_id, created, id", "")
	if err := app.Save(col); err != nil {
		return err
	}

	// Recover the wallet that actually supplied the saved balances. A signed
	// admin grant always moved the target wallet. Legacy reversals used the
	// original recipient, falling back to the original sender (e.g. tickets).
	_, err = app.DB().NewQuery(`
		UPDATE economy_ledger AS leg
		SET owner_id = CASE
			WHEN type = 'reversal' THEN COALESCE(NULLIF(recipient_id, ''),
				(SELECT COALESCE(NULLIF(orig.recipient_id, ''), orig.sender_id)
				 FROM economy_ledger AS orig WHERE orig.id = leg.reverses_id), '')
			WHEN type IN ('transfer_offer', 'raffle_ticket') THEN sender_id
			WHEN type IN ('transfer', 'payment_request', 'donation', 'shop_purchase', 'shop_refund')
				AND amount < 0 THEN sender_id
			ELSE recipient_id
		END
		WHERE owner_id = '' OR owner_id IS NULL
	`).Execute()
	return err
}

func removeLedgerOwner(app core.App) error {
	col, err := app.FindCollectionByNameOrId(economyLedgerTable)
	if err != nil {
		return err
	}
	col.RemoveIndex("idx_economy_ledger_owner")
	col.Fields.RemoveByName("owner_id")
	return app.Save(col)
}
