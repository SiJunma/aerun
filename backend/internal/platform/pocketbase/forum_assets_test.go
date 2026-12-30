package pocketbase

// Tests for the forum assets endpoints (Appearance → Forum Assets):
// POST /api/aerun/forum-assets uploads an image and stores its size,
// GET lists it, GET /stats reports the uploaded total alongside the
// server's disk space, and DELETE removes the record and its file.
//
// The properties that matter mirror the design upload command this
// endpoint reuses (readImageUploadMax -> avatarExtension -> FileField):
//   - the stored image is a FILE the record owns, referenced by a short
//     host-agnostic /api/files path, never inline bytes;
//   - the display name defaults to the uploaded file name;
//   - only an administrator with manage_designs may upload, list, read
//     stats or delete; the format is decided by the bytes, not the client;
//   - the stats disk numbers come from the machine (statfs on the data
//     dir), so they are positive on any real filesystem.

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"strings"
	"testing"
)

// onePixelPNG is a valid 1x1 transparent PNG, the smallest upload the
// sniffer recognises.
var onePixelPNG, _ = base64.StdEncoding.DecodeString(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
)

func uploadForumAssetOnce(t testing.TB, serverURL, token, filename string, payload []byte) (int, map[string]any) {
	t.Helper()
	// No `name` field here on purpose: the upload must fall back to the
	// stored file name as the display name.
	body, contentType := multipartBody(t, avatarFormField, filename, payload)
	return postForumAssetMultipart(t, serverURL, token, body, contentType)
}

// uploadForumAssetNamedOnce is the client contract: the original file name
// rides as a plain `name` field next to the `file` part.
func uploadForumAssetNamedOnce(t testing.TB, serverURL, token, filename, displayName string, payload []byte) (int, map[string]any) {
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
	if err := w.WriteField("name", displayName); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return postForumAssetMultipart(t, serverURL, token, &buf, w.FormDataContentType())
}

func postForumAssetMultipart(t testing.TB, serverURL, token string, body io.Reader, contentType string) (int, map[string]any) {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, serverURL+"/api/aerun/forum-assets", body)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", contentType)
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
	var resp map[string]any
	if err := json.Unmarshal(raw, &resp); err != nil {
		t.Fatalf("invalid forum-asset json: %v (%s)", err, raw)
	}
	return res.StatusCode, resp
}

func getForumAssets(t testing.TB, serverURL, token string) (int, map[string]any) {
	t.Helper()
	status, body := getAerunAuthed(t, serverURL+"/api/aerun/forum-assets", token)
	var resp map[string]any
	if err := json.Unmarshal(body, &resp); err != nil {
		t.Fatalf("invalid forum-assets list json: %v (%s)", err, body)
	}
	return status, resp
}

func getForumAssetsStats(t testing.TB, serverURL, token string) (int, map[string]any) {
	t.Helper()
	status, body := getAerunAuthed(t, serverURL+"/api/aerun/forum-assets/stats", token)
	var resp map[string]any
	if err := json.Unmarshal(body, &resp); err != nil {
		t.Fatalf("invalid forum-assets stats json: %v (%s)", err, body)
	}
	return status, resp
}

