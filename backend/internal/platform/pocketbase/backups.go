package pocketbase

// Admin backups (PLAN_Admin_Backups.md phases 1-2): the catalog, the
// manifest, manual creation, retention and the auto-backup schedule.
//
// The filesystem is the source of truth -- there is deliberately no
// backups table. A backup is a .tgz in the catalog directory holding
// pb_data/ plus a manifest.json at the archive root, so the list the
// panel renders is always exactly what is on disk, and a backup copied
// in by hand (or by deploy.py) appears without any registration step.
//
// The manifest contract is shared with deploy.py's phase-0 helper and
// pinned by tests on both sides:
//
//   - sha256 is the hash of the CONTENTS (every file under pb_data/,
//     relative-path sorted, hashed as <rel> NUL <bytes> NUL), never of
//     the .tgz itself -- an archive cannot carry its own hash. The .tgz
//     size is read from the filesystem, never trusted from the manifest.
//   - size_bytes is the writer's own measurement, fixed-pointed during
//     the build so it equals the finished archive; readers ignore it
//     for anything but display of the writer's claim.
//
// Access is chief-admin only: every route here is bound with
// requireRoot, which refuses non-root callers with 403 on the server.
// The frontend hides the section, but the hidden button is not the
// prohibition -- this middleware is.

