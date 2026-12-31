package pocketbase

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

func TestBlacklistAddContract(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	createTestUser(t, app, fixBobID, "bob@example.com", "BobWizard", auth.RolePlayer, auth.StatusActive)
	ts := newTestServer(t, app)
	defer ts.Close()
	const path = "/api/aerun/me/blacklist"
	data, err := os.ReadFile("testdata/contracts/blacklist-add.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases map[string]struct {
		Body   json.RawMessage
		Item   map[string]any
		Status int
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	list := func() []any {
		status, reply := doJSON(t, ts.URL, "GET", path, tokens["player"], "", "")
		items, ok := reply["items"].([]any)
		if status != 200 || !ok {
			t.Fatal(status, reply)
		}
		return items
	}
	if len(list()) != 0 {
		t.Fatal("expected empty list")
	}
	var first string
	for _, name := range []string{"self", "add", "repeat", "disabled"} {
		if name == "disabled" {
			setBlacklistToggle(t, app, false)
		}
		sample := cases[name]
		status, reply := doJSON(t, ts.URL, "POST", path, tokens["player"], "blacklist-"+name, string(sample.Body))
		if sample.Status != 0 {
			if status != sample.Status || reply["message"] == nil || reply["item"] != nil {
				t.Fatal(name, status, reply)
			}
			continue
		}
		item := reply["item"].(map[string]any)
		id, _ := item["id"].(string)
		rid, _ := reply["request_id"].(string)
		created, _ := item["created"].(string)
		if id == "" || rid == "" || created == "" || name == "add" && status != 201 || name == "repeat" && (status != 200 || id != first) {
			t.Fatal(name, status, reply)
		}
		first = id
		if !reflect.DeepEqual(list(), []any{item}) {
			t.Fatal("list differs from add")
		}
		for k, v := range sample.Item {
			if item[k] != v {
				t.Fatal(k, item)
			}
		}
	}
}
