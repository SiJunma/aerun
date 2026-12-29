package pocketbase

// Tests for the admin backups feature (PLAN_Admin_Backups.md phases
// 1-2): the catalog pipeline, retention, the root-only gate, upload
// verification and the write lock. HTTP cases drive a real test server
// on the standard harness (newAerunTestApp + seedIdentityFixtures);
// the pure helpers are unit-tested directly.

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

// withBackupCatalog points the catalog at a temp dir for one test.
func withBackupCatalog(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("AERUN_BACKUP_DIR", dir)
	return dir
}

// TestBackupCatalogDirFor pins the catalog location: the VPS layout
// backend/pb_data resolves to the project-root backups/ where
// deploy.py, the restore watcher and pre-feature archives live --
// not backend/backups, which rendered an empty catalog and 0 free
// space on prod (2026-12-13).
func TestBackupCatalogDirFor(t *testing.T) {
	cases := map[string]string{
		"/home/deploy/project/backend/pb_data": "/home/deploy/project/backups",
		"/srv/forum/pb_data":                   "/srv/forum/backups",
	}
	for in, want := range cases {
		// A rooted path on Windows also acquires the current drive.
		want, err := filepath.Abs(filepath.FromSlash(want))
		if err != nil {
			t.Fatal(err)
		}
		if got := backupCatalogDirFor(in); got != want {
			t.Fatalf("backupCatalogDirFor(%q) = %q, want %q", in, got, want)
		}
	}
	if free, total, err := diskStatsExisting(filepath.Join(t.TempDir(), "nope", "backups")); err != nil || total == 0 || free == 0 {
		t.Fatalf("diskStatsExisting on missing dir: free=%d total=%d err=%v", free, total, err)
	}
}

// TestBackupNameAndCompat unit-tests the name grammar and the §1.6
// compatibility rule.
func TestBackupNameAndCompat(t *testing.T) {
	if _, ok := parseBackupStamp("pb_data-backup-20261212-030000.tgz"); !ok {
		t.Fatal("canonical name must parse")
	}
	if _, ok := parseBackupStamp("pb_data-backup-20261212.tgz"); ok {
		t.Fatal("stamp-less name must not parse")
	}
	if _, ok := parseBackupStamp("../pb_data-backup-20261212-030000.tgz"); ok {
		t.Fatal("traversal name must not parse")
	}
	now := time.Date(2026, 12, 12, 3, 0, 0, 0, time.UTC)
	if backupFileName(now) != "pb_data-backup-20261212-030000.tgz" {
		t.Fatalf("name mismatch: %s", backupFileName(now))
	}

	manOlder := &backupManifest{ForumID: "inst-a", MigrationHead: 1000}
	manSame := &backupManifest{ForumID: "inst-a", MigrationHead: 2000}
	manNewer := &backupManifest{ForumID: "inst-a", MigrationHead: 3000}
	manForeign := &backupManifest{ForumID: "inst-b", MigrationHead: 2000}
	manHeadless := &backupManifest{ForumID: "inst-a"}

	cases := []struct {
		man  *backupManifest
		want string
	}{
		{manOlder, backupCompatOlder},
		{manSame, backupCompatOK},
		{manNewer, backupCompatNewer},
		{manForeign, backupCompatForeign},
		{manHeadless, backupCompatUnverifiable},
		{nil, backupCompatNoManifest},
	}
	for _, c := range cases {
		if got := backupCompatibility(c.man, 2000, "inst-a"); got != c.want {
			t.Fatalf("compat(%+v) = %s, want %s", c.man, got, c.want)
		}
	}
	// Empty instance id on either side is unverifiable, never foreign.
	if got := backupCompatibility(manForeign, 2000, ""); got != backupCompatOK {
		t.Fatalf("empty local id must not read foreign, got %s", got)
	}
	// Restore verdicts. Foreign is allowed at the LIST level (the
	// button stays enabled); the explicit confirm_foreign gate lives
	// at the endpoint and is pinned by TestBackupRestoreQueuePreflight.
	if backupRestoreAllowed(backupCompatNewer) || backupRestoreAllowed(backupCompatBroken) {
		t.Fatal("newer/broken must refuse restore")
	}
	if !backupRestoreAllowed(backupCompatOlder) || !backupRestoreAllowed(backupCompatOK) ||
		!backupRestoreAllowed(backupCompatNoManifest) || !backupRestoreAllowed(backupCompatForeign) {
		t.Fatal("older/ok/no-manifest/foreign must allow restore (foreign behind its confirm)")
	}
}