func TestForumAssetsUploadListStatsDelete(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	// A spectator holds no manage_designs: every assets endpoint refuses.
	for _, path := range []string{"/api/aerun/forum-assets", "/api/aerun/forum-assets/stats"} {
		status, _ := getAerunAuthed(t, ts.URL+path, tokens["spectator"])
		if status != http.StatusForbidden {
			t.Fatalf("spectator GET %s = %d, want 403", path, status)
		}
	}

	// Upload: a file path, the stored byte count and the file name back.
	// The client sends the original file name as the `name` field.
	status, resp := uploadForumAssetNamedOnce(t, ts.URL, tokens["root"], "banner.png", "banner.png", onePixelPNG)
	if status != http.StatusOK {
		t.Fatalf("upload = %d: %v", status, resp)
	}
	asset, ok := resp["asset"].(map[string]any)
	if !ok {
		t.Fatalf("upload response has no asset: %v", resp)
	}
	assetID, _ := asset["id"].(string)
	if assetID == "" {
		t.Fatalf("uploaded asset has no id: %v", asset)
	}
	url, _ := asset["url"].(string)
	if !strings.HasPrefix(url, "/api/files/") || !strings.HasSuffix(url, ".png") {
		t.Errorf("asset url = %q, want a /api/files/.../*.png path", url)
	}
	if size, _ := asset["size_bytes"].(float64); int64(size) != int64(len(onePixelPNG)) {
		t.Errorf("asset size_bytes = %v, want %d", asset["size_bytes"], len(onePixelPNG))
	}
	if name, _ := asset["name"].(string); name != "banner.png" {
		t.Errorf("asset name = %q, want the uploaded file name", name)
	}

	// Without a `name` field the display name falls back to the stored
	// file name; the row is deleted again right away.
	status, resp = uploadForumAssetOnce(t, ts.URL, tokens["root"], "second.png", onePixelPNG)
	if status != http.StatusOK {
		t.Fatalf("nameless upload = %d: %v", status, resp)
	}
	nameless, _ := resp["asset"].(map[string]any)
	if name, _ := nameless["name"].(string); name != "asset.png" {
		t.Errorf("nameless asset name = %q, want the stored file name", name)
	}
	namelessID, _ := nameless["id"].(string)
	status, _, _ = categoryCall(t, http.MethodDelete, ts.URL+"/api/aerun/forum-assets/"+namelessID, "", tokens["root"], "test-idem-asset-delete-nameless")
	if status != http.StatusOK {
		t.Fatalf("delete nameless = %d", status)
	}

	// List: the one row, newest first.
	status, resp = getForumAssets(t, ts.URL, tokens["root"])
	if status != http.StatusOK {
		t.Fatalf("list = %d: %v", status, resp)
	}
	assets, _ := resp["assets"].([]any)
	if len(assets) != 1 {
		t.Fatalf("list has %d assets, want 1", len(assets))
	}

	// Stats: count 1, the uploaded total, and positive disk numbers.
	status, resp = getForumAssetsStats(t, ts.URL, tokens["root"])
	if status != http.StatusOK {
		t.Fatalf("stats = %d: %v", status, resp)
	}
	if count, _ := resp["count"].(float64); count != 1 {
		t.Errorf("stats count = %v, want 1", resp["count"])
	}
	if total, _ := resp["totalBytes"].(float64); int64(total) != int64(len(onePixelPNG)) {
		t.Errorf("stats totalBytes = %v, want %d", resp["totalBytes"], len(onePixelPNG))
	}
	free, _ := resp["diskFreeBytes"].(float64)
	total, _ := resp["diskTotalBytes"].(float64)
	if free <= 0 || total <= 0 || total < free {
		t.Errorf("stats disk = free %v total %v, want positive numbers with total >= free", free, total)
	}

	// A non-image is refused by the byte sniffer, not stored.
	status, _ = uploadForumAssetOnce(t, ts.URL, tokens["root"], "notes.txt", []byte("not an image at all"))
	if status != http.StatusBadRequest {
		t.Errorf("text upload = %d, want 400", status)
	}

	// Delete: the row and its file go away, and the totals follow.
	status, body, _ := categoryCall(t, http.MethodDelete, ts.URL+"/api/aerun/forum-assets/"+assetID, "", tokens["root"], "test-idem-asset-delete")
	if status != http.StatusOK {
		t.Fatalf("delete = %d: %s", status, body)
	}
	status, resp = getForumAssets(t, ts.URL, tokens["root"])
	if status != http.StatusOK {
		t.Fatalf("list after delete = %d: %v", status, resp)
	}
	if assets, _ := resp["assets"].([]any); len(assets) != 0 {
		t.Errorf("list after delete has %d assets, want 0", len(assets))
	}
	status, resp = getForumAssetsStats(t, ts.URL, tokens["root"])
	if status != http.StatusOK {
		t.Fatalf("stats after delete = %d: %v", status, resp)
	}
	if count, _ := resp["count"].(float64); count != 0 {
		t.Errorf("stats count after delete = %v, want 0", resp["count"])
	}
	if total, _ := resp["totalBytes"].(float64); total != 0 {
		t.Errorf("stats totalBytes after delete = %v, want 0", resp["totalBytes"])
	}

	// Deleting the same id again is a 404, not a second delete.
	status, _, _ = categoryCall(t, http.MethodDelete, ts.URL+"/api/aerun/forum-assets/"+assetID, "", tokens["root"], "test-idem-asset-delete-again")
	if status != http.StatusNotFound {
		t.Errorf("second delete = %d, want 404", status)
	}
}

