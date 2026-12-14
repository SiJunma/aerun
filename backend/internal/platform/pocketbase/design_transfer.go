package pocketbase

// Design export / import (ZIP transfer package).
//
//   - GET  /api/aerun/designs/{id}/export — an admin downloads one custom
//     design as a single .zip: a design.json manifest (every scalar field of
//     the card) plus the image files the card owns, under files/.
//   - POST /api/aerun/designs/import — an admin uploads such a ZIP
//     (multipart field "file") and gets a brand-new, inactive custom design
//     back. Import NEVER overwrites or activates anything: the source design
//     may be the live default on another instance, and silently replacing
//     the active design here would be a nasty surprise.
//
// The eight file slots of a design card (bg_default, bg_tablet, bg_mobile,
// favicon, spinner, navbar_logo, placeholder_no_avatar, placeholder_guest)
// travel as bundled files. The *_url columns that point at external
// addresses (an absolute http(s) favicon, a data: spinner, ...) travel as
// URL entries in the manifest instead and are restored verbatim — they need
// no transfer.
// A bg_*_url is upload-only by construction (see updateDesignHandler), so
// backgrounds only ever travel as bundled files.
//
// Like the single-image uploads, the import is deliberately NOT bound to
// enforceIdempotency: that middleware caps buffered bodies at 512 KB and a
// ZIP of backgrounds can never fit. The create is not a converging replace,
// so a double submit makes two inactive copies — visible and deletable,
// never destructive.

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/filesystem"
)

const (
	designTransferFormat        = "aerun-design"
	designTransferVersion       = 1
	designTransferManifestName  = "design.json"
	designTransferManifestMax   = 4 << 20
	designTransferUploadMax     = 64 << 20
	designTransferMaxEntries    = 100
	designTransferJSONFieldMax  = 262144
	designTransferImageFieldMax = 5 << 20
)

// designTransferFileSpec is one file slot of a design card: the FileField that
// holds the bytes, the *_url reference column that names them, the per-file
// ceiling (the collection field's own limit) and the byte sniffer that
// decides the stored extension.
type designTransferFileSpec struct {
	slot      string
	fileField string
	urlField  string
	maxBytes  int64
	sniff     func([]byte) string
}

var designTransferFileSpecs = []designTransferFileSpec{
	{slot: "bg_default", fileField: "bg_default", urlField: "bg_default_url", maxBytes: backgroundUploadMaxBytes, sniff: avatarExtension},
	{slot: "bg_tablet", fileField: "bg_tablet", urlField: "bg_tablet_url", maxBytes: backgroundUploadMaxBytes, sniff: avatarExtension},
	{slot: "bg_mobile", fileField: "bg_mobile", urlField: "bg_mobile_url", maxBytes: backgroundUploadMaxBytes, sniff: avatarExtension},
	{slot: "favicon", fileField: faviconFieldName, urlField: faviconURLFieldName, maxBytes: designTransferImageFieldMax, sniff: faviconExtension},
	{slot: "spinner", fileField: spinnerFieldName, urlField: spinnerURLFieldName, maxBytes: designTransferImageFieldMax, sniff: spinnerExtension},
	{slot: "navbar_logo", fileField: navbarLogoFieldName, urlField: navbarLogoURLFieldName, maxBytes: designTransferImageFieldMax, sniff: navbarLogoExtension},
	{slot: "placeholder_no_avatar", fileField: "placeholder_no_avatar", urlField: "placeholder_no_avatar_url", maxBytes: designTransferImageFieldMax, sniff: avatarExtension},
	{slot: "placeholder_guest", fileField: "placeholder_guest", urlField: "placeholder_guest_url", maxBytes: designTransferImageFieldMax, sniff: avatarExtension},
}

func designTransferSpec(slot string) *designTransferFileSpec {
	for i := range designTransferFileSpecs {
		if designTransferFileSpecs[i].slot == slot {
			return &designTransferFileSpecs[i]
		}
	}
	return nil
}

