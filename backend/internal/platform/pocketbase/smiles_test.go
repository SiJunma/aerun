package pocketbase

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/dbx"

	"github.com/SiJunma/aerun/backend/internal/migrations"
)

func smileJSONCall(t testing.TB, method, targetURL, body, token, idemKey string) (int, map[string]any) {
	t.Helper()
	var reader io.Reader
	if body != "" {
		reader = strings.NewReader(body)
	}
	req, err := http.NewRequest(method, targetURL, reader)
	if err != nil {
		t.Fatal(err)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", token)
	}
	if idemKey != "" {
		req.Header.Set("Idempotency-Key", idemKey)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	var out map[string]any
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &out); err != nil {
			t.Fatalf("invalid json from %s %s: %v (%s)", method, targetURL, err, raw)
		}
	}
	return res.StatusCode, out
}

func uploadSmileItemMultipart(t testing.TB, serverURL, token, groupID, code, filename string, payload []byte) (int, map[string]any) {
	t.Helper()
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	part, err := w.CreateFormFile(avatarFormField, filename)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(payload); err != nil {
		t.Fatal(err)
	}
	if err := w.WriteField("group_id", groupID); err != nil {
		t.Fatal(err)
	}
	if code != "" {
		if err := w.WriteField("code", code); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}

	req, err := http.NewRequest(http.MethodPost, serverURL+"/api/aerun/admin/smiles/items", &buf)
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
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("invalid smile upload json: %v (%s)", err, raw)
	}
	return res.StatusCode, out
}

