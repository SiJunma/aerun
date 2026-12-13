package pocketbase

// Tests for the admin backups feature (PLAN_Admin_Backups.md phases
// 1-2): the catalog pipeline, retention, the root-only gate, upload
// verification and the write lock. HTTP cases drive a real test server
// on the standard harness (newAerunTestApp + seedIdentityFixtures);
// the pure helpers are unit-tested directly.

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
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
	// Restore verdicts.
	if backupRestoreAllowed(backupCompatNewer) || backupRestoreAllowed(backupCompatForeign) ||
		backupRestoreAllowed(backupCompatBroken) {
		t.Fatal("newer/foreign/broken must refuse restore")
	}
	if !backupRestoreAllowed(backupCompatOlder) || !backupRestoreAllowed(backupCompatOK) ||
		!backupRestoreAllowed(backupCompatNoManifest) {
		t.Fatal("older/ok/no-manifest must allow restore")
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
	if man.SizeBytes != info.Size() {
		t.Fatalf("manifest size_bytes %d != file size %d", man.SizeBytes, info.Size())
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
