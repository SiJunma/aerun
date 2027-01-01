package pocketbase

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"os"
	"reflect"
	"testing"
)

type commandSample struct {
	Body  json.RawMessage
	Form  map[string]string
	Reply map[string]any
}

func commandCases(t *testing.T, group string) map[string]commandSample {
	t.Helper()
	data, err := os.ReadFile("testdata/contracts/" + group + ".json")
	if err != nil {
		t.Fatal(err)
	}
	var cases map[string]commandSample
	if err = json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	return cases
}

// Samples describe the projection used by the adapter. Array samples
// check the element shape on a non-empty response.
func checkCommandShape(t *testing.T, field string, want, got any) {
	t.Helper()
	if reflect.TypeOf(want) != reflect.TypeOf(got) {
		t.Fatalf("%s: want %T, got %T", field, want, got)
	}
	switch v := want.(type) {
	case map[string]any:
		for k, w := range v {
			g, ok := got.(map[string]any)[k]
			if !ok {
				t.Fatalf("%s: missing %s", field, k)
			}
			checkCommandShape(t, field+"."+k, w, g)
		}
	case []any:
		rows := got.([]any)
		if len(v) > 0 {
			if len(rows) == 0 {
				t.Fatal(field, "empty")
			}
			for _, row := range rows {
				checkCommandShape(t, field, v[0], row)
			}
		}
	}
}

func (sample commandSample) send(t *testing.T, server, token, method, path, key string, status int) map[string]any {
	t.Helper()
	code, reply := doJSON(t, server, method, "/api/aerun/"+path, token, key, string(sample.Body))
	if code != status {
		t.Fatal(path, code, reply)
	}
	checkCommandShape(t, path, sample.Reply, reply)
	return reply
}

func (sample commandSample) image(t *testing.T, server, token, method, path string) map[string]any {
	t.Helper()
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	part, err := w.CreateFormFile("file", sample.Form["file"])
	if err != nil {
		t.Fatal(err)
	}
	if _, err = part.Write(uploadPNGBytes); err != nil {
		t.Fatal(err)
	}
	for k, v := range sample.Form {
		if k != "file" {
			if err = w.WriteField(k, v); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err = w.Close(); err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequest(method, server+"/api/aerun/"+path, &buf)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", w.FormDataContentType())
	req.Header.Set("Authorization", token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var reply map[string]any
	if err = json.NewDecoder(res.Body).Decode(&reply); err != nil || res.StatusCode != 200 {
		t.Fatal(path, res.StatusCode, err, reply)
	}
	checkCommandShape(t, path, sample.Reply, reply)
	return reply
}

func TestCommandCharacter(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()
	c := commandCases(t, "character")
	player := tokens["player"]
	for _, route := range []string{"me/characters", "users/" + fixPlayerID + "/characters"} {
		token := player
		if route != "me/characters" {
			token = tokens["root"]
		}
		row := c["create"].send(t, ts.URL, token, "POST", route, "mask-create", 201)
		if row["owner_id"] != fixPlayerID || row["signature"] != "text" || row["status_line"] != "status" {
			t.Fatal(row)
		}
		id := row["id"].(string)
		path := "characters/" + id
		patch := c["clear"].send(t, ts.URL, player, "PATCH", path, "clear-"+id, 200)
		if patch["status_line"] != c["clear"].Reply["status_line"] || patch["signature"] != c["clear"].Reply["signature"] {
			t.Fatalf("PATCH did not clear the mask text: %v", patch)
		}
		avatar := c["upload"].image(t, ts.URL, player, "PUT", path+"/avatar")
		status, read := doJSON(t, ts.URL, "GET", "/api/aerun/"+path, player, "", "")
		if status != 200 || read["signature"] != patch["signature"] || read["status_line"] != patch["status_line"] || read["avatar_url"] == "" || read["avatar_url"] != avatar["avatar_url"] {
			t.Fatal(status, read)
		}
		deleted := c["remove"].send(t, ts.URL, player, "DELETE", path, "delete-"+id, 200)
		if deleted["ok"] != true || deleted["target_id"] != id {
			t.Fatal(deleted)
		}
	}
}
