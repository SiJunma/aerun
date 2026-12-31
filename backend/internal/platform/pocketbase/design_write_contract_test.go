package pocketbase

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

func TestDesignWriteContract(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	designer := seedDesignerAccount(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()
	const path = "/api/aerun/designs"
	var id string
	run := func(name, token string, status int) {
		t.Helper()
		method, url, file := "POST", path, "create"
		if id != "" {
			method, url, file = "PATCH", path+"/"+id, "update"
		}
		data, err := os.ReadFile("testdata/contracts/design-" + file + ".json")
		if err != nil {
			t.Fatal(err)
		}
		var cases map[string]struct {
			Body   json.RawMessage
			Saved  map[string]any
			Status int
		}
		if err = json.Unmarshal(data, &cases); err != nil {
			t.Fatal(err)
		}
		spec := cases[name]
		code, reply := doJSON(t, ts.URL, method, url, token, "design-write-"+name, string(spec.Body))
		if code != status {
			t.Fatal(name, code, reply)
		}
		if status == 403 {
			if spec.Status != code || reply["id"] != nil || reply["message"] == nil {
				t.Fatal(name, reply)
			}
			return
		}
		if method == "POST" {
			id, _ = reply["id"].(string)
		}
		code, read := doJSON(t, ts.URL, "GET", path+"/"+id, token, "", "")
		if id == "" || code != 200 || len(spec.Saved) == 0 {
			t.Fatal(name, id, code)
		}
		for _, row := range []map[string]any{reply, read} {
			if row["id"] != id {
				t.Fatal(name, row)
			}
			for key, value := range spec.Saved {
				if !reflect.DeepEqual(row[key], value) {
					t.Fatalf("%s: %s = %v, want %v", name, key, row[key], value)
				}
			}
			if token == designer {
				for _, key := range []string{"assigned_user_ids", "assigned_users"} {
					if _, ok := row[key]; ok {
						t.Fatalf("designer saw %s", key)
					}
				}
			}
		}
	}
	run("refused", designer, 403)
	run("create", tokens["root"], 201)
	run("manager", tokens["root"], 200)
	run("forbidden", designer, 403)
	run("designer", designer, 200)
	run("clear", tokens["root"], 200)
}