// TestBackupSettingsValidators covers the schedule field validation.
func TestBackupSettingsValidators(t *testing.T) {
	for _, v := range []string{"daily", "weekly", "monthly", "every_n_days"} {
		if !validAutoBackupFrequency(v) {
			t.Fatalf("frequency %q must be valid", v)
		}
	}
	for _, v := range []string{"", "hourly", "Daily"} {
		if validAutoBackupFrequency(v) {
			t.Fatalf("frequency %q must be invalid", v)
		}
	}
	for _, v := range []string{"03:00", "00:00", "23:59"} {
		if !validAutoBackupTime(v) {
			t.Fatalf("time %q must be valid", v)
		}
	}
	for _, v := range []string{"3:00", "24:00", "03:60", "ab:cd", ""} {
		if validAutoBackupTime(v) {
			t.Fatalf("time %q must be invalid", v)
		}
	}
	if !validIANATimezone("America/Toronto") || !validIANATimezone("UTC") {
		t.Fatal("real zones must validate")
	}
	if validIANATimezone("Mars/Olympus") || validIANATimezone("") {
		t.Fatal("bogus zones must not validate")
	}
	if got := clampBackupRetention(0); got != 7 {
		t.Fatalf("retention 0 must clamp to default 7, got %d", got)
	}
	if got := clampBackupRetention(9999); got != 365 {
		t.Fatalf("retention must clamp to ceiling 365, got %d", got)
	}
}

// TestAutoBackupScheduleMath checks due/next computation across
// frequencies in a non-UTC zone.
func TestAutoBackupScheduleMath(t *testing.T) {
	loc, err := time.LoadLocation("America/Toronto")
	if err != nil {
		t.Skip("tzdata unavailable")
	}
	base := forumSettings{
		AutoBackupFrequency:    "daily",
		AutoBackupTime:         "03:00",
		AutoBackupTimezone:     "America/Toronto",
		AutoBackupIntervalDays: 7,
	}
	now := time.Date(2026, 12, 12, 2, 0, 0, 0, loc)
	next, ok := nextAutoBackupTime(base, now)
	if !ok {
		t.Fatal("daily next must resolve")
	}
	wantNext := time.Date(2026, 12, 12, 3, 0, 0, 0, loc).UTC()
	if !next.Equal(wantNext) {
		t.Fatalf("daily next = %v, want %v", next, wantNext)
	}
	nowDue := time.Date(2026, 12, 12, 3, 5, 0, 0, loc)
	if !autoBackupDue(base, nowDue) {
		t.Fatal("03:05 must be due for a 03:00 daily schedule")
	}
	base.BackupLastSuccessAt = time.Date(2026, 12, 12, 3, 2, 0, 0, loc).UTC().Format(time.RFC3339)
	if autoBackupDue(base, nowDue) {
		t.Fatal("a success at 03:02 must cover the 03:00 moment")
	}
	weekly := forumSettings{
		AutoBackupFrequency: "weekly",
		AutoBackupTime:      "03:00",
		AutoBackupTimezone:  "America/Toronto",
		AutoBackupWeekday:   1,
	}
	nowSun := time.Date(2026, 12, 13, 12, 0, 0, 0, loc) // Sunday
	nextW, ok := nextAutoBackupTime(weekly, nowSun)
	if !ok || nextW.Weekday() != time.Monday {
		t.Fatalf("weekly next must be Monday, got %v ok=%v", nextW, ok)
	}
	monthly := forumSettings{
		AutoBackupFrequency: "monthly",
		AutoBackupTime:      "03:00",
		AutoBackupTimezone:  "UTC",
	}
	nowMid := time.Date(2026, 12, 15, 0, 0, 0, 0, time.UTC)
	nextM, ok := nextAutoBackupTime(monthly, nowMid)
	if !ok || nextM.Day() != 1 || nextM.Month() != time.January {
		t.Fatalf("monthly next must be Jan 1, got %v ok=%v", nextM, ok)
	}
	every := forumSettings{
		AutoBackupFrequency:    "every_n_days",
		AutoBackupIntervalDays: 7,
		AutoBackupTime:         "03:00",
		AutoBackupTimezone:     "UTC",
		BackupLastSuccessAt:    "2026-12-05T03:01:00Z",
	}
	nowE := time.Date(2026, 12, 11, 4, 0, 0, 0, time.UTC)
	nextE, ok := nextAutoBackupTime(every, nowE)
	if !ok || nextE.Day() != 12 {
		t.Fatalf("every-7-days next must be Dec 12, got %v ok=%v", nextE, ok)
	}
	if autoBackupDue(every, nowE) {
		t.Fatal("Dec 11 must not be due when the anchor puts the next run on Dec 12")
	}
	nowE2 := time.Date(2026, 12, 12, 3, 30, 0, 0, time.UTC)
	if !autoBackupDue(every, nowE2) {
		t.Fatal("Dec 12 03:30 must be due")
	}
}

