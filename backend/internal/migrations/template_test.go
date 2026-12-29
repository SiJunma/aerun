package migrations

import (
	"testing"

	"github.com/SiJunma/aerun/backend/internal/testutil"
)

var testDB testutil.Template

func TestMain(m *testing.M) {
	defer testDB.Cleanup()
	m.Run()
}
