package pocketbase

import (
	"encoding/json"
	"fmt"
	"os"
	"reflect"
	"strings"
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

func TestDesignCreateAssignments(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	designer := seedDesignerAccount(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()
	const path = "/api/aerun/designs"
	root := tokens["root"]
	body, err := os.ReadFile("testdata/contracts/design-create-assigned.json")
	if err != nil {
		t.Fatal(err)
	}
	create := func(token, key, body string) string {
		t.Helper()
		code, reply := doJSON(t, ts.URL, "POST", path, token, key, body)
		id, _ := reply["id"].(string)
		if code != 201 || id == "" {
			t.Fatalf("create %s: %d %v", key, code, reply)
		}
		return id
	}
	read := func(id, token string) map[string]any {
		t.Helper()
		code, reply := doJSON(t, ts.URL, "GET", path+"/"+id, token, "", "")
		if code != 200 || reply["id"] != id {
			t.Fatal(code, reply)
		}
		return reply
	}
	checkIDs := func(id string, want []any) {
		t.Helper()
		if got := read(id, root)["assigned_user_ids"]; !reflect.DeepEqual(got, want) {
			t.Errorf("GET %s: assigned_user_ids = %#v, want %#v", id, got, want)
		}
	}
	plain := create(root, "plain-card", `{"name":"Plain"}`)
	checkIDs(plain, []any{})
	checkIDs(create(root, "empty-card", `{"name":"Empty","assigned_user_ids":[]}`), []any{})
	checkIDs(create(root, "null-card", `{"name":"Clear","assigned_user_ids":null}`), []any{})
	checkIDs(create(root, "normalized-card", `{"name":"Trim","assigned_user_ids":[" userplayer00001 ","userplayer00001"]}`), []any{fixPlayerID})
	id := create(root, "assigned-card", string(body))
	if replay := create(root, "assigned-card", string(body)); replay != id {
		t.Fatalf("POST replay returned %s instead of %s", replay, id)
	}
	checkIDs(id, []any{designerUserID, fixPlayerID})
	if got := read(id, root)["placeholder_guest_url"]; got != "/guest.png" {
		t.Errorf("guest placeholder = %v", got)
	}
	mine := read(id, designer)
	if mine["assigned_to_me"] != true {
		t.Error("created card is missing from designer's assignments")
	}
	for _, key := range []string{"assigned_user_ids", "assigned_users"} {
		if _, ok := mine[key]; ok {
			t.Errorf("designer saw %s", key)
		}
	}
	if got := patchStatus(t, ts.URL+path+"/"+id, designer, `{"css":"a{}"}`, "design-first-edit"); got != 200 {
		t.Errorf("designer edit = %d", got)
	}
	if got := patchStatus(t, ts.URL+path+"/"+plain, designer, `{"css":"a{}"}`, "design-unassigned-edit"); got != 403 {
		t.Errorf("unassigned edit = %d", got)
	}
	if got := patchStatus(t, ts.URL+"/api/aerun/admin/users/"+designerUserID, root, `{"status":"banned"}`, "design-first-ban"); got != 200 {
		t.Fatal(got)
	}
	checkIDs(id, []any{fixPlayerID})
	if got := patchStatus(t, ts.URL+"/api/aerun/admin/users/"+designerUserID, root, `{"status":"active"}`, "design-first-unban"); got != 200 {
		t.Fatal(got)
	}
	checkIDs(id, []any{fixPlayerID})
}

func TestDesignCreateRejectsInvalidAssignment(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	designer := seedDesignerAccount(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()
	count := func() int64 {
		t.Helper()
		n, err := app.CountRecords(designsCollectionName)
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	deleted, err := app.FindRecordById(usersCollectionName, fixSpectatorID)
	if err != nil {
		t.Fatal(err)
	}
	deleted.Set(userIsDeletedField, true)
	if err := app.Save(deleted); err != nil {
		t.Fatal(err)
	}
	before := count()
	for i, tc := range []struct {
		token, ids string
		status     int
	}{
		{designer, `["fixdesigner0001"]`, 403},
		{tokens["root"], `"fixdesigner0001"`, 400},
		{tokens["root"], `["fixdesigner0001",42]`, 400},
		{tokens["root"], `["  "]`, 400},
		{tokens["root"], `["fixdesigner0001","missinguser0001"]`, 400},
		{tokens["root"], `["` + fixBannedID + `"]`, 400},
		{tokens["root"], `["` + fixSpectatorID + `"]`, 400},
	} {
		body := fmt.Sprintf(`{"name":"Refused","assigned_user_ids":%s}`, tc.ids)
		code, reply := doJSON(t, ts.URL, "POST", "/api/aerun/designs", tc.token, idemKey("invalid-designer", i), body)
		message, _ := reply["message"].(string)
		if code != tc.status || reply["id"] != nil || message == "" || code == 400 && !strings.Contains(strings.ToLower(message), "assigned_user_ids") {
			t.Errorf("case %d: got %d, message %q", i, code, message)
		}
	}
	if after := count(); after != before {
		t.Errorf("refused POST persisted %d cards", after-before)
	}
}
