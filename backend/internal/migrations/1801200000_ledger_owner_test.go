package migrations

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

func TestLedgerOwnerBackfill(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()
	var migration *core.Migration
	for _, m := range core.AppMigrations.Items() {
		if m.File == "1801200000_ledger_owner.go" {
			migration = m
		}
	}
	if migration == nil {
		t.Fatal("missing ledger owner migration")
	}
	if err := migration.Down(app); err != nil {
		t.Fatal(err)
	}
	col, err := app.FindCollectionByNameOrId("economy_ledger")
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]string{}
	add := func(kind, sender, recipient string, amount int, original, owner string) string {
		r := core.NewRecord(col)
		r.Set("type", kind)
		r.Set("status", "completed")
		r.Set("source", "test")
		r.Set("currency_id", "main")
		r.Set("sender_id", sender)
		r.Set("recipient_id", recipient)
		r.Set("amount", amount)
		r.Set("reverses_id", original)
		if err := app.Save(r); err != nil {
			t.Fatal(err)
		}
		want[r.Id] = owner
		return r.Id
	}
	for _, kind := range []string{"transfer", "payment_request", "donation", "shop_purchase"} {
		add(kind, "a", "b", -10, "", "a")
		add(kind, "a", "b", 10, "", "b")
	}
	add("transfer_offer", "a", "b", 0, "", "a")
	add("grant", "staff", "b", -10, "", "b")
	add("shop_refund", "a", "", -10, "", "a")
	add("shop_refund", "", "b", 10, "", "b")
	ticket := add("raffle_ticket", "a", "", -10, "", "a")
	add("reversal", "staff", "", 10, ticket, "a")
	// The old reversal writer actually credited the original recipient when present.
	debit := add("transfer", "a", "b", -20, "", "a")
	add("reversal", "staff", "b", 20, debit, "b")
	for range 2 {
		if err := migration.Up(app); err != nil {
			t.Fatal(err)
		}
	}
	for id, owner := range want {
		r, err := app.FindRecordById("economy_ledger", id)
		if err != nil {
			t.Fatal(err)
		}
		if r.GetString("owner_id") != owner {
			t.Errorf("%s %s got %s want %s", id, r.GetString("type"), r.GetString("owner_id"), owner)
		}
	}
}