import (
	"archive/tar"
	"compress/gzip"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/pocketbase/pocketbase/core"
	_ "modernc.org/sqlite"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// backupNamePattern is the canonical backup file name. The timestamp is
// the file's identity everywhere: list order, retention pruning and the
// upload collision rule all key off it.
var backupNamePattern = regexp.MustCompile(`^pb_data-backup-(\d{8})-(\d{6})\.tgz$`)

// backupStampLayout is the timestamp format inside the canonical name
// (UTC, so the name sorts like the moment it was taken).
const backupStampLayout = "20060102-150405"

// backupSource values recorded in the manifest.
const (
	backupSourceManual     = "manual"
	backupSourceAuto       = "auto"
	backupSourceUploaded   = "uploaded"
	backupSourceRestoreTmp = "restore_tmp"
)

// Compatibility verdicts for a backup against the running code
// (PLAN_Admin_Backups.md §1.6). Only "newer than the code" and
// "foreign/broken manifest" forbid a restore; an older backup is fine
// because PocketBase applies the missing migrations forward on start.
const (
	backupCompatOK           = "ok"
	backupCompatOlder        = "older"
	backupCompatNewer        = "newer"
	backupCompatForeign      = "foreign"
	backupCompatNoManifest   = "no_manifest"
	backupCompatBroken       = "broken"
	backupCompatUnverifiable = "unverifiable"
)

// backupManifest is the manifest.json at the archive root. Field names
// are the wire contract shared with deploy.py -- do not rename.
type backupManifest struct {
	ForumID           string `json:"forum_id"`
	ForumName         string `json:"forum_name"`
	Domain            string `json:"domain"`
	CreatedAt         string `json:"created_at"`
	CreatedBy         string `json:"created_by"`
	SizeBytes         int64  `json:"size_bytes"`
	SHA256            string `json:"sha256"`
	MigrationHead     int64  `json:"migration_head"`
	MigrationCount    int    `json:"migration_count"`
	AppCommit         string `json:"app_commit,omitempty"`
	PocketBaseVersion string `json:"pocketbase_version,omitempty"`
	PBDataSizeBytes   int64  `json:"pb_data_size_bytes"`
}

// backupEntry is one catalog row as the API serves it.
type backupEntry struct {
	Name           string `json:"name"`
	CreatedAt      string `json:"created_at"`
	SizeBytes      int64  `json:"size_bytes"`
	Source         string `json:"source"`
	MigrationHead  int64  `json:"migration_head,omitempty"`
	Manifest       string `json:"manifest"` // ok | none | broken
	Foreign        bool   `json:"foreign"`
	Compatibility  string `json:"compatibility"`
	RestoreAllowed bool   `json:"restore_allowed"`
}

// backupCatalogDir resolves the catalog directory for an app: the
// AERUN_BACKUP_DIR environment override wins, otherwise
// <dataDir>/../backups -- on the VPS that is ~/project/backups next to
// backend/pb_data (phase 0), locally backend/backups. The directory is
// OUTSIDE pb_data on purpose: a backup that lives inside the data it
// backs up is one `rm -rf pb_data` away from not existing.
func backupCatalogDir(app core.App) string {
	if v := strings.TrimSpace(os.Getenv("AERUN_BACKUP_DIR")); v != "" {
		return v
	}
	return filepath.Join(filepath.Dir(app.DataDir()), "backups")
}

// parseBackupStamp extracts the UTC moment from a canonical backup name.
func parseBackupStamp(name string) (time.Time, bool) {
	m := backupNamePattern.FindStringSubmatch(name)
	if m == nil {
		return time.Time{}, false
	}
	t, err := time.Parse(backupStampLayout, m[1]+"-"+m[2])
	if err != nil {
		return time.Time{}, false
	}
	return t.UTC(), true
}

// backupFileName is the canonical archive name for a moment.
func backupFileName(t time.Time) string {
	return "pb_data-backup-" + t.UTC().Format(backupStampLayout) + ".tgz"
}

// listBackupEntries scans the catalog and returns entries newest first.
// A missing catalog reads as an empty list, never as an error: the
// section must render on a fresh install that has taken no backup yet.
func listBackupEntries(app core.App) ([]backupEntry, error) {
	dir := backupCatalogDir(app)
	des, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return []backupEntry{}, nil
		}
		return nil, err
	}
	nowHead := currentMigrationHead()
	instanceID := loadForumSettings(app).InstanceID
	entries := []backupEntry{}
	for _, de := range des {
		if de.IsDir() {
			continue
		}
		name := de.Name()
		stamp, ok := parseBackupStamp(name)
		if !ok {
			continue
		}
		info, err := de.Info()
		if err != nil {
			continue
		}
		entry := backupEntry{
			Name:          name,
			CreatedAt:     stamp.Format(time.RFC3339),
			SizeBytes:     info.Size(),
			Source:        backupSourceManual,
			Manifest:      "none",
			Compatibility: backupCompatNoManifest,
		}
		path := filepath.Join(dir, name)
		if man, status := readBackupManifest(path); status == "ok" && man != nil {
			entry.Manifest = "ok"
			entry.MigrationHead = man.MigrationHead
			entry.Source = normalizeBackupSource(man.CreatedBy)
			entry.Foreign = isForeignManifest(man, instanceID)
			entry.Compatibility = backupCompatibility(man, nowHead, instanceID)
		} else if status == "broken" {
			entry.Manifest = "broken"
			entry.Compatibility = backupCompatBroken
		}
		entry.RestoreAllowed = backupRestoreAllowed(entry.Compatibility)
		entries = append(entries, entry)
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name > entries[j].Name })
	return entries, nil
}

// normalizeBackupSource folds a manifest created_by onto the sources
// the panel distinguishes; anything unrecognised reads manual.
func normalizeBackupSource(v string) string {
	switch strings.TrimSpace(v) {
	case backupSourceAuto:
		return backupSourceAuto
	case backupSourceUploaded:
		return backupSourceUploaded
	case backupSourceRestoreTmp:
		return backupSourceRestoreTmp
	default:
		return backupSourceManual
	}
}

// isForeignManifest reports whether a manifest belongs to another
// install. An empty instance id on either side is UNVERIFIABLE, not
// foreign: pre-phase-1 backups carry no forum_id at all, and treating
// them as foreign would strand exactly the backups an operator reaches
// for in a disaster.
func isForeignManifest(man *backupManifest, instanceID string) bool {
	if man == nil || strings.TrimSpace(man.ForumID) == "" || strings.TrimSpace(instanceID) == "" {
		return false
	}
	return man.ForumID != instanceID
}