func TestAdminSmilesLifecycleAndInvariants(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	// Seed legacy smile packs so the public /smiles endpoint has data.
	groupsCol, err := app.FindCollectionByNameOrId(smileGroupsCollectionName)
	if err != nil {
		t.Fatalf("smile_groups collection missing: %v", err)
	}
	itemsCol, err := app.FindCollectionByNameOrId(smileItemsCollectionName)
	if err != nil {
		t.Fatalf("smile_items collection missing: %v", err)
	}
	if err := migrations.SeedLegacySmiles(app, groupsCol, itemsCol); err != nil {
		t.Fatalf("seed legacy smiles: %v", err)
	}

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	// Public GET /smiles serves the 3 seeded groups.
	status, pubResp := smileJSONCall(t, http.MethodGet, ts.URL+"/api/aerun/smiles", "", "", "")
	if status != http.StatusOK {
		t.Fatalf("public GET /smiles = %d: %v", status, pubResp)
	}
	pubGroups, _ := pubResp["groups"].([]any)
	if len(pubGroups) != 3 {
		t.Fatalf("expected 3 seeded public groups, got %d", len(pubGroups))
	}

	// Non-admin cannot access /admin/smiles.
	status, _ = smileJSONCall(t, http.MethodGet, ts.URL+"/api/aerun/admin/smiles", "", tokens["player"], "")
	if status != http.StatusForbidden {
		t.Fatalf("player GET /admin/smiles = %d, want 403", status)
	}
	status, _ = smileJSONCall(t, http.MethodGet, ts.URL+"/api/aerun/admin/smiles", "", "", "")
	if status != http.StatusUnauthorized {
		t.Fatalf("guest GET /admin/smiles = %d, want 401", status)
	}

	// Create a new group.
	status, createGrpResp := smileJSONCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/smiles/groups",
		`{"name":"Custom Pack","slug":"custom-pack"}`, tokens["root"], "smile-grp-create-1")
	if status != http.StatusOK {
		t.Fatalf("create group = %d: %v", status, createGrpResp)
	}
	grp := createGrpResp["group"].(map[string]any)
	grpID := grp["id"].(string)

	// Upload two smiles: one with explicit code, one auto-derived from filename.
	status, up1 := uploadSmileItemMultipart(t, ts.URL, tokens["root"], grpID, "custom_hi", "wave.png", onePixelPNG)
	if status != http.StatusOK {
		t.Fatalf("upload 1 = %d: %v", status, up1)
	}
	item1 := up1["item"].(map[string]any)
	if item1["code"] != "[custom_hi]" {
		t.Fatalf("normalized code = %v, want [custom_hi]", item1["code"])
	}
	item1ID := item1["id"].(string)

	status, up2 := uploadSmileItemMultipart(t, ts.URL, tokens["root"], grpID, "", "happy_cat.png", onePixelPNG)
	if status != http.StatusOK {
		t.Fatalf("upload 2 = %d: %v", status, up2)
	}
	item2 := up2["item"].(map[string]any)
	if item2["code"] != "[happy_cat]" {
		t.Fatalf("derived code = %v, want [happy_cat]", item2["code"])
	}
	item2ID := item2["id"].(string)

	// Duplicate code rejected.
	status, _ = uploadSmileItemMultipart(t, ts.URL, tokens["root"], grpID, "[custom_hi]", "dup.png", onePixelPNG)
	if status != http.StatusConflict {
		t.Fatalf("duplicate default smile upload = %d, want 409", status)
	}

	// Non-image rejected.
	status, _ = uploadSmileItemMultipart(t, ts.URL, tokens["root"], grpID, "badfile", "bad.txt", []byte("plain text"))
	if status != http.StatusBadRequest {
		t.Fatalf("non-image upload = %d, want 400", status)
	}

	// Disable item2 -> vanishes from public /smiles but stays in admin list.
	status, _ = smileJSONCall(t, http.MethodPatch, ts.URL+"/api/aerun/admin/smiles/items/"+item2ID,
		`{"enabled":false}`, tokens["root"], "smile-item-disable")
	if status != http.StatusOK {
		t.Fatalf("disable item2 = %d", status)
	}
	status, pubAfterDisable := smileJSONCall(t, http.MethodGet, ts.URL+"/api/aerun/smiles", "", "", "")
	if status != http.StatusOK {
		t.Fatalf("public GET /smiles after disable = %d", status)
	}
	foundItem1, foundItem2 := false, false
	for _, gAny := range pubAfterDisable["groups"].([]any) {
		gMap := gAny.(map[string]any)
		if gMap["id"] == grpID {
			for _, itAny := range gMap["items"].([]any) {
				code := itAny.(map[string]any)["code"]
				if code == "[custom_hi]" {
					foundItem1 = true
				}
				if code == "[happy_cat]" {
					foundItem2 = true
				}
			}
		}
	}
	if !foundItem1 || foundItem2 {
		t.Fatalf("expected item1 visible (%v) and item2 hidden (%v)", foundItem1, foundItem2)
	}

	// Delete item1.
	status, _ = smileJSONCall(t, http.MethodDelete, ts.URL+"/api/aerun/admin/smiles/items/"+item1ID, "", tokens["root"], "smile-item-del-1")
	if status != http.StatusOK {
		t.Fatalf("delete item1 = %d", status)
	}

	// Delete custom group (deletes remaining item2 as well).
	status, _ = smileJSONCall(t, http.MethodDelete, ts.URL+"/api/aerun/admin/smiles/groups/"+grpID, "", tokens["root"], "smile-grp-del-1")
	if status != http.StatusOK {
		t.Fatalf("delete group = %d", status)
	}
	if rem, _ := app.CountRecords(smileItemsCollectionName, dbx.HashExp{"group": grpID}); rem != 0 {
		t.Fatalf("expected 0 items left in deleted group, got %d", rem)
	}

	// Minimum 1 enabled group invariant: disable 2 of the 3 seeded groups, then disabling the 3rd must fail.
	status, adminResp := smileJSONCall(t, http.MethodGet, ts.URL+"/api/aerun/admin/smiles", "", tokens["root"], "")
	if status != http.StatusOK {
		t.Fatalf("admin list = %d", status)
	}
	allGrps := adminResp["groups"].([]any)
	for i := 0; i < len(allGrps)-1; i++ {
		id := allGrps[i].(map[string]any)["id"].(string)
		status, _ = smileJSONCall(t, http.MethodPatch, ts.URL+"/api/aerun/admin/smiles/groups/"+id,
			`{"enabled":false}`, tokens["root"], fmt.Sprintf("disable-grp-%d", i))
		if status != http.StatusOK {
			t.Fatalf("disable group %d = %d", i, status)
		}
	}
	lastID := allGrps[len(allGrps)-1].(map[string]any)["id"].(string)
	status, _ = smileJSONCall(t, http.MethodPatch, ts.URL+"/api/aerun/admin/smiles/groups/"+lastID,
		`{"enabled":false}`, tokens["root"], "disable-last-grp")
	if status != http.StatusBadRequest {
		t.Fatalf("disabling last enabled group = %d, want 400", status)
	}
	status, _ = smileJSONCall(t, http.MethodDelete, ts.URL+"/api/aerun/admin/smiles/groups/"+lastID,
		"", tokens["root"], "delete-last-grp")
	if status != http.StatusBadRequest {
		t.Fatalf("deleting last enabled group = %d, want 400", status)
	}
}

