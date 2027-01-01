package pocketbase

import (
	"reflect"
	"testing"
)

func TestCommandMailing(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()
	c := commandCases(t, "mailing")
	const prefix = "admin/mailing/"
	root := tokens["root"]
	send := func(name, method, route string, status int) map[string]any {
		return c[name].send(t, ts.URL, root, method, prefix+route, "mail-"+name+"-"+method, status)
	}
	status, _ := doJSON(t, ts.URL, "POST", "/api/aerun/"+prefix+"campaigns", tokens["player"], "mail-denied", string(c["draft"].Body))
	if status != 403 {
		t.Fatal(status)
	}
	preview := send("preview", "POST", "audience/preview", 200)
	for _, raw := range preview["items"].([]any) {
		item := raw.(map[string]any)
		reasons, ok := item["hard_exclusions"]
		if !ok {
			t.Fatal("missing hard_exclusions")
		}
		if reasons != nil {
			for _, reason := range reasons.([]any) {
				if _, ok := reason.(string); !ok {
					t.Fatal(reason)
				}
			}
		}
	}
	row := send("draft", "POST", "campaigns", 201)["campaign"].(map[string]any)
	path := "campaigns/" + row["id"].(string)
	edited := send("draft", "PATCH", path, 200)
	if !reflect.DeepEqual(edited["campaign"], row) {
		t.Fatal(edited)
	}
	for _, action := range []string{"launch", "pause", "resume", "cancel"} {
		result := c["action"].send(t, ts.URL, root, "POST", prefix+path+"/"+action, "mail-"+action, 200)
		status, list := doJSON(t, ts.URL, "GET", "/api/aerun/"+prefix+"campaigns", root, "", "")
		row := result["campaign"].(map[string]any)
		// Listing refreshes queued campaigns with pending deliveries.
		if (action == "launch" || action == "resume") && row["status"] == "queued" {
			row["status"] = "sending"
		}
		if status != 200 || !reflect.DeepEqual(list["items"], []any{row}) {
			t.Fatal(action, status, list)
		}
	}
	send("render", "POST", "preview-email", 200)
	if send("test", "POST", "test", 200)["queued"] != true {
		t.Fatal("test not queued")
	}
	status, _ = doJSON(t, ts.URL, "PATCH", "/api/aerun/"+prefix+"settings", root, "mail-set", `{"from_address":"from@example.org","reply_to":"reply@example.org"}`)
	if status != 200 {
		t.Fatal(status)
	}
	send("clear", "PATCH", "settings", 200)
	status, read := doJSON(t, ts.URL, "GET", "/api/aerun/"+prefix+"settings", root, "", "")
	if status != 200 || !reflect.DeepEqual(read["settings"], c["clear"].Reply["settings"]) {
		t.Fatal(status, read)
	}
}