// TestBackupCreateListDownloadDelete drives the full cycle over HTTP
// on a real test app with a temp catalog.
func TestBackupCreateListDownloadDelete(t *testing.T) {
	catalog := withBackupCatalog(t)
	app := newAerunTestApp(t)
	defer app.Cleanup()
	ts := newTestServer(t, app)
	defer ts.Close()
	tokens := seedIdentityFixtures(t, app)

	status, _ := getAerunAuthed(t, ts.URL+"/api/aerun/admin/backups", "")
	if status != http.StatusUnauthorized {
		t.Fatalf("guest list: want 401, got %d", status)
	}
	status, _ = getAerunAuthed(t, ts.URL+"/api/aerun/admin/backups", tokens["player"])
	if status != http.StatusForbidden {
		t.Fatalf("player list: want 403, got %d", status)
	}
	status, _ = getAerunAuthed(t, ts.URL+"/api/aerun/admin/backups", tokens["moderator"])
	if status != http.StatusForbidden {
		t.Fatalf("moderator list: want 403, got %d", status)
	}
	status, body := getAerunAuthed(t, ts.URL+"/api/aerun/admin/backups", tokens["root"])
	if status != http.StatusOK {
		t.Fatalf("root list: want 200, got %d (%s)", status, body)
	}
	var listed struct {
		Backups []backupEntry `json:"backups"`
		Summary backupSummary `json:"summary"`
	}
	if err := json.Unmarshal(body, &listed); err != nil {
		t.Fatalf("list decode: %v", err)
	}
	if listed.Summary.Count != 0 {
		t.Fatalf("fresh catalog must be empty, got %d", listed.Summary.Count)
	}

	status, _, _ = categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups", `{}`, tokens["player"], "idem-backup-player")
	if status != http.StatusForbidden {
		t.Fatalf("player create: want 403, got %d", status)
	}

	status, body, _ = categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups", `{}`, tokens["root"], "idem-backup-create-1")
	if status != http.StatusOK {
		t.Fatalf("root create: want 200, got %d (%s)", status, body)
	}
	var createdResp struct {
		Backup backupEntry `json:"backup"`
	}
	if err := json.Unmarshal(body, &createdResp); err != nil {
		t.Fatalf("create decode: %v", err)
	}
	name := createdResp.Backup.Name
	if _, ok := parseBackupStamp(name); !ok {
		t.Fatalf("created name %q is not canonical", name)
	}
	path := filepath.Join(catalog, name)
	info, err := os.Stat(path)
	if err != nil || info.Size() == 0 {
		t.Fatalf("backup file missing/empty: %v", err)
	}
	man, mstatus := readBackupManifest(path)
	if mstatus != "ok" || man == nil {
		t.Fatalf("manifest status %q", mstatus)
	}
	if delta := man.SizeBytes - info.Size(); delta > backupManifestSizeTolerance || delta < -backupManifestSizeTolerance {
		t.Fatalf("manifest size_bytes %d vs file size %d: outside %d-byte tolerance", man.SizeBytes, info.Size(), backupManifestSizeTolerance)
	}
	if man.MigrationHead != currentMigrationHead() {
		t.Fatalf("manifest head %d != code head %d", man.MigrationHead, currentMigrationHead())
	}
	if err := verifyBackupArchive(path); err != nil {
		t.Fatalf("created archive must verify: %v", err)
	}

	status, body = getAerunAuthed(t, ts.URL+"/api/aerun/admin/backups", tokens["root"])
	if status != http.StatusOK {
		t.Fatalf("root re-list: want 200, got %d", status)
	}
	if err := json.Unmarshal(body, &listed); err != nil {
		t.Fatal(err)
	}
	if listed.Summary.Count != 1 || listed.Backups[0].Name != name {
		t.Fatalf("list after create mismatch: %+v", listed.Backups)
	}
	if listed.Backups[0].Compatibility != backupCompatOK || !listed.Backups[0].RestoreAllowed {
		t.Fatalf("fresh backup must be ok/restorable: %+v", listed.Backups[0])
	}

	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/aerun/admin/backups/"+name+"/download", nil)
	req.Header.Set("Authorization", tokens["root"])
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	dl, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("download: want 200, got %d", resp.StatusCode)
	}
	if int64(len(dl)) != info.Size() {
		t.Fatalf("download size %d != %d", len(dl), info.Size())
	}
	if cd := resp.Header.Get("Content-Disposition"); !strings.Contains(cd, name) {
		t.Fatalf("download disposition %q lacks the canonical name", cd)
	}

	status, _, _ = categoryCall(t, http.MethodDelete, ts.URL+"/api/aerun/admin/backups/"+name, ``, tokens["player"], "idem-backup-del-player")
	if status != http.StatusForbidden {
		t.Fatalf("player delete: want 403, got %d", status)
	}
	status, body, _ = categoryCall(t, http.MethodDelete, ts.URL+"/api/aerun/admin/backups/"+name, ``, tokens["root"], "idem-backup-del-1")
	if status != http.StatusOK {
		t.Fatalf("root delete: want 200, got %d (%s)", status, body)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("deleted file must be gone, stat err=%v", err)
	}
	status, _, _ = categoryCall(t, http.MethodDelete, ts.URL+"/api/aerun/admin/backups/"+name, ``, tokens["root"], "idem-backup-del-2")
	if status != http.StatusNotFound {
		t.Fatalf("re-delete: want 404, got %d", status)
	}
	status, _ = getAerunAuthed(t, ts.URL+"/api/aerun/admin/backups/%2E%2E%2Fetc%2Fpasswd/download", tokens["root"])
	if status != http.StatusBadRequest && status != http.StatusNotFound {
		t.Fatalf("traversal download must be refused, got %d", status)
	}
}

