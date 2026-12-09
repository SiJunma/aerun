package pocketbase

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"strings"
	"testing"
)

// Tests for the ZIP design transfer (design_transfer.go): export packs the
// manifest plus the card's own files, import restores them onto a NEW
// inactive design, and an external favicon URL rides through verbatim.

// putDesignMultipart is the import-side twin of putFaviconMultipart: a
// multipart POST of one ZIP part under the "file" field name.
func putDesignMultipart(t testing.TB, url, token, filename string, payload []byte) (int, []byte) {
	t.Helper()
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	part, err := w.CreateFormFile("file", filename)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(payload); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequest(http.MethodPost, url, &buf)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", w.FormDataContentType())
	if token != "" {
		req.Header.Set("Authorization", token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	return res.StatusCode, body
}

// exportDesignZip is a plain authenticated GET of the export endpoint.
func exportDesignZip(t testing.TB, url, token string) (int, []byte, http.Header) {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	return res.StatusCode, body, res.Header
}

// readZipEntries expands an in-memory ZIP into name → bytes for assertions.
func readZipEntries(t testing.TB, data []byte) map[string][]byte {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatalf("export is not a valid ZIP: %v", err)
	}
	out := make(map[string][]byte, len(zr.File))
	for _, zf := range zr.File {
		rc, err := zf.Open()
		if err != nil {
			t.Fatal(err)
		}
		b, err := io.ReadAll(rc)
		_ = rc.Close()
		if err != nil {
			t.Fatal(err)
		}
		out[zf.Name] = b
	}
	return out
}

// buildDesignTransferZip packs a manifest plus files into a transfer ZIP,
// the way an admin would receive it from an export elsewhere.
func buildDesignTransferZip(t testing.TB, manifest designTransferManifest, files map[string][]byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	raw, err := json.Marshal(manifest)
	if err != nil {
		t.Fatal(err)
	}
	w, err := zw.Create(designTransferManifestName)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.Write(raw); err != nil {
		t.Fatal(err)
	}
	for name, data := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write(data); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestDesignExportImportRoundTrip(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	// A design with scalars, an uploaded background, a placeholder and an
	// external favicon — the full transfer surface.
	id := createTestDesign(t, server.URL, tokens["root"], "TransferSrc")
	status, body, _ := categoryCall(t, http.MethodPatch, server.URL+"/api/aerun/designs/"+id,
		`{"description":"round trip","css":".src{color:red}","js":"window.__src=1;","forum_title":"Src Forum","base_theme":"light","header_html":"<p>Head</p>","custom_footer_html":"<p>Foot</p>","overwrite_css":true,"overwrite_header":true,"bg_opacity":0.5,"is_active":true,"show_in_list":true,"favicon_url":"https://example.invalid/icon.png"}`,
		tokens["root"], "test-idem-design-transfer-patch")
	if status != http.StatusOK {
		t.Fatalf("PATCH source = %d: %s", status, body)
	}
	if st, raw := putFaviconMultipart(t, server.URL+"/api/aerun/designs/"+id+"/background/default", tokens["root"], "bg.png", uploadPNGBytes); st != http.StatusOK {
		t.Fatalf("upload source background = %d: %s", st, raw)
	}
	if st, raw := putFaviconMultipart(t, server.URL+"/api/aerun/designs/"+id+"/placeholder/guest", tokens["root"], "ph.png", uploadPNGBytes); st != http.StatusOK {
		t.Fatalf("upload source placeholder = %d: %s", st, raw)
	}

	// Export is behind manage_designs: anonymous 401, player 403.
	exportURL := server.URL + "/api/aerun/designs/" + id + "/export"
	if st, _, _ := exportDesignZip(t, exportURL, ""); st != http.StatusUnauthorized {
		t.Fatalf("anonymous export = %d, want 401", st)
	}
	if st, _, _ := exportDesignZip(t, exportURL, tokens["player"]); st != http.StatusForbidden {
		t.Fatalf("player export = %d, want 403", st)
	}

	st, archive, header := exportDesignZip(t, exportURL, tokens["root"])
	if st != http.StatusOK {
		t.Fatalf("export = %d: %s", st, archive)
	}
	if ct := header.Get("Content-Type"); ct != "application/zip" {
		t.Fatalf("export Content-Type = %q, want application/zip", ct)
	}
	if cd := header.Get("Content-Disposition"); !strings.Contains(cd, "TransferSrc.zip") {
		t.Fatalf("export Content-Disposition = %q, want a TransferSrc.zip name", cd)
	}

	entries := readZipEntries(t, archive)
	manifestRaw, ok := entries[designTransferManifestName]
	if !ok {
		t.Fatalf("export ZIP has no %s: %v", designTransferManifestName, entries)
	}
	var manifest designTransferManifest
	if err := json.Unmarshal(manifestRaw, &manifest); err != nil {
		t.Fatalf("manifest is not valid JSON: %v", err)
	}
	if manifest.Format != designTransferFormat || manifest.Version != designTransferVersion {
		t.Fatalf("manifest format/version = %q/%d, want %q/%d", manifest.Format, manifest.Version, designTransferFormat, designTransferVersion)
	}
	if manifest.Design["name"] != "TransferSrc" || manifest.Design["css"] != ".src{color:red}" || manifest.Design["base_theme"] != "light" {
		t.Fatalf("manifest design = %v", manifest.Design)
	}
	if _, present := manifest.Design["is_active"]; present {
		t.Fatalf("manifest must not carry is_active: %v", manifest.Design)
	}
	fileSlots := make(map[string]designTransferFile)
	for _, f := range manifest.Files {
		fileSlots[f.Slot] = f
	}
	if bg, ok := fileSlots["bg_default"]; !ok || bg.File != "files/bg_default.png" {
		t.Fatalf("manifest bg_default entry = %+v, want files/bg_default.png", fileSlots["bg_default"])
	}
	if fav, ok := fileSlots["favicon"]; !ok || fav.URL != "https://example.invalid/icon.png" {
		t.Fatalf("manifest favicon entry = %+v, want the external URL verbatim", fileSlots["favicon"])
	}
	if !bytes.Equal(entries["files/bg_default.png"], uploadPNGBytes) {
		t.Fatalf("bundled bg_default.png = %d bytes, want the uploaded PNG", len(entries["files/bg_default.png"]))
	}
	if !bytes.Equal(entries["files/placeholder_guest.png"], uploadPNGBytes) {
		t.Fatalf("bundled placeholder_guest.png = %d bytes, want the uploaded PNG", len(entries["files/placeholder_guest.png"]))
	}

	// Import the same archive back: a NEW design, inactive, unlisted, with
	// its bundled files stored under its own record id.
	importURL := server.URL + "/api/aerun/designs/import"
	if st, raw := putDesignMultipart(t, importURL, "", "TransferSrc.zip", archive); st != http.StatusUnauthorized {
		t.Fatalf("anonymous import = %d, want 401 (%s)", st, raw)
	}
	if st, raw := putDesignMultipart(t, importURL, tokens["player"], "TransferSrc.zip", archive); st != http.StatusForbidden {
		t.Fatalf("player import = %d, want 403 (%s)", st, raw)
	}
	st, raw := putDesignMultipart(t, importURL, tokens["root"], "TransferSrc.zip", archive)
	if st != http.StatusCreated {
		t.Fatalf("import = %d: %s", st, raw)
	}
	var imported map[string]any
	if err := json.Unmarshal(raw, &imported); err != nil {
		t.Fatal(err)
	}
	importedID, _ := imported["id"].(string)
	if importedID == "" || importedID == id {
		t.Fatalf("imported id = %q, want a fresh record id", importedID)
	}
	if imported["name"] != "TransferSrc" || imported["css"] != ".src{color:red}" || imported["base_theme"] != "light" {
		t.Fatalf("imported scalars = %v", imported)
	}
	if imported["is_active"] != false || imported["show_in_list"] != false {
		t.Fatalf("imported is_active/show_in_list = %v/%v, want false/false (never imported active)", imported["is_active"], imported["show_in_list"])
	}
	if imported["favicon_url"] != "https://example.invalid/icon.png" {
		t.Fatalf("imported favicon_url = %v, want the external URL verbatim", imported["favicon_url"])
	}
	for _, field := range []string{"bg_default_url", "placeholder_guest_url"} {
		url, _ := imported[field].(string)
		if !strings.HasPrefix(url, "/api/files/") || !strings.HasSuffix(url, ".png") || !strings.Contains(url, "/"+importedID+"/") {
			t.Fatalf("imported %s = %q, want a fresh /api/files/... under the new record", field, url)
		}
		if st, body := getAerun(t, server.URL+url); st != http.StatusOK || !bytes.Equal(body, uploadPNGBytes) {
			t.Fatalf("GET %s = %d (%d bytes), want 200 with the bundled PNG", url, st, len(body))
		}
	}
	// The source design is untouched by the import.
	st2, body2 := getAerun(t, server.URL+"/api/aerun/designs/"+id)
	if st2 != http.StatusOK {
		t.Fatalf("GET source after import = %d", st2)
	}
	var source map[string]any
	_ = json.Unmarshal(body2, &source)
	if source["is_active"] != true {
		t.Fatalf("source is_active = %v, must stay true", source["is_active"])
	}

	// A second import of the same archive makes a second copy (no
	// idempotency key) — visible, inactive, never an overwrite.
	st, raw = putDesignMultipart(t, importURL, tokens["root"], "TransferSrc.zip", archive)
	if st != http.StatusCreated {
		t.Fatalf("second import = %d: %s", st, raw)
	}
	var second map[string]any
	_ = json.Unmarshal(raw, &second)
	if second["id"] == importedID {
		t.Fatalf("second import reused id %q", second["id"])
	}
}

func TestDesignImportValidation(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	importURL := server.URL + "/api/aerun/designs/import"
	validManifest := func() designTransferManifest {
		return designTransferManifest{
			Format:  designTransferFormat,
			Version: designTransferVersion,
			Design:  map[string]any{"name": "HandMade"},
		}
	}

	// Not a ZIP at all.
	if st, _ := putDesignMultipart(t, importURL, tokens["root"], "x.zip", []byte("not a zip")); st != http.StatusBadRequest {
		t.Fatalf("non-ZIP import = %d, want 400", st)
	}
	// Wrong format / version.
	m := validManifest()
	m.Format = "something-else"
	if st, _ := putDesignMultipart(t, importURL, tokens["root"], "x.zip", buildDesignTransferZip(t, m, nil)); st != http.StatusBadRequest {
		t.Fatalf("unknown format import = %d, want 400", st)
	}
	m = validManifest()
	m.Version = 99
	if st, _ := putDesignMultipart(t, importURL, tokens["root"], "x.zip", buildDesignTransferZip(t, m, nil)); st != http.StatusBadRequest {
		t.Fatalf("unknown version import = %d, want 400", st)
	}
	// Missing name.
	m = validManifest()
	m.Design = map[string]any{}
	if st, _ := putDesignMultipart(t, importURL, tokens["root"], "x.zip", buildDesignTransferZip(t, m, nil)); st != http.StatusBadRequest {
		t.Fatalf("nameless import = %d, want 400", st)
	}
	// Bundled file missing from the archive.
	m = validManifest()
	m.Files = []designTransferFile{{Slot: "bg_default", File: "files/bg_default.png"}}
	if st, _ := putDesignMultipart(t, importURL, tokens["root"], "x.zip", buildDesignTransferZip(t, m, nil)); st != http.StatusBadRequest {
		t.Fatalf("missing-file import = %d, want 400", st)
	}
	// Bundled file that is not an image.
	m = validManifest()
	m.Files = []designTransferFile{{Slot: "bg_default", File: "files/bg_default.png"}}
	if st, _ := putDesignMultipart(t, importURL, tokens["root"], "x.zip", buildDesignTransferZip(t, m, map[string][]byte{"files/bg_default.png": []byte("not an image")})); st != http.StatusBadRequest {
		t.Fatalf("non-image import = %d, want 400", st)
	}
	// Unknown slot.
	m = validManifest()
	m.Files = []designTransferFile{{Slot: "nope", File: "files/nope.png"}}
	if st, _ := putDesignMultipart(t, importURL, tokens["root"], "x.zip", buildDesignTransferZip(t, m, map[string][]byte{"files/nope.png": uploadPNGBytes})); st != http.StatusBadRequest {
		t.Fatalf("unknown-slot import = %d, want 400", st)
	}

	// A well-formed hand-made archive imports cleanly.
	m = validManifest()
	m.Files = []designTransferFile{{Slot: "bg_default", File: "files/bg_default.png"}}
	st, raw := putDesignMultipart(t, importURL, tokens["root"], "hand.zip", buildDesignTransferZip(t, m, map[string][]byte{"files/bg_default.png": uploadPNGBytes}))
	if st != http.StatusCreated {
		t.Fatalf("hand-made import = %d: %s", st, raw)
	}
	var created map[string]any
	_ = json.Unmarshal(raw, &created)
	if created["name"] != "HandMade" {
		t.Fatalf("hand-made import name = %v", created["name"])
	}
	if url, _ := created["bg_default_url"].(string); !strings.HasPrefix(url, "/api/files/") {
		t.Fatalf("hand-made bg_default_url = %q, want a stored file URL", url)
	}
}