// backupCompatibility applies the §1.6 rule to one manifest.
func backupCompatibility(man *backupManifest, codeHead int64, instanceID string) string {
	if man == nil {
		return backupCompatNoManifest
	}
	if isForeignManifest(man, instanceID) {
		return backupCompatForeign
	}
	if man.MigrationHead == 0 {
		// A manifest without a migration head cannot be compared; the
		// backup is not trusted automatically (phase 4 asks for a
		// separate confirmation, the no-manifest shape).
		return backupCompatUnverifiable
	}
	switch {
	case man.MigrationHead == codeHead:
		return backupCompatOK
	case man.MigrationHead < codeHead:
		return backupCompatOlder
	default:
		return backupCompatNewer
	}
}

// backupRestoreAllowed is the §1.6 verdict: everything but "newer",
// "foreign" and "broken" may be restored (older applies its migrations
// forward on start; no-manifest asks for a separate confirmation).
func backupRestoreAllowed(compat string) bool {
	switch compat {
	case backupCompatNewer, backupCompatForeign, backupCompatBroken:
		return false
	default:
		return true
	}
}

// currentMigrationHead is the timestamp of the newest registered
// migration -- what _migrations will hold once this binary has booted.
// Parsed from the migration file names ("<unix>_<name>.go").
func currentMigrationHead() int64 {
	var head int64
	for _, item := range core.AppMigrations.Items() {
		if item == nil || item.File == "" {
			continue
		}
		base := filepath.Base(item.File)
		idx := strings.IndexByte(base, '_')
		if idx <= 0 {
			continue
		}
		n, err := strconv.ParseInt(base[:idx], 10, 64)
		if err == nil && n > head {
			head = n
		}
	}
	return head
}

// currentMigrationCount is how many migrations the binary registers.
func currentMigrationCount() int {
	return len(core.AppMigrations.Items())
}

// readBackupManifest reads manifest.json from an archive without
// extracting pb_data. Status is "ok", "none" (no entry) or "broken"
// (unreadable tar, invalid JSON, or a manifest that is not an object).
func readBackupManifest(path string) (*backupManifest, string) {
	f, err := os.Open(path)
	if err != nil {
		return nil, "none"
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return nil, "broken"
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			return nil, "none"
		}
		if err != nil {
			return nil, "broken"
		}
		name := strings.TrimPrefix(filepath.ToSlash(hdr.Name), "./")
		if name != "manifest.json" {
			continue
		}
		if hdr.Size <= 0 || hdr.Size > 1<<20 {
			return nil, "broken"
		}
		raw, err := io.ReadAll(io.LimitReader(tr, 1<<20))
		if err != nil {
			return nil, "broken"
		}
		var man backupManifest
		if err := json.Unmarshal(raw, &man); err != nil {
			return nil, "broken"
		}
		return &man, "ok"
	}
}

// contentHashDir hashes a directory's contents with the exact
// construction deploy.py uses: relative-path sorted, each file hashed
// as <rel> NUL <bytes> NUL. The manifest's sha256 is this value.
func contentHashDir(base string) (string, int64, error) {
	h := sha256.New()
	var total int64
	var files []string
	err := filepath.WalkDir(base, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		rel, err := filepath.Rel(base, path)
		if err != nil {
			return err
		}
		files = append(files, filepath.ToSlash(rel))
		return nil
	})
	if err != nil {
		return "", 0, err
	}
	sort.Strings(files)
	for _, rel := range files {
		full := filepath.Join(base, filepath.FromSlash(rel))
		info, err := os.Stat(full)
		if err != nil {
			return "", 0, err
		}
		total += info.Size()
		h.Write([]byte(rel))
		h.Write([]byte{0})
		f, err := os.Open(full)
		if err != nil {
			return "", 0, err
		}
		if _, err := io.Copy(h, f); err != nil {
			f.Close()
			return "", 0, err
		}
		f.Close()
		h.Write([]byte{0})
	}
	return hex.EncodeToString(h.Sum(nil)), total, nil
}