// Replace keeps the public link: same record, same stored file name, new
// bytes (owner, 2026-12-30). Even a format change (PNG -> GIF here) keeps
// the .png name; the served Content-Type is sniffed from the bytes.
func TestForumAssetReplaceKeepsLink(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	status, resp := uploadForumAssetNamedOnce(t, ts.URL, tokens["root"], "header.png", "header.png", onePixelPNG)
	if status != http.StatusOK {
		t.Fatalf("upload = %d: %v", status, resp)
	}
	asset, _ := resp["asset"].(map[string]any)
	assetID, _ := asset["id"].(string)
	url, _ := asset["url"].(string)
	if assetID == "" || url == "" {
		t.Fatalf("uploaded asset = %v", asset)
	}

	onePixelGIF, _ := base64.StdEncoding.DecodeString(
		"R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
	)

	replace := func(token, filename string, payload []byte) (int, map[string]any) {
		body, contentType := multipartBody(t, avatarFormField, filename, payload)
		req, err := http.NewRequest(http.MethodPost, ts.URL+"/api/aerun/forum-assets/"+assetID+"/replace", body)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", contentType)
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
		_ = json.Unmarshal(raw, &out)
		return res.StatusCode, out
	}

	// A spectator holds no manage_designs.
	if status, _ := replace(tokens["spectator"], "new.gif", onePixelGIF); status != http.StatusForbidden {
		t.Fatalf("spectator replace = %d, want 403", status)
	}
	// A non-image is refused and the stored file stays.
	if status, _ := replace(tokens["root"], "notes.txt", []byte("not an image at all")); status != http.StatusBadRequest {
		t.Fatalf("text replace = %d, want 400", status)
	}

	status, resp = replace(tokens["root"], "header-v2.gif", onePixelGIF)
	if status != http.StatusOK {
		t.Fatalf("replace = %d: %v", status, resp)
	}
	replaced, _ := resp["asset"].(map[string]any)
	if got, _ := replaced["url"].(string); got != url {
		t.Errorf("replaced url = %q, want unchanged %q", got, url)
	}
	if got, _ := replaced["id"].(string); got != assetID {
		t.Errorf("replaced id = %q, want %q", got, assetID)
	}
	if size, _ := replaced["size_bytes"].(float64); int64(size) != int64(len(onePixelGIF)) {
		t.Errorf("replaced size_bytes = %v, want %d", replaced["size_bytes"], len(onePixelGIF))
	}
	if name, _ := replaced["name"].(string); name != "header.png" {
		t.Errorf("replaced name = %q, want the original display name", name)
	}

	// The old link now serves the new bytes.
	res, err := http.Get(ts.URL + url)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	served, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusOK || !bytes.Equal(served, onePixelGIF) {
		t.Errorf("GET old link = %d, %d bytes; want 200 with the new GIF bytes", res.StatusCode, len(served))
	}
}
