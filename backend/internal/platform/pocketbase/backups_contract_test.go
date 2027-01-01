package pocketbase

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

func TestCommandBackups(t *testing.T) {
	ts, _, _, endpoint, tokens := setupCloudTest(t)
	root := tokens["root"]
	const prefix = "admin/backups"
	c := commandCases(t, "backups")
	send := func(key, method, path string) map[string]any {
		return c[key].send(t, ts.URL, root, method, prefix+path, "backup-"+key+"-"+method, 200)
	}
	status, _ := doJSON(t, ts.URL, "POST", "/api/aerun/"+prefix, tokens["player"], "backup-denied", "{}")
	if status != 403 {
		t.Fatal(status)
	}
	created := send("create", "POST", "")
	name := created["backup"].(map[string]any)["name"].(string)
	send("settings", "PATCH", "/settings")
	send("clear", "POST", "/restore-status/clear")
	sample := c["upload"]
	for _, overwrite := range []bool{false, true} {
		status, raw := uploadBackupCall(t, ts.URL+"/api/aerun/"+prefix+"/upload", root, sample.Form["file"], buildTestBackupArchive(t), overwrite)
		var uploaded map[string]any
		if status != 200 || json.Unmarshal(raw, &uploaded) != nil {
			t.Fatal(status, string(raw))
		}
		checkCommandShape(t, "upload", sample.Reply, uploaded)
		if uploaded["retention_pruned"] != false {
			t.Fatal(uploaded)
		}
	}
	send("remove", "DELETE", "/"+sample.Form["file"])
	status, read := doJSON(t, ts.URL, "GET", "/api/aerun/"+prefix, root, "", "")
	if status != 200 || len(read["backups"].([]any)) != 1 {
		t.Fatal(status, read)
	}
	checkCommandShape(t, "catalog", c["settings"].Reply, read)
	send("encrypt", "PATCH", "/cloud/encryption")
	s := c["cloud"]
	s.Body = bytes.Replace(s.Body, []byte("local"), []byte(endpoint), 1)
	c["cloud"] = s
	dest := send("cloud", "POST", "/cloud")["destination"].(map[string]any)
	path := "/cloud/" + dest["id"].(string)
	for _, k := range []string{"secret_access_key", "access_key_id", "client_secret", "refresh_token"} {
		if _, ok := dest[k]; ok {
			t.Fatal("unexpected field", k)
		}
	}
	edited := send("edit", "PATCH", path)["destination"].(map[string]any)
	if edited["prefix"] != "" || edited["label"] != "" {
		t.Fatal(edited)
	}
	send("test", "POST", path+"/test")
	send("latest", "POST", path+"/upload-latest")
	send("drop", "DELETE", path)
	send("reset", "PATCH", "/cloud/encryption")
	tokenServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"access_token":"sample","refresh_token":"sample"}`))
	}))
	defer tokenServer.Close()
	cloudHTTPClient = tokenServer.Client()
	t.Setenv("AERUN_GOOGLE_TOKEN_URL", tokenServer.URL)
	drive := send("drive", "POST", "/cloud")["destination"].(map[string]any)

	start := send("start", "POST", "/cloud/"+drive["id"].(string)+"/oauth/start")
	u, err := url.Parse(start["authorize_url"].(string))
	if err != nil {
		t.Fatal(err)
	}
	_, state, _, ok := decodeOAuthState(u.Query().Get("state"))
	if !ok {
		t.Fatal("state")
	}
	exchange := c["exchange"]
	var body map[string]string
	if err = json.Unmarshal(exchange.Body, &body); err != nil {
		t.Fatal(err)
	}
	body["state"] = state
	exchange.Body, err = json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	c["exchange"] = exchange
	if send("exchange", "POST", "/cloud/oauth/exchange")["connected"] != true {
		t.Fatal("exchange")
	}
	c["create"].send(t, ts.URL, root, "POST", prefix+"/run-now", "backup-run", 200)
	queued := send("restore", "POST", "/"+name+"/restore")
	if queued["name"] != name || queued["restore_queued"] != true {
		t.Fatal(queued)
	}
}
