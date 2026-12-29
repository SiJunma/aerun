package pocketbase

import (
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/SiJunma/aerun/backend/internal/testutil"
)

var testDB testutil.Template

func TestMain(m *testing.M) {
	defer testDB.Cleanup()
	m.Run()
}

// Each clone must see the migrated schema and none of the previous clone's
// writes, even while both apps are open and when the same test runs again.
func TestMigratedTemplateIsolation(t *testing.T) {
	t.Parallel()
	first := testDB.NewApp(t)
	defer first.Cleanup()
	setRequireApproval(t, first, true)
	before := initialAccountStatus(first)

	second := testDB.NewApp(t)
	defer second.Cleanup()
	if first.DataDir() == second.DataDir() {
		t.Fatal("clones share a data directory")
	}
	setRequireApproval(t, second, false)
	if initialAccountStatus(second) == before || initialAccountStatus(first) != before {
		t.Fatal("settings changes must be isolated")
	}

	for _, app := range []*tests.TestApp{first, second} {
		for _, db := range []dbx.Builder{app.DB(), app.AuxDB()} {
			if _, err := db.NewQuery("CREATE TABLE clone_marker (id INTEGER)").Execute(); err != nil {
				t.Fatalf("clone marker should be private to one database: %v", err)
			}
		}
	}
}

func TestFixtureCredentialsStayLocal(t *testing.T) {
	first := testDB.NewApp(t)
	defer first.Cleanup()
	token := seedIdentityFixtures(t, first)["player"]

	second := testDB.NewApp(t)
	defer second.Cleanup()
	seedIdentityFixtures(t, second)
	if !mustRecord(t, second, fixPlayerID).ValidatePassword(testPassword) {
		t.Fatal("reused fixture hash must authenticate the real test password")
	}
	if _, err := first.FindAuthRecordByToken(token); err != nil {
		t.Fatalf("fixture token rejected by issuing app: %v", err)
	}
	if _, err := second.FindAuthRecordByToken(token); err == nil {
		t.Fatal("the same fixture ID in another clone must not accept this token")
	}
}