// designTransferFile is one slot's entry in the manifest: either the bundled
// file's path inside the ZIP ("file") or the external URL to restore
// verbatim ("url"). Exactly one of the two is set.
type designTransferFile struct {
	Slot string `json:"slot"`
	File string `json:"file,omitempty"`
	URL  string `json:"url,omitempty"`
}

type designTransferManifest struct {
	Format     string               `json:"format"`
	Version    int                  `json:"version"`
	ExportedAt string               `json:"exported_at,omitempty"`
	Design     map[string]any       `json:"design"`
	Files      []designTransferFile `json:"files,omitempty"`
}

// designTransferScalarFields are the payload keys that travel in the
// manifest's design object: every editable field of the card except the
// identity (id), the activation pair (is_active / show_in_list — an import
// always lands inactive and unlisted), the timestamps, and the *_url columns
// that a bundled file replaces (those are blanked in the manifest and
// rebuilt on import).
var designTransferScalarFields = []string{
	"name", "description", "css", "js", "forum_title", "base_theme",
	"header_html", "custom_footer_html", "bg_opacity",
	"overwrite_header", "overwrite_footer", "overwrite_title",
	"overwrite_favicon", "overwrite_spinner", "overwrite_navbar_logo", "overwrite_css", "overwrite_js",
	"overwrite_placeholder_no_avatar", "overwrite_placeholder_guest",
	"favicon_url", "spinner_url", "navbar_logo_url",
	"placeholder_no_avatar_url", "placeholder_guest_url",
}

// designTransferStoredPath reports whether a stored *_url already names a
// file owned by the design's own record (the /api/files/<collection>/<record>/
// <filename> shape the uploads write). Such a value is exported as a bundled
// file; any other value — an absolute external URL, a data: URI, a foreign
// path — is carried in the manifest verbatim, so an external favicon survives
// the round trip untouched while a reference into somebody else's storage is
// never chased.
func designTransferStoredPath(record *core.Record, url string) bool {
	if url == "" {
		return false
	}
	prefix := "/api/files/" + record.Collection().Id + "/" + record.Id + "/"
	return strings.HasPrefix(url, prefix)
}

// designTransferFilenameExt returns the extension (with dot, lowercased) of a
// bundled file name such as "files/bg_default.png".
func designTransferExt(zipName string) string {
	return strings.ToLower(path.Ext(zipName))
}

// designExportFileName builds the download name from the design's name:
// spaces and path-hostile characters become dashes, an empty result falls
// back to "design", and the name is capped so the file name stays sane.
func designExportFileName(name string) string {
	var b strings.Builder
	for _, r := range name {
		switch {
		case r == ' ' || r == '\t':
			b.WriteByte('-')
		case r == '/' || r == '\\' || r == ':' || r == '*' || r == '?' || r == '"' || r == '<' || r == '>' || r == '|':
			// dropped: unsafe in a file name
		default:
			b.WriteRune(r)
		}
	}
	base := strings.Trim(b.String(), "-.")
	if base == "" {
		base = "design"
	}
	if runes := []rune(base); len(runes) > 60 {
		base = string(runes[:60])
	}
	return base + ".zip"
}

