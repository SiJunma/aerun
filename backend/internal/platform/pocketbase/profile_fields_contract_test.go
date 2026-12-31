package pocketbase

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

func TestProfileFieldContract(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()
	profile := "/api/aerun/users/" + fixPlayerID
	staff := profile + "/profile-fields"
	edit := staff + "?mode=edit"
	const self = "/api/aerun/me/profile-fields"

	read := func(name string) map[string]json.RawMessage {
		t.Helper()
		raw, err := os.ReadFile("testdata/contracts/profile-fields" + name + ".json")
		if err != nil {
			t.Fatal(err)
		}
		var samples map[string]json.RawMessage
		if err := json.Unmarshal(raw, &samples); err != nil {
			t.Fatal(err)
		}
		return samples
	}

	catalog := read("-types")
	for name, allowed := range map[string]map[string]bool{"types": profileFieldTypes, "visibility": profileFieldVisibilityValues} {
		var names []string
		if err := json.Unmarshal(catalog[name], &names); err != nil {
			t.Fatal(err)
		}
		expected := map[string]bool{}
		for _, key := range names {
			expected[key] = true
		}
		if !reflect.DeepEqual(expected, allowed) {
			t.Fatalf("%s: %v, want %v", name, allowed, expected)
		}
	}

	form, public := read(""), read("-public")
	mine, foreign := read("-self"), read("-staff")
	check := func(path, actor, name string, sample json.RawMessage, status int) {
		t.Helper()
		var spec struct {
			Body, Response json.RawMessage
			Status         int
		}
		if err := json.Unmarshal(sample, &spec); err != nil {
			t.Fatal(err)
		}
		field := "editable_fields"
		if path == profile {
			field = "custom_fields"
		}
		method, idem := "GET", ""
		if path == self || path == staff {
			method, field, idem = "PATCH", "values", "idem-profile-"+actor+"-"+name
			sample = spec.Response
		}
		code, payload := doJSON(t, ts.URL, method, path, tokens[actor], idem, string(spec.Body))
		if code != status {
			t.Fatalf("%s: HTTP %d, want %d", name, code, status)
		}
		got, present := payload[field]
		if status != 200 {
			if spec.Status != code || present || payload["message"] == nil {
				t.Fatalf("%s: expected refusal %d without %s", name, spec.Status, field)
			}
			return
		}
		// Reuse the decoder target, without merging fixture keys into the real response.
		payload = nil
		if err := json.Unmarshal(sample, &payload); err != nil {
			t.Fatal(err)
		}
		if !present || got == nil || !reflect.DeepEqual(got, payload[field]) {
			t.Fatalf("%s: %s = %v, want %v", name, field, got, payload[field])
		}
	}

	check(edit, "player", "absent", form["absent"], 200)
	seedProfileField(t, app, "alias", "text", nil)
	check(edit, "spectator", "refused", form["refused"], 403)
	check(staff, "root", "save", foreign["save"], 200)
	check(edit, "root", "staff", form["staff"], 200)
	edits := read("-staff-edits")
	check(staff, "root", "empty", edits["empty"], 200)
	check(edit, "root", "still filled", form["staff"], 200)
	check(staff, "root", "clear", edits["clear"], 200)
	check(edit, "player", "cleared by staff", form["owner"], 200)
	check(staff, "root", "restore", foreign["save"], 200)
	check(self, "player", "unknown", mine["unknown"], 400)
	check(profile, "", "filled", public["filled"], 200)
	check(self, "player", "clear", mine["clear"], 200)
	check(edit, "player", "owner", form["owner"], 200)
	check(profile, "", "absent", public["absent"], 200)
	check(self, "player", "save", mine["save"], 200)
	user, err := app.FindRecordById(usersCollectionName, fixPlayerID)
	if err != nil {
		t.Fatal(err)
	}
	user.Set("status", "deleted")
	if err := app.Save(user); err != nil {
		t.Fatal(err)
	}
	check(edit, "root", "deleted", form["deleted"], 200)
	check(staff, "root", "refused", foreign["refused"], 403)
	check(edit, "root", "unchanged", form["deleted"], 200)
}