// buildTestBackupArchive builds a small valid backup archive (pb_data
// tree + manifest) for upload tests.
func buildTestBackupArchive(t *testing.T) []byte {
	t.Helper()
	dir := t.TempDir()
	pb := filepath.Join(dir, "pb_data")
	if err := os.MkdirAll(filepath.Join(pb, "storage"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(pb, "data.db"), []byte("fake-sqlite-bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(pb, "storage", "note.txt"), []byte("hello"), 0o644); err != nil {
		t.Fatal(err)
	}
	hash, _, err := contentHashDir(pb)
	if err != nil {
		t.Fatal(err)
	}
	man := &backupManifest{
		ForumID:       "inst-test",
		CreatedAt:     "2026-12-12T03:00:00Z",
		CreatedBy:     backupSourceManual,
		SHA256:        hash,
		MigrationHead: currentMigrationHead(),
	}
	outPath := filepath.Join(dir, "out.tgz")
	for pass := 0; pass < 4; pass++ {
		if err := writeBackupArchive(dir, man, outPath); err != nil {
			t.Fatal(err)
		}
		info, err := os.Stat(outPath)
		if err != nil {
			t.Fatal(err)
		}
		if man.SizeBytes == info.Size() {
			break
		}
		man.SizeBytes = info.Size()
	}
	raw, err := os.ReadFile(outPath)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

// uploadBackupCall posts one multipart upload and returns the status.
func uploadBackupCall(t *testing.T, url, token, filename string, data []byte, overwrite bool) (int, []byte) {
	t.Helper()
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	fw, err := w.CreateFormFile("file", filename)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fw.Write(data); err != nil {
		t.Fatal(err)
	}
	if overwrite {
		if err := w.WriteField("overwrite", "true"); err != nil {
			t.Fatal(err)
		}
	}
	w.Close()
	req, _ := http.NewRequest(http.MethodPost, url, &buf)
	req.Header.Set("Content-Type", w.FormDataContentType())
	if token != "" {
		req.Header.Set("Authorization", token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, body
}

// TestBackupUploadRetentionAndWriteLock covers: upload (good/bad/
// collision/overwrite), retention pruning after create, and the
// write-lock refusal shape.
func TestBackupUploadRetentionAndWriteLock(t *testing.T) {
	catalog := withBackupCatalog(t)
	app := newAerunTestApp(t)
	defer app.Cleanup()
	ts := newTestServer(t, app)
	defer ts.Close()
	tokens := seedIdentityFixtures(t, app)

	// Retention: seed 3 old files, set retention=2, create a 4th --
	// the two oldest must be gone, exactly 2 remain.
	stamps := []string{"20261201-030000", "20261202-030000", "20261203-030000"}
	for _, s := range stamps {
		p := filepath.Join(catalog, "pb_data-backup-"+s+".tgz")
		if err := os.WriteFile(p, []byte("old"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	status, body, _ := categoryCall(t, http.MethodPatch, ts.URL+"/api/aerun/admin/backups/settings",
		`{"retention_count":2}`, tokens["root"], "idem-backup-settings-1")
	if status != http.StatusOK {
		t.Fatalf("settings patch: want 200, got %d (%s)", status, body)
	}
	status, _, _ = categoryCall(t, http.MethodPatch, ts.URL+"/api/aerun/admin/backups/settings",
		`{"retention_count":5}`, tokens["player"], "idem-backup-settings-player")
	if status != http.StatusForbidden {
		t.Fatalf("player settings: want 403, got %d", status)
	}
	status, _, _ = categoryCall(t, http.MethodPatch, ts.URL+"/api/aerun/admin/backups/settings",
		`{"retention_count":0}`, tokens["root"], "idem-backup-settings-0")
	if status != http.StatusBadRequest {
		t.Fatalf("retention 0: want 400, got %d", status)
	}
	status, _, _ = categoryCall(t, http.MethodPatch, ts.URL+"/api/aerun/admin/backups/settings",
		`{"auto_frequency":"hourly"}`, tokens["root"], "idem-backup-settings-freq")
	if status != http.StatusBadRequest {
		t.Fatalf("bad frequency: want 400, got %d", status)
	}

	status, body, _ = categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups", `{}`, tokens["root"], "idem-backup-create-retention")
	if status != http.StatusOK {
		t.Fatalf("create for retention: want 200, got %d (%s)", status, body)
	}
	entries, err := listBackupEntries(app)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 2 {
		names := []string{}
		for _, e := range entries {
			names = append(names, e.Name)
		}
		t.Fatalf("retention 2 must keep exactly 2, got %d: %v", len(entries), names)
	}
	if entries[0].Name < entries[1].Name {
		t.Fatalf("entries must be newest-first: %v", entries)
	}

	// Upload a valid archive under a fresh canonical name.
	uploadName := "pb_data-backup-20261210-030000.tgz"
	data := buildTestBackupArchive(t)
	status, body = uploadBackupCall(t, ts.URL+"/api/aerun/admin/backups/upload", tokens["root"], uploadName, data, false)
	if status != http.StatusOK {
		t.Fatalf("upload: want 200, got %d (%s)", status, body)
	}
	man, mstatus := readBackupManifest(filepath.Join(catalog, uploadName))
	if mstatus != "ok" || man == nil || man.CreatedBy != backupSourceUploaded {
		t.Fatalf("uploaded row must carry created_by=uploaded, got %+v status %q", man, mstatus)
	}
	entries, _ = listBackupEntries(app)
	if len(entries) != 2 {
		t.Fatalf("post-upload retention must keep 2, got %d", len(entries))
	}

	// Collision without overwrite -> 409 backup_exists.
	status, _ = uploadBackupCall(t, ts.URL+"/api/aerun/admin/backups/upload", tokens["root"], uploadName, data, false)
	if status != http.StatusConflict {
		t.Fatalf("collision upload: want 409, got %d", status)
	}
	// With overwrite consent -> 200.
	status, _ = uploadBackupCall(t, ts.URL+"/api/aerun/admin/backups/upload", tokens["root"], uploadName, data, true)
	if status != http.StatusOK {
		t.Fatalf("overwrite upload: want 200, got %d", status)
	}
	// Player upload refused by requireRoot.
	status, _ = uploadBackupCall(t, ts.URL+"/api/aerun/admin/backups/upload", tokens["player"], "pb_data-backup-20261211-030000.tgz", data, false)
	if status != http.StatusForbidden {
		t.Fatalf("player upload: want 403, got %d", status)
	}
	// Garbage upload rejected; catalog unchanged.
	before, _ := listBackupEntries(app)
	status, body = uploadBackupCall(t, ts.URL+"/api/aerun/admin/backups/upload", tokens["root"], "pb_data-backup-20261212-030000.tgz", []byte("not a gzip at all"), false)
	if status != http.StatusBadRequest {
		t.Fatalf("garbage upload: want 400, got %d (%s)", status, body)
	}
	after, _ := listBackupEntries(app)
	if len(after) != len(before) {
		t.Fatalf("rejected upload must not change the catalog: %d -> %d", len(before), len(after))
	}
}

// TestBackupWriteLockShape verifies the phase-2 guard over HTTP:
// while the lock is held, mutations outside the backup routes get
// 503 + backup_in_progress, reads keep working, presence leave
// stays available, and releasing the lock restores writes.
func TestBackupWriteLockShape(t *testing.T) {
	_ = withBackupCatalog(t)
	app := newAerunTestApp(t)
	defer app.Cleanup()
	ts := newTestServer(t, app)
	defer ts.Close()
	tokens := seedIdentityFixtures(t, app)

	if !backupWriteLock.TryAcquire() {
		t.Fatal("could not acquire the test lock")
	}
	status, body, _ := categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/topics",
		`{"title":"x"}`, tokens["player"], "idem-lock-topic")
	if status != http.StatusServiceUnavailable {
		t.Fatalf("mutation during backup: want 503, got %d (%s)", status, body)
	}
	if !strings.Contains(string(body), `"backup_in_progress":true`) {
		t.Fatalf("503 body must carry backup_in_progress, got %s", body)
	}
	status, _ = getAerunAuthed(t, ts.URL+"/api/aerun/settings", tokens["player"])
	if status == http.StatusServiceUnavailable {
		t.Fatal("reads must keep working during a backup")
	}
	status, _, _ = categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/presence/leave", `{}`, tokens["player"], "idem-lock-leave")
	if status == http.StatusServiceUnavailable {
		t.Fatal("presence leave must stay available during a backup")
	}
	backupWriteLock.Release()
	status, _, _ = categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/topics",
		`{"title":"x"}`, tokens["player"], "idem-lock-topic-2")
	if status == http.StatusServiceUnavailable {
		t.Fatal("lock release must restore writes")
	}
}

// TestAutoBackupFailureBackoff covers the §2.5 failure episode: first
// failure notifies, retries back off (15m/30m/1h...), no re-notify
// inside one episode, a new scheduled moment re-arms everything.
func TestAutoBackupFailureBackoff(t *testing.T) {
	moment := time.Date(2026, 12, 12, 3, 0, 0, 0, time.UTC)
	now := moment.Add(5 * time.Minute)

	var state autoBackupFailureState
	attempt, newEpisode := autoBackupRetryDecision(state, moment, now)
	if !attempt || !newEpisode {
		t.Fatalf("fresh episode must attempt, got attempt=%v new=%v", attempt, newEpisode)
	}
	state, notify := recordAutoBackupFailure(state, moment, now, errBackupInProgress)
	if !notify {
		t.Fatal("first failure of an episode must notify")
	}
	if state.Failures != 1 {
		t.Fatalf("failures = %d, want 1", state.Failures)
	}
	// Five minutes later (next tick): backoff holds, no attempt.
	attempt, _ = autoBackupRetryDecision(state, moment, now.Add(5*time.Minute))
	if attempt {
		t.Fatal("tick inside backoff must not attempt")
	}
	// After 15 minutes the retry may run; its failure does not re-notify.
	retryAt := now.Add(15 * time.Minute)
	attempt, _ = autoBackupRetryDecision(state, moment, retryAt)
	if !attempt {
		t.Fatal("retry after backoff must attempt")
	}
	state, notify = recordAutoBackupFailure(state, moment, retryAt, errBackupInProgress)
	if notify {
		t.Fatal("second failure of the same episode must not re-notify")
	}
	if got := autoBackupBackoff(2); got != 30*time.Minute {
		t.Fatalf("backoff(2) = %v, want 30m", got)
	}
	if got := autoBackupBackoff(99); got != 6*time.Hour {
		t.Fatalf("backoff cap = %v, want 6h", got)
	}
	// Next day's moment is a new episode: attempt + notify re-armed
	// even though the old backoff has not expired.
	nextMoment := moment.Add(24 * time.Hour)
	attempt, newEpisode = autoBackupRetryDecision(state, nextMoment, retryAt.Add(time.Minute))
	if !attempt || !newEpisode {
		t.Fatal("new scheduled moment must start a new episode")
	}
	_, notify = recordAutoBackupFailure(state, nextMoment, retryAt, errBackupInProgress)
	if !notify {
		t.Fatal("first failure of the new episode must notify again")
	}
}

// rawBackupArchive builds a .tgz from explicit entries for gate tests.
// A nil data with linkname set writes a symlink entry.
func rawBackupArchive(t *testing.T, entries map[string][]byte, linkName, linkTarget string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "raw.tgz")
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	gz := gzip.NewWriter(f)
	tw := tar.NewWriter(gz)
	for name, data := range entries {
		hdr := &tar.Header{Name: name, Mode: 0o600, Size: int64(len(data))}
		if err := tw.WriteHeader(hdr); err != nil {
			t.Fatal(err)
		}
		if _, err := tw.Write(data); err != nil {
			t.Fatal(err)
		}
	}
	if linkName != "" {
		hdr := &tar.Header{Name: linkName, Typeflag: tar.TypeSymlink, Linkname: linkTarget}
		if err := tw.WriteHeader(hdr); err != nil {
			t.Fatal(err)
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	return path
}

// TestBackupUploadEntryGateAndCap covers the unpacked-size cap and the
// entry gate: outside-root entries, symlinks and traversal are refused
// before anything is extracted or repacked.
func TestBackupUploadEntryGateAndCap(t *testing.T) {
	man := []byte(`{"forum_id":"x","sha256":"abc"}`)
	good := map[string][]byte{
		"manifest.json":   man,
		"pb_data/data.db": []byte("db"),
		"pb_data/big.bin": bytes.Repeat([]byte("a"), 4096),
	}
	// Cap below the cumulative unpacked size -> refused.
	oldCap := backupUploadMaxUnpackedBytes
	backupUploadMaxUnpackedBytes = 1024
	defer func() { backupUploadMaxUnpackedBytes = oldCap }()
	if err := verifyUploadedArchive(rawBackupArchive(t, good, "", "")); err == nil ||
		!strings.Contains(err.Error(), "unpacks to more") {
		t.Fatalf("oversized unpack must be refused, got %v", err)
	}
	backupUploadMaxUnpackedBytes = oldCap

	outside := map[string][]byte{
		"manifest.json":   man,
		"pb_data/data.db": []byte("db"),
		"etc/cron.d/evil": []byte("pwned"),
	}
	if err := verifyUploadedArchive(rawBackupArchive(t, outside, "", "")); err == nil ||
		!strings.Contains(err.Error(), "outside pb_data/") {
		t.Fatalf("outside-root entry must be refused, got %v", err)
	}
	traversal := map[string][]byte{
		"manifest.json":   man,
		"pb_data/data.db": []byte("db"),
		"../evil.txt":     []byte("pwned"),
	}
	if err := verifyUploadedArchive(rawBackupArchive(t, traversal, "", "")); err == nil {
		t.Fatal("traversal entry must be refused")
	}
	symlink := map[string][]byte{
		"manifest.json":   man,
		"pb_data/data.db": []byte("db"),
	}
	if err := verifyUploadedArchive(rawBackupArchive(t, symlink, "pb_data/evil", "/etc/passwd")); err == nil ||
		!strings.Contains(err.Error(), "link or special") {
		t.Fatalf("symlink entry must be refused, got %v", err)
	}
	// Repack applies the same gate (defense in depth).
	if _, err := repackUploadedArchive(rawBackupArchive(t, outside, "", ""), t.TempDir()); err == nil {
		t.Fatal("repack must refuse outside-root entries")
	}
}

// TestBackupSpaceNeedAndFreeName pins the free-space estimate (staging
// + full archive, not staged/2) and same-second name advancement.
func TestBackupSpaceNeedAndFreeName(t *testing.T) {
	if got := backupSpaceNeed(0); got != 0 {
		t.Fatalf("space need for empty = %d, want 0", got)
	}
	staged := int64(100 << 20)
	if got := backupSpaceNeed(staged); got < 2*staged {
		t.Fatalf("space need %d must cover staging + archive (>= %d)", got, 2*staged)
	}
	dir := t.TempDir()
	now := time.Date(2026, 12, 12, 3, 0, 0, 0, time.UTC)
	if err := os.WriteFile(filepath.Join(dir, backupFileName(now)), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	name, _, used, err := freeBackupName(dir, now)
	if err != nil {
		t.Fatal(err)
	}
	if name != backupFileName(now.Add(time.Second)) || !used.Equal(now.Add(time.Second)) {
		t.Fatalf("collision must advance one second, got %s (%v)", name, used)
	}
}

// TestBackupCatalogPermissionsHardened: pre-existing world-readable
// catalog files are tightened on list; the directory goes 0700.
func TestBackupCatalogPermissionsHardened(t *testing.T) {
	catalog := withBackupCatalog(t)
	app := newAerunTestApp(t)
	defer app.Cleanup()
	if err := os.Chmod(catalog, 0o755); err != nil {
		t.Fatal(err)
	}
	archive := filepath.Join(catalog, "pb_data-backup-20261201-030000.tgz")
	if err := os.WriteFile(archive, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	// Windows exposes only the read-only attribute through os.Chmod.
	// Start read-only there so omitting either chmod is still observable.
	dirMode, fileMode := os.FileMode(0o700), os.FileMode(0o600)
	if runtime.GOOS == "windows" {
		for _, path := range []string{archive, catalog} {
			if err := os.Chmod(path, 0o400); err != nil {
				t.Fatal(err)
			}
			info, err := os.Stat(path)
			if err != nil || info.Mode().Perm()&0o200 != 0 {
				t.Fatalf("could not make %s read-only: %v", path, err)
			}
		}
		dirMode, fileMode = 0o777, 0o666
	}
	if _, err := listBackupEntries(app); err != nil {
		t.Fatal(err)
	}
	for path, want := range map[string]os.FileMode{catalog: dirMode, archive: fileMode} {
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		if got := info.Mode().Perm(); got != want {
			t.Fatalf("%s mode = %#o, want %#o", path, got, want)
		}
	}
}

// TestBackupUploadLockAndNativeGuard: upload serializes on the write
// lock (409 while held), and PocketBase native collection mutations
// are refused during a backup, not just /api/aerun routes.
func TestBackupUploadLockAndNativeGuard(t *testing.T) {
	_ = withBackupCatalog(t)
	app := newAerunTestApp(t)
	defer app.Cleanup()
	ts := newTestServer(t, app)
	defer ts.Close()
	tokens := seedIdentityFixtures(t, app)
	data := buildTestBackupArchive(t)

	if !backupWriteLock.TryAcquire() {
		t.Fatal("could not acquire the test lock")
	}
	status, body := uploadBackupCall(t, ts.URL+"/api/aerun/admin/backups/upload",
		tokens["root"], "pb_data-backup-20261210-030000.tgz", data, false)
	if status != http.StatusConflict || !strings.Contains(string(body), `"backup_in_progress":true`) {
		t.Fatalf("upload during backup: want 409 backup_in_progress, got %d (%s)", status, body)
	}
	status, body, _ = categoryCall(t, http.MethodPost,
		ts.URL+"/api/collections/users/records",
		`{"email":"x@example.com"}`, tokens["root"], "idem-lock-native")
	if status != http.StatusServiceUnavailable {
		t.Fatalf("native collection mutation during backup: want 503, got %d (%s)", status, body)
	}
	backupWriteLock.Release()

	status, body = uploadBackupCall(t, ts.URL+"/api/aerun/admin/backups/upload",
		tokens["root"], "pb_data-backup-20261210-030000.tgz", data, false)
	if status != http.StatusOK {
		t.Fatalf("upload after lock release: want 200, got %d (%s)", status, body)
	}
}

// TestLastAutoBackupAnchorIgnoresManual: the scheduler anchor is the
// newest AUTO archive; a newer manual backup must not shift it.
func TestLastAutoBackupAnchorIgnoresManual(t *testing.T) {
	catalog := withBackupCatalog(t)
	app := newAerunTestApp(t)
	defer app.Cleanup()
	write := func(name, source string) {
		dir := t.TempDir()
		pb := filepath.Join(dir, "pb_data")
		if err := os.MkdirAll(pb, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(pb, "data.db"), []byte("db"), 0o600); err != nil {
			t.Fatal(err)
		}
		hash, _, err := contentHashDir(pb)
		if err != nil {
			t.Fatal(err)
		}
		man := &backupManifest{CreatedBy: source, SHA256: hash, MigrationHead: currentMigrationHead()}
		out := filepath.Join(catalog, name)
		for pass := 0; pass < 4; pass++ {
			if err := writeBackupArchive(dir, man, out); err != nil {
				t.Fatal(err)
			}
			info, err := os.Stat(out)
			if err != nil {
				t.Fatal(err)
			}
			if man.SizeBytes == info.Size() {
				break
			}
			man.SizeBytes = info.Size()
		}
	}
	write("pb_data-backup-20261205-030000.tgz", backupSourceAuto)
	write("pb_data-backup-20261212-030000.tgz", backupSourceManual)
	if got := lastAutoBackupSuccessAt(app); got != "2026-12-05T03:00:00Z" {
		t.Fatalf("auto anchor = %q, want the auto archive stamp", got)
	}
}

// TestWriteBackupArchiveConvergedNeverFails is the regression for
// "backup size did not converge": across many varying contents the
// converged writer must always succeed, verify, and leave a
// size_bytes claim within tolerance of the real file size.
func TestWriteBackupArchiveConvergedNeverFails(t *testing.T) {
	for i := 0; i < 30; i++ {
		dir := t.TempDir()
		pb := filepath.Join(dir, "pb_data")
		if err := os.MkdirAll(filepath.Join(pb, "storage"), 0o700); err != nil {
			t.Fatal(err)
		}
		// Vary size and compressibility deterministically (LCG bytes
		// are near-incompressible; the repeated block compresses), so
		// archive sizes sweep across digit boundaries.
		size := 997 + i*613
		data := make([]byte, size)
		seed := uint32(12345 + i*999)
		for j := range data {
			seed = seed*1664525 + 1013904223
			data[j] = byte(seed >> 24)
		}
		if i%3 == 0 {
			for j := range data {
				data[j] = byte('a' + j%7)
			}
		}
		if err := os.WriteFile(filepath.Join(pb, "data.db"), data, 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(pb, "storage", "note.txt"), []byte(strings.Repeat("x", i*37)), 0o600); err != nil {
			t.Fatal(err)
		}
		hash, _, err := contentHashDir(pb)
		if err != nil {
			t.Fatal(err)
		}
		man := &backupManifest{
			ForumID:       "inst-test",
			CreatedAt:     "2026-12-13T03:00:00Z",
			CreatedBy:     backupSourceManual,
			SHA256:        hash,
			MigrationHead: currentMigrationHead(),
		}
		out := filepath.Join(dir, "out.tgz")
		if err := writeBackupArchiveConverged(dir, man, out); err != nil {
			t.Fatalf("iteration %d: converged write failed: %v", i, err)
		}
		info, err := os.Stat(out)
		if err != nil {
			t.Fatal(err)
		}
		if delta := man.SizeBytes - info.Size(); delta > backupManifestSizeTolerance || delta < -backupManifestSizeTolerance {
			t.Fatalf("iteration %d: size_bytes claim %d vs actual %d outside tolerance", i, man.SizeBytes, info.Size())
		}
		if err := verifyBackupArchive(out); err != nil {
			t.Fatalf("iteration %d: verify failed: %v", i, err)
		}
		// The manifest inside the archive must carry the same claim.
		got, status := readBackupManifest(out)
		if status != "ok" || got == nil || got.SizeBytes != man.SizeBytes {
			t.Fatalf("iteration %d: in-archive manifest claim mismatch (status %q)", i, status)
		}
	}
}

func TestBackupUploadRestoreSQLite(t *testing.T) {
	catalog := withBackupCatalog(t)
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	stage := t.TempDir()
	data := filepath.Join(stage, "pb_data")
	if err := os.MkdirAll(data, 0700); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", filepath.Join(data, "data.db"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("CREATE TABLE probe(value TEXT); INSERT INTO probe VALUES ('restored')"); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	// Keep a fixed historical migration head. A newer binary must not
	// accidentally make the gzip oscillation fixture disappear.
	const name = "pb_data-backup-20261210-031200.tgz"
	for i := 0; i < 16; i++ {
		if err := os.WriteFile(filepath.Join(data, "note.txt"), []byte(strings.Repeat("x", i*137)), 0600); err != nil {
			t.Fatal(err)
		}
		hash, size, err := contentHashDir(data)
		if err != nil {
			t.Fatal(err)
		}
		man := &backupManifest{ForumID: "upload-probe", CreatedAt: fmt.Sprintf("2026-12-10T03:12:%02dZ", i), CreatedBy: backupSourceManual, SHA256: hash, PBDataSizeBytes: size, MigrationHead: 1800900000}
		source := filepath.Join(stage, "source.tgz")
		if err := writeBackupArchiveConverged(stage, man, source); err != nil {
			t.Fatal(err)
		}
		raw, err := os.ReadFile(source)
		if err != nil {
			t.Fatal(err)
		}
		st, body := uploadBackupCall(t, server.URL+"/api/aerun/admin/backups/upload", tokens["root"], name, raw, i > 0)
		if st != 200 {
			t.Fatalf("upload %d: %d %s", i, st, body)
		}
		if err := verifyBackupArchive(filepath.Join(catalog, name)); err != nil {
			t.Fatal(err)
		}
	}
	st, body, _ := categoryCall(t, "POST", server.URL+"/api/aerun/admin/backups/"+name+"/restore", `{"confirm_foreign":true,"confirm_no_manifest":true}`, tokens["root"], "restore-upload")
	if st != 200 {
		t.Fatalf("restore %d %s", st, body)
	}
	taskRaw, err := os.ReadFile(restoreTaskPath(app))
	if err != nil {
		t.Fatal(err)
	}
	var task restoreTask
	if err := json.Unmarshal(taskRaw, &task); err != nil || task.Path != filepath.Join(catalog, name) {
		t.Fatalf("restore task: %v %v", task, err)
	}
	// Consume the queued file in isolation. Never swap the live database.
	file, err := os.Open(task.Path)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	gz, err := gzip.NewReader(file)
	if err != nil {
		t.Fatal(err)
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	target := filepath.Join(t.TempDir(), "data.db")
	for {
		h, err := tr.Next()
		if err != nil {
			t.Fatal(err)
		}
		if h.Name != "pb_data/data.db" {
			continue
		}
		raw, err := io.ReadAll(tr)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(target, raw, 0600); err != nil {
			t.Fatal(err)
		}
		break
	}
	restored, err := sql.Open("sqlite", target)
	if err != nil {
		t.Fatal(err)
	}
	defer restored.Close()
	var value string
	if err := restored.QueryRow("SELECT value FROM probe").Scan(&value); err != nil || value != "restored" {
		t.Fatalf("restored value %q %v", value, err)
	}
}
