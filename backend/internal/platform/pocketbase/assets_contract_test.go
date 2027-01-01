package pocketbase

import (
	"reflect"
	"testing"
)

func TestCommandAssets(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()
	c := commandCases(t, "assets")
	root := tokens["root"]
	const path = "forum-assets"
	list := func() []any {
		status, read := doJSON(t, ts.URL, "GET", "/api/aerun/"+path, root, "", "")
		if status != 200 {
			t.Fatal(status, read)
		}
		return read["assets"].([]any)
	}
	if len(list()) != 0 {
		t.Fatal("not empty")
	}
	first := c["upload"].image(t, ts.URL, root, "POST", path)["asset"].(map[string]any)
	id := first["id"].(string)
	next := c["replace"].image(t, ts.URL, root, "POST", path+"/"+id+"/replace")["asset"].(map[string]any)
	if first["name"] != c["upload"].Form["name"] || first["url"] == "" || next["url"] != first["url"] || next["id"] != id || !reflect.DeepEqual(list(), []any{next}) {
		t.Fatal(first, next)
	}
	status, stats := doJSON(t, ts.URL, "GET", "/api/aerun/"+path+"/stats", root, "", "")
	if status != 200 || stats["count"] != float64(1) || stats["totalBytes"] != next["size_bytes"] {
		t.Fatal(status, stats)
	}
	deleted := c["remove"].send(t, ts.URL, root, "DELETE", path+"/"+id, "asset-delete", 200)
	if deleted["deleted"] != true || len(list()) != 0 {
		t.Fatal(deleted)
	}
}