// snapshotDataDB writes a consistent copy of data.db to dest. WAL mode
// makes a plain file copy unsafe: committed pages may still live only
// in data.db-wal. VACUUM INTO produces a compacted, self-contained
// database through the same machinery the backup API uses -- and,
// unlike the online backup API, it needs no checkpoint coordination
// with the running process. The destination must not exist yet.
func snapshotDataDB(app core.App, dest string) error {
	srcPath := filepath.Join(app.DataDir(), "data.db")
	db, err := sql.Open("sqlite", "file:"+srcPath+"?mode=ro")
	if err != nil {
		return err
	}
	defer db.Close()
	_, err = db.Exec("VACUUM INTO '" + strings.ReplaceAll(dest, "'", "''") + "'")
	return err
}

// stagePBData builds the staging tree for one backup: a copy of
// pb_data with data.db replaced by the consistent snapshot. Everything
// else (storage/, geoip/, auxiliary) copies as plain files; the
// snapshot runs while the write lock is held, so no writer is active
// and the file copy cannot tear either -- but the snapshot is still
// taken last so it is the newest thing in the tree.
func stagePBData(app core.App, stageDir string) (string, error) {
	dataDir := app.DataDir()
	info, err := os.Stat(filepath.Join(dataDir, "data.db"))
	if err != nil || info.Size() == 0 {
		return "", fmt.Errorf("data.db is missing or empty -- refusing to back up nothing")
	}
	staged := filepath.Join(stageDir, "pb_data")
	if err := os.MkdirAll(staged, 0o755); err != nil {
		return "", err
	}
	err = filepath.WalkDir(dataDir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(dataDir, path)
		if err != nil {
			return err
		}
		if rel == "." {
			return nil
		}
		// data.db and its WAL/SHM are replaced by the snapshot below;
		// copying them too would either duplicate or, worse, shadow
		// the snapshot with torn files.
		if rel == "data.db" || rel == "data.db-wal" || rel == "data.db-shm" {
			return nil
		}
		target := filepath.Join(staged, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		return copyFileBytes(path, target)
	})
	if err != nil {
		return "", err
	}
	if err := snapshotDataDB(app, filepath.Join(staged, "data.db")); err != nil {
		return "", fmt.Errorf("snapshot data.db: %w", err)
	}
	return staged, nil
}

// copyFileBytes copies one file (no metadata theatrics: the archive
// normalizes mtimes anyway, and mode bits ride along from the source).
func copyFileBytes(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	info, err := in.Stat()
	if err != nil {
		return err
	}
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, info.Mode().Perm())
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

// writeBackupArchive writes the .tgz for a staged tree with the given
// manifest, archive-root manifest.json included. Mtimes are normalized
// to zero and entries are path-sorted, which is what makes the
// size_bytes fixed point reachable (see buildBackupArchive).
func writeBackupArchive(stageDir string, man *backupManifest, destPath string) error {
	raw, err := json.MarshalIndent(man, "", "  ")
	if err != nil {
		return err
	}
	raw = append(raw, '\n')
	if err := os.WriteFile(filepath.Join(stageDir, "manifest.json"), raw, 0o644); err != nil {
		return err
	}
	out, err := os.Create(destPath)
	if err != nil {
		return err
	}
	gz, err := gzip.NewWriterLevel(out, gzip.BestSpeed)
	if err != nil {
		out.Close()
		return err
	}
	tw := tar.NewWriter(gz)
	var files []string
	err = filepath.WalkDir(stageDir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		rel, err := filepath.Rel(stageDir, path)
		if err != nil {
			return err
		}
		files = append(files, filepath.ToSlash(rel))
		return nil
	})
	if err != nil {
		tw.Close()
		gz.Close()
		out.Close()
		return err
	}
	sort.Strings(files)
	finish := func(err error) error {
		if cerr := tw.Close(); err == nil {
			err = cerr
		}
		if cerr := gz.Close(); err == nil {
			err = cerr
		}
		if cerr := out.Close(); err == nil {
			err = cerr
		}
		return err
	}
	for _, rel := range files {
		full := filepath.Join(stageDir, filepath.FromSlash(rel))
		info, err := os.Stat(full)
		if err != nil {
			return finish(err)
		}
		hdr := &tar.Header{
			Name:    rel,
			Mode:    int64(info.Mode().Perm()),
			Size:    info.Size(),
			ModTime: time.Time{},
		}
		if err := tw.WriteHeader(hdr); err != nil {
			return finish(err)
		}
		f, err := os.Open(full)
		if err != nil {
			return finish(err)
		}
		_, copyErr := io.Copy(tw, f)
		f.Close()
		if copyErr != nil {
			return finish(copyErr)
		}
	}
	return finish(nil)
}

