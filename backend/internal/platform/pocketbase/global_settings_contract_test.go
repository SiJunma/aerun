package pocketbase

import (
	"bytes"
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

func TestGlobalSettingsContract(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	admin := ts.URL + "/api/aerun/admin/settings"
	editor := admin + "/llms-txt"
	type fields map[string]json.RawMessage
	raw, err := os.ReadFile("testdata/contracts/global-settings.json")
	if err != nil {
		t.Fatal(err)
	}
	var samples map[string]struct {
		Body           json.RawMessage
		Settings, Llms fields
	}
	if err := json.Unmarshal(raw, &samples); err != nil {
		t.Fatal(err)
	}

	// Compare the selected JSON scalars before defaults can hide missing keys.
	check := func(label string, got, want fields) {
		t.Helper()
		if len(want) == 0 {
			t.Fatalf("%s: empty fixture", label)
		}
		for key, value := range want {
			if !bytes.Equal(got[key], value) {
				t.Fatalf("%s.%s: got %s, want %s", label, key, got[key], value)
			}
		}
	}
	for actor, want := range map[string]int{"": 401, "player": 403} {
		status, body := getAerunAuthed(t, editor, tokens[actor])
		var denied fields
		if err := json.Unmarshal(body, &denied); err != nil || status != want || denied["content"] != nil {
			t.Fatalf("editor for %q: HTTP %d, expected refusal without content: %s", actor, status, body)
		}
	}
	for _, name := range []string{"seed", "allow", "tops", "economy", "clear"} {
		sample := samples[name]
		snapshot := func(method string, status int, body []byte) {
			t.Helper()
			var reply struct{ Settings fields }
			if err := json.Unmarshal(body, &reply); err != nil || status != 200 || reply.Settings["llmsTxt"] != nil {
				t.Fatalf("%s %s: HTTP %d, invalid snapshot or llmsTxt exposed: %v", name, method, status, err)
			}
			check(name+" "+method, reply.Settings, sample.Settings)
		}
		status, body, _ := categoryCall(t, "PATCH", admin, string(sample.Body), tokens["root"], "settings-"+name)
		snapshot("PATCH", status, body)
		status, body = getAerunAuthed(t, ts.URL+"/api/aerun/settings", "")
		snapshot("GET", status, body)
		status, body = getAerunAuthed(t, editor, tokens["root"])
		var text fields
		var fallback string
		if err := json.Unmarshal(body, &text); err != nil || status != 200 || json.Unmarshal(text["default"], &fallback) != nil || fallback == "" {
			t.Fatalf("%s editor: HTTP %d or missing generated default", name, status)
		}
		check(name+" editor", text, sample.Llms)
	}
}

// Pin the public fields before any browser defaults are merged. The active
// design varies by actor and is covered by the existing design tests.
func TestSettingsReadContract(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	raw, err := os.ReadFile("testdata/contracts/settings-read.json")
	if err != nil {
		t.Fatal(err)
	}
	var sample struct {
		Guest struct{ Settings json.RawMessage }
	}
	if err := json.Unmarshal(raw, &sample); err != nil {
		t.Fatal(err)
	}
	want := decodeAuthPayload(t, sample.Guest.Settings)
	got := fetchSettingsSnapshot(t, ts.URL, "")
	delete(got, "activeDesign")
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("public settings differ from fixture: %v", got)
	}

	status, body := getAerunAuthed(t, ts.URL+"/api/aerun/admin/settings/llms-txt", tokens["root"])
	var editor struct {
		Content   *string
		IsDefault *bool
		Default   string
		RequestID string `json:"request_id"`
	}
	editorSample, err := os.ReadFile("testdata/contracts/settings-editor.json")
	if err != nil {
		t.Fatal(err)
	}
	var expected struct {
		Empty struct {
			Content   string
			IsDefault bool
		}
	}
	if err := json.Unmarshal(editorSample, &expected); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(body, &editor); err != nil || status != 200 || editor.Content == nil || *editor.Content != expected.Empty.Content ||
		editor.IsDefault == nil || *editor.IsDefault != expected.Empty.IsDefault || editor.Default == "" || editor.RequestID == "" {
		t.Fatalf("initial editor status %d, body %s", status, body)
	}
}