// designTransferArchive builds the export ZIP for one design record in
// memory: the PocketBase filesystem serves the slot bytes, the sniffer
// derives each bundled file's extension (the stored name's random prefix is
// meaningless outside this instance, so the slot name carries the meaning),
// and the manifest lists every slot that carries anything — file, external
// URL or nothing. The archive is buffered whole (bounded by the field
// ceilings) so a failure mid-read can never send a half-zipped 200.
func designTransferArchive(app core.App, record *core.Record) ([]byte, error) {
	payload := designRecordPayload(record)

	design := make(map[string]any, len(designTransferScalarFields))
	for _, field := range designTransferScalarFields {
		if v, ok := payload[field]; ok {
			design[field] = v
		}
	}

	fs, err := app.NewFilesystem()
	if err != nil {
		return nil, fmt.Errorf("export filesystem: %w", err)
	}
	defer fs.Close()

	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	manifest := designTransferManifest{
		Format:     designTransferFormat,
		Version:    designTransferVersion,
		ExportedAt: time.Now().UTC().Format(time.RFC3339),
		Design:     design,
	}

	for i := range designTransferFileSpecs {
		spec := &designTransferFileSpecs[i]
		stored := record.GetString(spec.fileField)
		url := record.GetString(spec.urlField)

		switch {
		case stored != "" && designTransferStoredPath(record, url):
			key := record.BaseFilesPath() + "/" + stored
			reader, err := fs.GetReader(key)
			if err != nil {
				return nil, fmt.Errorf("export %s: %w", spec.slot, err)
			}
			data, err := io.ReadAll(io.LimitReader(reader, spec.maxBytes+1))
			_ = reader.Close()
			if err != nil {
				return nil, fmt.Errorf("export %s: %w", spec.slot, err)
			}
			if int64(len(data)) > spec.maxBytes {
				return nil, fmt.Errorf("export %s: stored file exceeds its field limit", spec.slot)
			}
			ext := spec.sniff(data)
			if ext == ".bin" {
				// Schema-valid bytes the sniffer cannot name (an SVG favicon
				// sniffed as .bin, say): keep the stored name's extension,
				// which the upload derived the same way.
				ext = strings.ToLower(path.Ext(stored))
			}
			if ext == "" || ext == ".bin" {
				return nil, fmt.Errorf("export %s: unsupported stored file format", spec.slot)
			}
			zipName := "files/" + spec.slot + ext
			w, err := zw.Create(zipName)
			if err != nil {
				return nil, fmt.Errorf("export %s: %w", spec.slot, err)
			}
			if _, err := w.Write(data); err != nil {
				return nil, fmt.Errorf("export %s: %w", spec.slot, err)
			}
			manifest.Files = append(manifest.Files, designTransferFile{Slot: spec.slot, File: zipName})
			// The imported card rebuilds this reference from its own files.
			design[spec.urlField] = ""
		case url != "":
			// An external reference travels verbatim and needs no bytes.
			manifest.Files = append(manifest.Files, designTransferFile{Slot: spec.slot, URL: url})
		}
	}

	manifestBytes, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		return nil, fmt.Errorf("export manifest: %w", err)
	}
	w, err := zw.Create(designTransferManifestName)
	if err != nil {
		return nil, fmt.Errorf("export manifest: %w", err)
	}
	if _, err := w.Write(manifestBytes); err != nil {
		return nil, fmt.Errorf("export manifest: %w", err)
	}
	if err := zw.Close(); err != nil {
		return nil, fmt.Errorf("export zip: %w", err)
	}
	return buf.Bytes(), nil
}

// exportDesignHandler serves GET /api/aerun/designs/{id}/export.
func exportDesignHandler(e *core.RequestEvent) error {
	id := strings.TrimSpace(e.Request.PathValue("id"))
	if id == "" {
		return validationError("design id is required")
	}
	rec, err := findDesignByID(e.App, id)
	if err != nil || rec == nil {
		return notFoundError("design not found")
	}

	archive, err := designTransferArchive(e.App, rec)
	if err != nil {
		return internalError("failed to export design", err)
	}

	_ = recordAuditLog(e.App, "design_exported", e.Auth.Id, map[string]any{
		"target_id": rec.Id,
		"name":      rec.GetString("name"),
	})

	e.Response.Header().Set("Content-Type", "application/zip")
	e.Response.Header().Set("Content-Disposition",
		fmt.Sprintf(`attachment; filename="%s"`, designExportFileName(rec.GetString("name"))))
	return e.Blob(http.StatusOK, "application/zip", archive)
}

// ── Import ───────────────────────────────────────────────────────────────────