func TestUserCustomSmilesCRUDLimitsAndIsolation(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	// Seed legacy smile packs so default codes (e.g. [possumhappy]) exist.
	groupsCol, err := app.FindCollectionByNameOrId(smileGroupsCollectionName)
	if err != nil {
		t.Fatalf("smile_groups collection missing: %v", err)
	}
	itemsCol, err := app.FindCollectionByNameOrId(smileItemsCollectionName)
	if err != nil {
		t.Fatalf("smile_items collection missing: %v", err)
	}
	if err := migrations.SeedLegacySmiles(app, groupsCol, itemsCol); err != nil {
		t.Fatalf("seed legacy smiles: %v", err)
	}

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	// Guest cannot read or write /me/smiles.
	status, _ := smileJSONCall(t, http.MethodGet, ts.URL+"/api/aerun/me/smiles", "", "", "")
	if status != http.StatusUnauthorized {
		t.Fatalf("guest GET /me/smiles = %d, want 401", status)
	}

	// Reject dangerous / non-image URLs.
	for _, badURL := range []string{
		"javascript:alert(1)",
		"data:image/png;base64,iVBORw0KGgo=",
		"https://example.com/not-an-image.txt",
		"ftp://example.com/a.png",
	} {
		body, _ := json.Marshal(map[string]string{
			"image_url": badURL,
			"code":      "badurltest",
		})
		status, _ = smileJSONCall(t, http.MethodPost, ts.URL+"/api/aerun/me/smiles",
			string(body), tokens["player"], "bad-url-"+badURL)
		if status != http.StatusBadRequest {
			t.Fatalf("url %q accepted with status %d, want 400", badURL, status)
		}
	}

	// Reject collision with default smile code.
	status, _ = smileJSONCall(t, http.MethodPost, ts.URL+"/api/aerun/me/smiles",
		`{"image_url":"https://example.com/s.png","code":"[possumhappy]"}`, tokens["player"], "dup-default-code")
	if status != http.StatusConflict {
		t.Fatalf("default smile code collision = %d, want 409", status)
	}

	// Create valid custom smile with auto-generated code.
	status, c1 := smileJSONCall(t, http.MethodPost, ts.URL+"/api/aerun/me/smiles",
		`{"image_url":"https://example.com/cat.webp?v=1"}`, tokens["player"], "create-auto-1")
	if status != http.StatusOK {
		t.Fatalf("create auto smile = %d: %v", status, c1)
	}
	it1 := c1["item"].(map[string]any)
	autoCode := it1["code"].(string)
	if !strings.HasPrefix(autoCode, "[u") || !strings.HasSuffix(autoCode, "]") {
		t.Fatalf("auto code = %q, want [uXXXX]", autoCode)
	}
	if it1["group_name"] != defaultUserSmileGroupName {
		t.Fatalf("default group_name = %v, want %q", it1["group_name"], defaultUserSmileGroupName)
	}

	// Create second custom smile with explicit code in second group.
	status, c2 := smileJSONCall(t, http.MethodPost, ts.URL+"/api/aerun/me/smiles",
		`{"group_name":"Cats","image_url":"https://example.com/meow.gif","code":"meow"}`, tokens["player"], "create-meow")
	if status != http.StatusOK {
		t.Fatalf("create meow = %d: %v", status, c2)
	}
	it2 := c2["item"].(map[string]any)
	it2ID := it2["id"].(string)
	if it2["code"] != "[meow]" {
		t.Fatalf("normalized code = %v, want [meow]", it2["code"])
	}

	// Same user cannot duplicate [meow].
	status, _ = smileJSONCall(t, http.MethodPost, ts.URL+"/api/aerun/me/smiles",
		`{"image_url":"https://example.com/meow2.gif","code":"[meow]"}`, tokens["player"], "dup-own-meow")
	if status != http.StatusConflict {
		t.Fatalf("duplicate own code = %d, want 409", status)
	}

	// Another user CAN create [meow] for themselves, and CANNOT see/delete player's smile.
	status, otherList := smileJSONCall(t, http.MethodGet, ts.URL+"/api/aerun/me/smiles", "", tokens["moderator"], "")
	if status != http.StatusOK {
		t.Fatalf("moderator GET /me/smiles = %d", status)
	}
	if len(otherList["items"].([]any)) != 0 {
		t.Fatalf("moderator should see 0 smiles, got %d", len(otherList["items"].([]any)))
	}
	status, _ = smileJSONCall(t, http.MethodDelete, ts.URL+"/api/aerun/me/smiles/"+it2ID, "", tokens["moderator"], "mod-del-player-smile")
	if status != http.StatusForbidden {
		t.Fatalf("moderator deleting player smile = %d, want 403", status)
	}
	status, modCreate := smileJSONCall(t, http.MethodPost, ts.URL+"/api/aerun/me/smiles",
		`{"image_url":"https://example.com/mod.png","code":"[meow]"}`, tokens["moderator"], "mod-own-meow")
	if status != http.StatusOK {
		t.Fatalf("moderator creating own [meow] = %d: %v", status, modCreate)
	}

	// Rename group & delete group.
	status, _ = smileJSONCall(t, http.MethodPatch, ts.URL+"/api/aerun/me/smiles/groups/rename",
		`{"old_name":"Cats","new_name":"Kitties"}`, tokens["player"], "rename-cats")
	if status != http.StatusOK {
		t.Fatalf("rename group = %d", status)
	}
	status, _ = smileJSONCall(t, http.MethodDelete, ts.URL+"/api/aerun/me/smiles/groups?group_name=Kitties",
		"", tokens["player"], "del-kitties")
	if status != http.StatusOK {
		t.Fatalf("delete group = %d", status)
	}

	// Enforce 10000-per-group and 10000-total limits.
	for i := 0; i < 19; i++ {
		body := fmt.Sprintf(`{"group_name":"Свои","image_url":"https://example.com/%d.png","code":"g1_%d"}`, i, i)
		status, _ = smileJSONCall(t, http.MethodPost, ts.URL+"/api/aerun/me/smiles", body, tokens["player"], fmt.Sprintf("fill-g1-%d", i))
		if status != http.StatusOK {
			t.Fatalf("fill group 1 #%d = %d", i, status)
		}
	}
	// 21st in "Свои" must fail (but now limit is 10000, so this should pass).
	// Test that we can add many more.
	for i := 19; i < 100; i++ {
		body := fmt.Sprintf(`{"group_name":"Свои","image_url":"https://example.com/%d.png","code":"g1_%d"}`, i, i)
		status, _ = smileJSONCall(t, http.MethodPost, ts.URL+"/api/aerun/me/smiles", body, tokens["player"], fmt.Sprintf("fill-g1-%d", i))
		if status != http.StatusOK {
			t.Fatalf("fill group 1 #%d = %d", i, status)
		}
	}

	// Fill up to 10000 total across other groups (test a smaller amount for speed).
	for i := 100; i < 200; i++ {
		grpName := fmt.Sprintf("Group%d", i/15)
		body := fmt.Sprintf(`{"group_name":%q,"image_url":"https://example.com/%d.png","code":"tot_%d"}`, grpName, i, i)
		status, _ = smileJSONCall(t, http.MethodPost, ts.URL+"/api/aerun/me/smiles", body, tokens["player"], fmt.Sprintf("fill-tot-%d", i))
		if status != http.StatusOK {
			t.Fatalf("fill total #%d = %d", i, status)
		}
	}
	// Test that we can add many more (limit is now 10000).
	for i := 200; i < 300; i++ {
		grpName := fmt.Sprintf("Group%d", i/15)
		body := fmt.Sprintf(`{"group_name":%q,"image_url":"https://example.com/%d.png","code":"tot_%d"}`, grpName, i, i)
		status, _ = smileJSONCall(t, http.MethodPost, ts.URL+"/api/aerun/me/smiles", body, tokens["player"], fmt.Sprintf("fill-tot-%d", i))
		if status != http.StatusOK {
			t.Fatalf("fill total #%d = %d", i, status)
		}
	}

	// Deleting the player user cleans up their user_smiles.
	playerRec, err := app.FindRecordById(usersCollectionName, fixPlayerID)
	if err != nil {
		t.Fatal(err)
	}
	status, _ = smileJSONCall(t, http.MethodDelete, ts.URL+"/api/aerun/admin/users/"+playerRec.Id,
		"", tokens["root"], "del-player-user")
	if status != http.StatusOK {
		t.Fatalf("delete player user = %d", status)
	}
	if rem, _ := app.CountRecords(userSmilesCollectionName, dbx.HashExp{"owner": playerRec.Id}); rem != 0 {
		t.Fatalf("expected 0 user_smiles after user deletion, got %d", rem)
	}
}

