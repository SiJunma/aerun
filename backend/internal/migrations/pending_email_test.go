package migrations

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// TestPendingEmailSchema verifies the 1796600000 contract on a fresh
// database: the users collection carries the `pending_email` TextField the
// email-change request sets and the confirm hook clears.
func TestPendingEmailSchema(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	if err := app.RunAllMigrations(); err != nil {
		t.Fatal(err)
	}

	users, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		t.Fatalf("users collection missing: %v", err)
	}
	field := users.Fields.GetByName("pending_email")
	if field == nil {
		t.Fatal("users.pending_email is missing")
	}
	textField, ok := field.(*core.TextField)
	if !ok {
		t.Fatalf("users.pending_email must be a TextField, got %T", field)
	}
	if textField.Max != 255 {
		t.Errorf("users.pending_email Max = %d, want 255", textField.Max)
	}
}