// designTransferEntry is one imported slot resolved to bytes: store them on
// the slot's FileField and rebuild the *_url reference from the stored name,
// exactly like the single-image uploads do. A slot carrying only an external
// URL never reaches this list — its value already rides in the manifest's
// design object and is restored like any other scalar.
type designTransferEntry struct {
	spec     *designTransferFileSpec
	fileData []byte
}

func hasDuplicateSlot(entries []designTransferFile) bool {
	seen := make(map[string]bool, len(entries))
	for _, f := range entries {
		if seen[f.Slot] {
			return true
		}
		seen[f.Slot] = true
	}
	return false
}

// parseDesignTransferZip reads and validates a transfer ZIP before anything
// is written: manifest shape and version, JSON payloads within their length
// ceilings, every bundled file present, within its size ceiling and of an
// image format the slot accepts. Any problem is a 400 — the import is
// all-or-nothing, so a bad archive must never leave a half-imported design.
func parseDesignTransferZip(zipBytes []byte) (designTransferManifest, []designTransferEntry, error) {
	var manifest designTransferManifest

	zr, err := zip.NewReader(bytes.NewReader(zipBytes), int64(len(zipBytes)))
	if err != nil {
		return manifest, nil, validationError("uploaded file is not a valid ZIP archive")
	}
	if len(zr.File) > designTransferMaxEntries {
		return manifest, nil, validationError(fmt.Sprintf("design export cannot contain more than %d files", designTransferMaxEntries))
	}

	zipFiles := make(map[string]*zip.File, len(zr.File))
	var manifestFile *zip.File
	for _, zf := range zr.File {
		if zf.FileInfo().IsDir() || strings.HasSuffix(zf.Name, "/") || strings.HasSuffix(zf.Name, "\\") {
			continue
		}
		cleaned, ok := cleanZipPath(zf.Name)
		if !ok || isIgnoredZipPath(cleaned) {
			continue
		}
		if cleaned == designTransferManifestName {
			if manifestFile == nil {
				manifestFile = zf
			}
			continue
		}
		if _, dup := zipFiles[cleaned]; !dup {
			zipFiles[cleaned] = zf
		}
	}
	if manifestFile == nil {
		return manifest, nil, validationError("design.json is missing at the ZIP root")
	}

	manifestBytes, tooLarge, err := readZipEntryLimited(manifestFile, designTransferManifestMax)
	if tooLarge {
		return manifest, nil, validationError(fmt.Sprintf("design.json exceeds the %d MB maximum allowed size", designTransferManifestMax>>20))
	}
	if err != nil {
		return manifest, nil, validationError("design.json could not be read")
	}
	if err := json.Unmarshal(manifestBytes, &manifest); err != nil {
		return manifest, nil, validationError("design.json is not valid JSON")
	}
	if manifest.Format != designTransferFormat || manifest.Version != designTransferVersion {
		return manifest, nil, validationError(fmt.Sprintf("unsupported design export format (expected %s version %d)", designTransferFormat, designTransferVersion))
	}
	if manifest.Design == nil {
		return manifest, nil, validationError("design.json must carry a design object")
	}
	if hasDuplicateSlot(manifest.Files) {
		return manifest, nil, validationError("design.json lists a file slot more than once")
	}

	name, _ := manifest.Design["name"].(string)
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > 128 {
		return manifest, nil, validationError("design.json name is required and must not exceed 128 characters")
	}
	manifest.Design["name"] = name

	if baseRaw, ok := manifest.Design["base_theme"].(string); ok && baseRaw != "" && !isBuiltinTheme(baseRaw) {
		return manifest, nil, validationError("design.json base_theme must be one of light, dark, neutral")
	}
	if opacityRaw, ok := manifest.Design["bg_opacity"]; ok && opacityRaw != nil {
		v, ok := opacityRaw.(float64)
		if !ok || v < 0 || v > 1 {
			return manifest, nil, validationError("design.json bg_opacity must be between 0 and 1")
		}
	}
	for _, field := range []string{"header_html", "custom_footer_html"} {
		raw, present := manifest.Design[field]
		if !present || raw == nil {
			continue
		}
		encoded, err := json.Marshal(raw)
		if err != nil || len(encoded) > designTransferJSONFieldMax {
			return manifest, nil, validationError(fmt.Sprintf("design.json %s exceeds the maximum allowed size", field))
		}
	}
	for _, field := range []string{"css", "js"} {
		if s, ok := manifest.Design[field].(string); ok && len(s) > (512<<10) {
			return manifest, nil, validationError(fmt.Sprintf("design.json %s exceeds the maximum allowed size", field))
		}
	}

	entries := make([]designTransferEntry, 0, len(manifest.Files))
	for _, f := range manifest.Files {
		spec := designTransferSpec(f.Slot)
		if spec == nil {
			return manifest, nil, validationError(fmt.Sprintf("design.json carries an unknown file slot %q", f.Slot))
		}
		if f.File != "" && f.URL != "" {
			return manifest, nil, validationError(fmt.Sprintf("design.json slot %q carries both a file and a URL", f.Slot))
		}
		if f.File == "" {
			// A URL-only entry needs no bytes: the value rides in the
			// manifest's design object and is restored as a scalar
			// (backgrounds are upload-only and never carry one).
			continue
		}
		cleanFile, ok := cleanZipPath(f.File)
		if !ok {
			return manifest, nil, validationError(fmt.Sprintf("design.json slot %q names an invalid file path", f.Slot))
		}
		zf := zipFiles[cleanFile]
		if zf == nil {
			return manifest, nil, validationError(fmt.Sprintf("file %q for slot %q is missing from the ZIP", f.File, f.Slot))
		}
		data, tooLarge, err := readZipEntryLimited(zf, spec.maxBytes)
		if tooLarge {
			return manifest, nil, validationError(fmt.Sprintf("file for slot %q exceeds the maximum allowed size", f.Slot))
		}
		if err != nil {
			return manifest, nil, validationError(fmt.Sprintf("file for slot %q could not be read", f.Slot))
		}
		if len(data) == 0 {
			return manifest, nil, validationError(fmt.Sprintf("file for slot %q is empty", f.Slot))
		}
		// The entry's extension must agree with the sniffed format, so a
		// renamed payload cannot smuggle a wrong Content-Type past the
		// slot's mime list.
		ext := spec.sniff(data)
		if ext == ".bin" {
			return manifest, nil, validationError(fmt.Sprintf("file for slot %q must be a PNG, JPEG, WebP, GIF or SVG image", f.Slot))
		}
		if nameExt := designTransferExt(cleanFile); nameExt != "" && nameExt != ext {
			return manifest, nil, validationError(fmt.Sprintf("file for slot %q has an extension that does not match its contents", f.Slot))
		}
		entries = append(entries, designTransferEntry{spec: spec, fileData: data})
	}

	return manifest, entries, nil
}