// verifyBackupArchive re-reads a finished archive: tar must parse,
// manifest.json must be present and carry a content hash, and
// pb_data/data.db must be non-empty. This is the gate that turns
// "archive written" into "backup created" (plan §1.3): retention
// pruning runs only after it passes.
func verifyBackupArchive(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	var man *backupManifest
	var dbSize int64
	sawManifest := false
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return fmt.Errorf("archive unreadable: %w", err)
		}
		name := strings.TrimPrefix(filepath.ToSlash(hdr.Name), "./")
		switch name {
		case "manifest.json":
			if hdr.Size <= 0 || hdr.Size > 1<<20 {
				return fmt.Errorf("manifest.json has an impossible size")
			}
			raw, err := io.ReadAll(io.LimitReader(tr, 1<<20))
			if err != nil {
				return err
			}
			var m backupManifest
			if err := json.Unmarshal(raw, &m); err != nil {
				return fmt.Errorf("manifest.json is not valid JSON: %w", err)
			}
			man = &m
			sawManifest = true
		case "pb_data/data.db":
			dbSize = hdr.Size
		}
	}
	if !sawManifest || man == nil {
		return fmt.Errorf("manifest.json is missing from the archive")
	}
	if dbSize <= 0 {
		return fmt.Errorf("pb_data/data.db is missing or empty")
	}
	if strings.TrimSpace(man.SHA256) == "" {
		return fmt.Errorf("manifest.json carries no content hash")
	}
	return nil
}

// buildBackupArchive runs the full creation pipeline for one backup:
// stage -> hash -> manifest -> archive (size fixed-point) -> verify ->
// atomic rename into the catalog. Caller holds the write lock.
func buildBackupArchive(app core.App, source string, now time.Time) (string, error) {
	catalog := backupCatalogDir(app)
	if err := os.MkdirAll(catalog, 0o755); err != nil {
		return "", err
	}
	// Free-space precheck: staging roughly duplicates pb_data, the
	// archive adds a compressed copy -- require headroom before start
	// so a full disk fails cheap instead of mid-archive.
	var stagedBytes int64
	_ = filepath.WalkDir(app.DataDir(), func(_ string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			if info, err2 := d.Info(); err2 == nil {
				stagedBytes += info.Size()
			}
		}
		return nil
	})
	if free, _, err := diskStats(catalog); err == nil && stagedBytes > 0 && int64(free) < stagedBytes/2 {
		return "", fmt.Errorf("not enough free space for a backup (free %d bytes)", free)
	}
	name := backupFileName(now)
	dest := filepath.Join(catalog, name)
	stageDir, err := os.MkdirTemp(catalog, ".staging-*")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(stageDir)
	staged, err := stagePBData(app, stageDir)
	if err != nil {
		return "", err
	}
	hash, pbSize, err := contentHashDir(staged)
	if err != nil {
		return "", err
	}
	settings := loadForumSettings(app)
	man := &backupManifest{
		ForumID:           settings.InstanceID,
		ForumName:         forumName(app, ""),
		Domain:            strings.TrimSpace(app.Settings().Meta.AppURL),
		CreatedAt:         now.UTC().Format(time.RFC3339),
		CreatedBy:         source,
		SHA256:            hash,
		MigrationHead:     currentMigrationHead(),
		MigrationCount:    currentMigrationCount(),
		AppCommit:         buildVersion,
		PocketBaseVersion: pocketBaseVersionString(),
		PBDataSizeBytes:   pbSize,
	}
	tmpDest := dest + ".tmp"
	// Fixed-point size_bytes: the manifest lives inside the archive, so
	// its size field changes the archive it describes. With normalized
	// mtimes and sorted entries the build is deterministic, and the
	// digit count of size_bytes stabilizes within a couple of passes.
	for pass := 0; pass < 4; pass++ {
		if err := writeBackupArchive(stageDir, man, tmpDest); err != nil {
			os.Remove(tmpDest)
			return "", err
		}
		info, err := os.Stat(tmpDest)
		if err != nil {
			os.Remove(tmpDest)
			return "", err
		}
		if man.SizeBytes == info.Size() {
			break
		}
		man.SizeBytes = info.Size()
		if pass == 3 {
			os.Remove(tmpDest)
			return "", fmt.Errorf("backup size did not converge")
		}
	}
	if err := verifyBackupArchive(tmpDest); err != nil {
		os.Remove(tmpDest)
		return "", fmt.Errorf("backup verification failed: %w", err)
	}
	if err := os.Rename(tmpDest, dest); err != nil {
		os.Remove(tmpDest)
		return "", err
	}
	return name, nil
}