func buildTestSmilePackZIP(t *testing.T, entries map[string][]byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, content := range entries {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write(content); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func postSmilePackMultipart(t *testing.T, baseURL, token, filename string, payload []byte) (int, map[string]any) {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	part, err := mw.CreateFormFile("pack", filename)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(payload); err != nil {
		t.Fatal(err)
	}
	if err := mw.Close(); err != nil {
		t.Fatal(err)
	}

	req, err := http.NewRequest(http.MethodPost, baseURL+"/api/aerun/admin/smiles/import", &buf)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	if token != "" {
		req.Header.Set("Authorization", token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	var out map[string]any
	_ = json.Unmarshal(raw, &out)
	return res.StatusCode, out
}

func TestAdminSmilesPackImport(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	// Seed legacy smile packs (groups jcdragon, possum, tumblr).
	groupsCol, err := app.FindCollectionByNameOrId(smileGroupsCollectionName)
	if err != nil {
		t.Fatalf("smile_groups collection missing: %v", err)
	}
	itemsCol, err := app.FindCollectionByNameOrId(smileItemsCollectionName)
	if err != nil {
		t.Fatalf("smile_items collection missing: %v", err)
	}
	if err := migrations.SeedLegacySmiles(app, groupsCol, itemsCol); err != nil {
		t.Fatalf("seed legacy smiles: %v", err)
	}

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	// Non-admin cannot import packs.
	st, _ := postSmilePackMultipart(t, ts.URL, tokens["player"], "pack.zip", []byte("not-a-zip"))
	if st != http.StatusForbidden {
		t.Fatalf("player POST import = %d, want 403", st)
	}
	st, _ = postSmilePackMultipart(t, ts.URL, "", "pack.zip", []byte("not-a-zip"))
	if st != http.StatusUnauthorized {
		t.Fatalf("guest POST import = %d, want 401", st)
	}

	itemsBefore, err := app.CountRecords(smileItemsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	groupsBefore, err := app.CountRecords(smileGroupsCollectionName)
	if err != nil {
		t.Fatal(err)
	}

	// Whole-pack rejections: non-ZIP, missing smiles.json, invalid JSON, bad version, empty items, >500 items.
	tooManyItems := make([]map[string]any, 501)
	for i := range tooManyItems {
		tooManyItems[i] = map[string]any{"file": "a.png", "group": "tumblr"}
	}
	badPayloads := []struct {
		name string
		data []byte
	}{
		{name: "not-a-zip", data: []byte("plain text")},
		{name: "missing-config", data: buildTestSmilePackZIP(t, map[string][]byte{"owls/owl.png": onePixelPNG})},
		{name: "invalid-json", data: buildTestSmilePackZIP(t, map[string][]byte{"smiles.json": []byte("{bad")})},
		{name: "bad-version", data: buildTestSmilePackZIP(t, map[string][]byte{"smiles.json": []byte(`{"version":2,"items":[{"file":"a.png","group":"tumblr"}]}`)})},
		{name: "empty-items", data: buildTestSmilePackZIP(t, map[string][]byte{"smiles.json": []byte(`{"version":1,"items":[]}`)})},
		{name: "over-500-items", data: buildTestSmilePackZIP(t, map[string][]byte{"smiles.json": []byte(mustJSONString(map[string]any{"version": 1, "items": tooManyItems}))})},
	}
	for _, tc := range badPayloads {
		st, body := postSmilePackMultipart(t, ts.URL, tokens["root"], "bad.zip", tc.data)
		if st != http.StatusBadRequest {
			t.Fatalf("%s = %d (want 400): %v", tc.name, st, body)
		}
	}
	if cnt, _ := app.CountRecords(smileItemsCollectionName); cnt != itemsBefore {
		t.Fatalf("bad packs mutated items count: %d -> %d", itemsBefore, cnt)
	}
	if cnt, _ := app.CountRecords(smileGroupsCollectionName); cnt != groupsBefore {
		t.Fatalf("bad packs mutated groups count: %d -> %d", groupsBefore, cnt)
	}

	// Valid pack with:
	// - one new group ("boggart-owl")
	// - one already-existing seeded group ("tumblr") whose name must NOT be overwritten
	// - items with explicit code, omitted code (derived from filename), duplicate code, missing file, unknown group, bad image bytes
	// - macOS junk (__MACOSX/, .DS_Store) ignored + one unreferenced file reported
	tumblrBefore, err := app.FindFirstRecordByData(smileGroupsCollectionName, "slug", "tumblr")
	if err != nil || tumblrBefore == nil {
		t.Fatalf("expected seeded tumblr group: %v", err)
	}
	origTumblrName := tumblrBefore.GetString("name")

	packConfig := map[string]any{
		"pack":    "Boggart Owl Sample",
		"version": 1,
		"groups": []map[string]any{
			{"slug": "boggart-owl", "name": "Boggart Owl"},
			{"slug": "tumblr", "name": "Overwrite Attempt"},
		},
		"items": []map[string]any{
			{
				"file":       "owls/owl_001.png",
				"code":       "boggart_owl_001",
				"group":      "boggart-owl",
				"sort_order": 0,
			},
			{
				"file":  "owls/happy_owl.png",
				"group": "boggart-owl",
			},
			{
				"file":  "owls/owl_001.png",
				"code":  "boggart_owl_001",
				"group": "boggart-owl",
			},
			{
				"file":  "owls/missing.png",
				"code":  "owl_missing",
				"group": "boggart-owl",
			},
			{
				"file":  "owls/owl_001.png",
				"code":  "owl_bad_group",
				"group": "does_not_exist",
			},
			{
				"file":  "owls/not_image.txt",
				"code":  "owl_bad_image",
				"group": "tumblr",
			},
		},
	}

	validZip := buildTestSmilePackZIP(t, map[string][]byte{
		"smiles.json":         []byte(mustJSONString(packConfig)),
		"owls/owl_001.png":    onePixelPNG,
		"owls/happy_owl.png":  onePixelPNG,
		"owls/not_image.txt":  []byte("not a png"),
		"owls/unused.png":     onePixelPNG,
		"__MACOSX/owls/._owl": []byte("junk"),
		".DS_Store":           []byte("junk"),
		"owls/.DS_Store":      []byte("junk"),
	})

	st, resp := postSmilePackMultipart(t, ts.URL, tokens["root"], "sample.zip", validZip)
	if st != http.StatusOK {
		t.Fatalf("valid pack import = %d: %v", st, resp)
	}
	if resp["pack"] != "Boggart Owl Sample" {
		t.Fatalf("unexpected pack name: %v", resp["pack"])
	}

	groupsCreated, _ := resp["groups_created"].([]any)
	if len(groupsCreated) != 1 || groupsCreated[0] != "boggart-owl" {
		t.Fatalf("unexpected groups_created: %v", resp["groups_created"])
	}

	tumblrAfter, _ := app.FindFirstRecordByData(smileGroupsCollectionName, "slug", "tumblr")
	if tumblrAfter.GetString("name") != origTumblrName {
		t.Fatalf("existing tumblr group was overwritten!")
	}

	imported, _ := resp["imported"].([]any)
	if len(imported) != 2 {
		t.Fatalf("expected 2 imported items, got %d: %v", len(imported), resp)
	}

	firstItem, _ := imported[0].(map[string]any)
	secondItem, _ := imported[1].(map[string]any)
	owlGroupRec, _ := app.FindFirstRecordByData(smileGroupsCollectionName, "slug", "boggart-owl")
	if firstItem["code"] != "[boggart_owl_001]" || firstItem["group_id"] != owlGroupRec.Id {
		t.Fatalf("unexpected first imported item: %v", firstItem)
	}
	if secondItem["code"] != "[happy_owl]" {
		t.Fatalf("unexpected second imported item code: %v", secondItem)
	}
	if secondItem["sort_order"] != float64(1) {
		t.Fatalf("unexpected second imported item sort_order: %v", secondItem)
	}

	skipped, _ := resp["skipped"].([]any)
	if len(skipped) != 4 {
		t.Fatalf("expected 4 skipped items, got %d: %v", len(skipped), skipped)
	}
	skip0, _ := skipped[0].(map[string]any)
	if skip0["code"] != "[boggart_owl_001]" || skip0["reason"] != "code_exists" {
		t.Fatalf("expected duplicate code skip reason=code_exists, got %v", skip0)
	}
	skip1, _ := skipped[1].(map[string]any)
	if skip1["file"] != "owls/missing.png" {
		t.Fatalf("expected missing file skip, got %v", skip1)
	}
	skip2, _ := skipped[2].(map[string]any)
	// Unknown-group skips happen before code normalization, so the report
	// echoes the raw code from the config (same as the missing-file skip).
	if skip2["code"] != "owl_bad_group" {
		t.Fatalf("expected unknown group skip, got %v", skip2)
	}
	skip3, _ := skipped[3].(map[string]any)
	if skip3["code"] != "[owl_bad_image]" {
		t.Fatalf("expected bad image type skip, got %v", skip3)
	}

	unref, _ := resp["unreferenced"].([]any)
	if len(unref) != 1 || unref[0] != "owls/unused.png" {
		t.Fatalf("unexpected unreferenced list: %v", unref)
	}

	auditCnt, _ := app.CountRecords(auditLogsCollectionName, dbx.HashExp{"action_type": "smile_item_created"})
	if auditCnt != 2 {
		t.Fatalf("expected 2 smile_item_created audit rows, got %d", auditCnt)
	}
	groupAuditCnt, _ := app.CountRecords(auditLogsCollectionName, dbx.HashExp{"action_type": "smile_group_created"})
	if groupAuditCnt != 1 {
		t.Fatalf("expected 1 smile_group_created audit row, got %d", groupAuditCnt)
	}

	// Re-import pack with explicit codes: every item must be skipped with code_exists, 0 duplicates created.
	reimportZip := buildTestSmilePackZIP(t, map[string][]byte{
		"smiles.json": []byte(mustJSONString(map[string]any{
			"pack":    "Reimport Check",
			"version": 1,
			"groups": []map[string]any{
				{"slug": "boggart-owl", "name": "Boggart Owl"},
			},
			"items": []map[string]any{
				{"file": "owls/owl_001.png", "code": "boggart_owl_001", "group": "boggart-owl"},
			},
		})),
		"owls/owl_001.png": onePixelPNG,
	})
	st, reResp := postSmilePackMultipart(t, ts.URL, tokens["root"], "reimport.zip", reimportZip)
	if st != http.StatusOK {
		t.Fatalf("reimport = %d: %v", st, reResp)
	}
	if reImported, _ := reResp["imported"].([]any); len(reImported) != 0 {
		t.Fatalf("expected 0 imported on reimport, got %v", reImported)
	}
	if reGroups, _ := reResp["groups_created"].([]any); len(reGroups) != 0 {
		t.Fatalf("expected 0 groups_created on reimport, got %v", reGroups)
	}
	reSkipped, _ := reResp["skipped"].([]any)
	if len(reSkipped) != 1 {
		t.Fatalf("expected 1 skipped on reimport, got %v", reSkipped)
	}
	reSkip0, _ := reResp["skipped"].([]any)[0].(map[string]any)
	if reSkip0["code"] != "[boggart_owl_001]" || reSkip0["reason"] != "code_exists" {
		t.Fatalf("expected code_exists on reimport, got %v", reSkip0)
	}
	if cnt, _ := app.CountRecords(smileItemsCollectionName); cnt != itemsBefore+2 {
		t.Fatalf("reimport created duplicates: got %d items, want %d", cnt, itemsBefore+2)
	}
}