// designImportStoredName derives the stored file name for an imported slot
// from the sniffed bytes — the same name the single-image upload would
// write (background → "background<ext>", favicon → "favicon<ext>", spinner →
// "spinner<ext>", placeholders → "avatar<ext>"), so an imported file is
// indistinguishable from an uploaded one. svgOnly slots (favicon, spinner)
// accept SVG; the raster slots were sniffed by avatarExtension, which never
// returns .svg, so a "slot accept" mismatch is impossible here.
func designImportStoredName(spec *designTransferFileSpec, data []byte) string {
	switch spec.slot {
	case "bg_default", "bg_tablet", "bg_mobile":
		return "background" + spec.sniff(data)
	case "favicon":
		return faviconFilePrefix + spec.sniff(data)
	case "spinner":
		return spinnerFilePrefix + spec.sniff(data)
	case "navbar_logo":
		return navbarLogoFilePrefix + spec.sniff(data)
	default:
		return avatarFileName(data)
	}
}

// importDesignHandler serves POST /api/aerun/designs/import. Accepts
// multipart/form-data with a "file" ZIP part (the export archive) and
// creates a new inactive custom design from it. Same permission and
// no-idempotency reasoning as the uploads: see the file header.
func importDesignHandler(e *core.RequestEvent) error {
	zipBytes, err := readImageUploadMaxField(e, "design export", "file", designTransferUploadMax)
	if err != nil {
		return err
	}

	manifest, entries, err := parseDesignTransferZip(zipBytes)
	if err != nil {
		return err
	}
	design := manifest.Design

	col, err := e.App.FindCachedCollectionByNameOrId(designsCollectionName)
	if err != nil {
		return internalError("designs collection unavailable", err)
	}

	now := time.Now()
	rec := core.NewRecord(col)
	rec.Set("name", design["name"])
	if v, ok := design["description"].(string); ok {
		rec.Set("description", v)
	}
	if v, ok := design["css"].(string); ok {
		rec.Set("css", v)
	}
	if v, ok := design["js"].(string); ok {
		rec.Set("js", v)
	}
	if v, ok := design["forum_title"].(string); ok {
		rec.Set("forum_title", v)
	}
	if v, ok := design["base_theme"].(string); ok && v != "" {
		rec.Set("base_theme", v)
	}
	rec.Set("is_active", false)
	rec.Set("show_in_list", false)
	if v, present := design["header_html"]; present && v != nil {
		rec.Set("header_html", v)
	}
	if v, present := design["custom_footer_html"]; present && v != nil {
		rec.Set("custom_footer_html", v)
	}
	for _, name := range overwriteFieldNames {
		if v, ok := design[name].(bool); ok {
			rec.Set(name, v)
		}
	}
	if v, ok := design["bg_opacity"].(float64); ok {
		rec.Set("bg_opacity", v)
	}
	// External references (absolute URLs, data: URIs) restore verbatim.
	// A bundled file's reference is rebuilt below, after its bytes are
	// stored — blanking it here keeps a failed file write from leaving a
	// dangling pointer at the source instance's storage.
	for _, name := range []string{"favicon_url", "spinner_url", "navbar_logo_url", "placeholder_no_avatar_url", "placeholder_guest_url"} {
		if v, ok := design[name].(string); ok {
			rec.Set(name, v)
		}
	}
	rec.Set("created_at", now)
	rec.Set("updated_at", now)

	if err := e.App.Save(rec); err != nil {
		return internalError("failed to create design", err)
	}

	// Store each bundled file onto its slot, then point the slot's *_url
	// column at the freshly stored name — the same two-save shape the
	// uploads use (PocketBase assigns the stored name during the save).
	// A failure here deletes the half-imported record: the admin gets an
	// error, never a design with silently missing images.
	rollback := func(err error) error {
		_ = e.App.Delete(rec)
		return err
	}
	for _, entry := range entries {
		file, err := filesystem.NewFileFromBytes(entry.fileData, designImportStoredName(entry.spec, entry.fileData))
		if err != nil {
			return rollback(internalError("failed to read an imported file", err))
		}
		rec.Set(entry.spec.fileField, file)
		rec.Set("updated_at", time.Now())
		if err := e.App.Save(rec); err != nil {
			return rollback(internalError("failed to store an imported file", err))
		}
		rec.Set(entry.spec.urlField, AvatarFilePath(rec.Collection().Id, rec.Id, rec.GetString(entry.spec.fileField)))
		if err := e.App.Save(rec); err != nil {
			return rollback(internalError("failed to update an imported file reference", err))
		}
	}

	_ = recordAuditLog(e.App, "design_imported", e.Auth.Id, map[string]any{
		"target_id": rec.Id,
		"name":      rec.GetString("name"),
		"files":     len(entries),
	})

	return e.JSON(http.StatusCreated, designRecordPayload(rec))
}