// pocketBaseVersionString mirrors deploy.py's manifest field: the
// buildVersion injected at link time when present, empty for a plain
// `go build`. Informational only -- compatibility is decided by
// migration_head, never by this string.
func pocketBaseVersionString() string {
	if buildVersion != "" && buildVersion != "dev" {
		return buildVersion
	}
	return ""
}

// applyBackupRetention deletes the oldest backups beyond the retention
// count, newest kept. Called ONLY after a verified creation (§1.7):
// a failed backup must never cost an older good one. Returns the
// removed names for the audit trail.
func applyBackupRetention(app core.App, performerID string) ([]string, error) {
	settings := loadForumSettings(app)
	keep := clampBackupRetention(settings.BackupRetentionCount)
	entries, err := listBackupEntries(app)
	if err != nil {
		return nil, err
	}
	if len(entries) <= keep {
		return nil, nil
	}
	dir := backupCatalogDir(app)
	var removed []string
	for _, e := range entries[keep:] {
		if err := os.Remove(filepath.Join(dir, e.Name)); err != nil {
			return removed, err
		}
		removed = append(removed, e.Name)
		if performerID != "" {
			_ = recordAuditLog(app, "backup_retention_pruned", performerID, map[string]any{
				"name": e.Name,
			})
		}
	}
	return removed, nil
}

// clampBackupRetention enforces the plan bounds: minimum 1, and a
// sane ceiling so a corrupt setting cannot disable pruning forever.
func clampBackupRetention(n int) int {
	if n < 1 {
		return defaultBackupRetentionCount
	}
	if n > 365 {
		return 365
	}
	return n
}

// clampAutoBackupIntervalDays bounds the every-N-days interval.
func clampAutoBackupIntervalDays(n int) int {
	if n < 1 {
		return 7
	}
	if n > 365 {
		return 365
	}
	return n
}

const defaultBackupRetentionCount = 7

// backupUploadMaxBytes caps one upload at 2 GiB -- generous for any
// realistic pb_data archive while keeping a stray mega-upload from
// starving the staging disk. Bound per-route via apis.BodyLimit.
const backupUploadMaxBytes int64 = 2 << 30

// requireRoot is the backup gate: chief admin only, server-side.
// Non-root authenticated callers get 403 with the standard contract
// envelope; guests get 401 through RequirePermission upstream, and
// this middleware still refuses them here if bound alone.
func requireRoot(e *core.RequestEvent) error {
	acc := AccessFrom(e)
	if acc.Role != auth.RoleRoot {
		if acc.Role == auth.RoleGuest {
			return forbiddenError("backups are available to the chief administrator only")
		}
		return forbiddenError("backups are available to the chief administrator only")
	}
	return e.Next()
}

var _ = http.MethodGet
var _ = fmt.Sprintf
