package pocketbase

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

// Compare the committed form body with the handler result and an independent GET.
func TestSettingsFormsContract(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()
	const global = "/api/aerun/admin/settings"
	const currency = "/api/aerun/admin/economy/settings"
	cases := []struct{ file, variant, write, read, actor string }{
		{"settings-tops", "order", global, "/api/aerun/settings", ""},
		{"settings-top-edits", "reorder", global, "/api/aerun/settings", ""},
		{"settings-tops", "disable", global, "/api/aerun/settings", ""},
		{"settings-top-edits", "off", global, "/api/aerun/settings", ""},
		{"settings-systems", "on", global, "/api/aerun/settings", ""},
		{"settings-systems", "off", global, "/api/aerun/settings", ""},
		{"settings-currency", "automation", currency, currency, "root"},
		{"settings-currency-edits", "currency", currency, currency, "root"},
		{"settings-currency-edits", "zero", currency, currency, "root"},
	}
	for _, c := range cases {
		raw, err := os.ReadFile("testdata/contracts/" + c.file + ".json")
		if err != nil {
			t.Fatal(err)
		}
		var examples map[string]struct{ Body, Before, Settings json.RawMessage }
		if err := json.Unmarshal(raw, &examples); err != nil {
			t.Fatal(err)
		}
		example := examples[c.variant]
		check := func(method string, code int, body []byte, expected json.RawMessage) {
			t.Helper()
			var response struct {
				Settings  json.RawMessage
				RequestID string `json:"request_id"`
			}
			if err := json.Unmarshal(body, &response); code != 200 || err != nil || response.RequestID == "" {
				t.Fatalf("%s %s: HTTP %d, invalid response: %s", c.variant, method, code, body)
			}
			got, want := decodeAuthPayload(t, response.Settings), decodeAuthPayload(t, expected)
			if len(want) == 0 {
				t.Fatal("empty fixture")
			}
			for key, value := range want {
				if actual, ok := got[key]; !ok || !reflect.DeepEqual(actual, value) {
					t.Fatalf("%s %s %s: got %v, want %v", c.variant, method, key, actual, value)
				}
			}
		}
		if example.Before != nil {
			code, body := getAerunAuthed(t, ts.URL+c.read, tokens[c.actor])
			check("before", code, body, example.Before)
		}
		code, body, _ := categoryCall(t, "PATCH", ts.URL+c.write, string(example.Body), tokens["root"], "form-"+c.variant)
		check("PATCH", code, body, example.Settings)
		code, body = getAerunAuthed(t, ts.URL+c.read, tokens[c.actor])
		check("GET", code, body, example.Settings)
	}
}
