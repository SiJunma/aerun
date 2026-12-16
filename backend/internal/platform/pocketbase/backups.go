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
//     the build so it equals (or, when the compressed size jitters by
//     a few bytes with the digit bytes themselves, nearly equals --
//     see backupManifestSizeTolerance) the finished archive; readers
//     ignore it for anything but display of the writer's claim and
//     take the real size from the filesystem.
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
// (PLAN_Admin_Backups.md §1.6). Only "newer than the code" and a
// broken manifest forbid a restore outright. A FOREIGN manifest (the
// archive carries another install's instance_id -- exactly the
// prod-backup-on-a-local-instance case) is restorable, but only
// behind an explicit second confirmation at the endpoint, the same
// shape no_manifest uses; an older backup is fine because
// PocketBase applies the missing migrations forward on start.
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
// AERUN_BACKUP_DIR environment override wins, otherwise the backups/
// folder at the project root -- on the VPS ~/project/backups, two
// levels up from backend/pb_data (phase 0; deploy.py, the restore
// watcher and the pre-feature archives all live there). A data dir
// that is not nested under backend/ keeps the catalog next to it.
// The directory is OUTSIDE pb_data on purpose: a backup that lives
// inside the data it backs up is one `rm -rf pb_data` away from not
// existing.
func backupCatalogDir(app core.App) string {
	if v := strings.TrimSpace(os.Getenv("AERUN_BACKUP_DIR")); v != "" {
		return v
	}
	return backupCatalogDirFor(app.DataDir())
}

func backupCatalogDirFor(dataDir string) string {
	// The configured data dir may be relative (./pb_data under the
	// service WorkingDirectory backend/); absolutize before the
	// backend/ test, or the catalog lands in backend/backups again.
	if abs, err := filepath.Abs(dataDir); err == nil {
		dataDir = abs
	}
	parent := filepath.Dir(filepath.Clean(dataDir))
	if filepath.Base(parent) == "backend" {
		return filepath.Join(filepath.Dir(parent), "backups")
	}
	return filepath.Join(parent, "backups")
}

// diskStatsExisting is diskStats for a path that may not exist yet
// (a fresh catalog): it walks up to the nearest existing ancestor,
// which sits on the same volume, so the summary can show real free
// space instead of 0 before the first backup creates the folder.
func diskStatsExisting(dir string) (uint64, uint64, error) {
	for {
		free, total, err := diskStats(dir)
		if err == nil {
			return free, total, nil
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return 0, 0, err
		}
		dir = parent
	}
}

// ensureBackupCatalogDir creates the catalog private (0700) and tightens
// an existing one: archives hold the whole database plus storage, so
// the catalog must never be world-readable. Best-effort on the chmod --
// a catalog owned by another user (restore helper ran as root) must not
// fail the operation that merely wanted to list it.
func ensureBackupCatalogDir(app core.App) (string, error) {
	dir := backupCatalogDir(app)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	_ = os.Chmod(dir, 0o700)
	return dir, nil
}

// hardenBackupCatalogPermissions tightens pre-existing catalog files to
// 0600 (archives, restore task/status, insurance copies). Symlinks are
// never followed -- a planted link must not chmod its target. Errors
// are ignored per-file: files owned by root (helper-written status)
// stay as the helper left them, and listing must not fail over modes.
func hardenBackupCatalogPermissions(dir string) {
	_ = os.Chmod(dir, 0o700)
	des, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, de := range des {
		name := de.Name()
		if !backupNamePattern.MatchString(name) &&
			name != ".restore-task.json" && name != ".restore-status.json" &&
			!strings.HasPrefix(name, ".pb_data-pre-restore-") {
			continue
		}
		info, err := de.Info()
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		if info.Mode().Perm() != 0o600 {
			_ = os.Chmod(filepath.Join(dir, name), 0o600)
		}
	}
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

// migrateLegacyRootBackups moves pre-phase-0 archives from the project
// root (the catalog's parent) into the catalog, mirroring deploy.py's
// ensure_remote_backup_dir: the panel must show backups taken before
// the catalog existed without waiting for a console db backup to run
// the migration. Never overwrites an existing catalog file; failures
// are ignored (listing must not fail over a stray archive).
func migrateLegacyRootBackups(catalog string) {
	parent := filepath.Dir(catalog)
	des, err := os.ReadDir(parent)
	if err != nil {
		return
	}
	for _, de := range des {
		name := de.Name()
		if de.IsDir() || !backupNamePattern.MatchString(name) {
			continue
		}
		dst := filepath.Join(catalog, name)
		if _, err := os.Stat(dst); err == nil {
			continue
		}
		if err := os.MkdirAll(catalog, 0o700); err != nil {
			return
		}
		_ = os.Rename(filepath.Join(parent, name), dst)
	}
}

// listBackupEntries scans the catalog and returns entries newest first.
// A missing catalog reads as an empty list, never as an error: the
// section must render on a fresh install that has taken no backup yet.
func listBackupEntries(app core.App) ([]backupEntry, error) {
	dir := backupCatalogDir(app)
	migrateLegacyRootBackups(dir)
	hardenBackupCatalogPermissions(dir)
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

// backupRestoreAllowed is the §1.6 verdict: everything but "newer"
// and "broken" may be restored (older applies its migrations
// forward on start; no-manifest and foreign ask for a separate
// confirmation at the endpoint -- foreign is the prod-backup-on-a-
// local-instance case, which must stay reachable, so the button is
// enabled and the explicit confirm is the only gate).
func backupRestoreAllowed(compat string) bool {
	switch compat {
	case backupCompatNewer, backupCompatBroken:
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

// stagePBData builds the staging tree for one backup: a consistent
// data.db snapshot plus a copy of everything else (storage/,
// auxiliary; geoip/ excluded as re-downloadable). Ordering is the consistency story: the DB snapshot is
// taken FIRST, then the file tree is copied, then a second pass copies
// anything that appeared or changed during the first pass. The staged
// storage is therefore a superset of what the snapshot can reference --
// a file uploaded by a background job after the snapshot may ride along
// as a harmless orphan, but a file the snapshot references is never
// missing because it was copied before the row existed. (The write lock
// refuses HTTP mutations during the backup; background cron jobs are
// not HTTP and can still write, which is exactly the race this ordering
// closes. A file deleted by a cron job between snapshot and copy can
// still be absent -- the second pass cannot resurrect it -- but that
// needs a delete of a just-referenced file inside the backup window.)
func stagePBData(app core.App, stageDir string) (string, error) {
	dataDir := app.DataDir()
	info, err := os.Stat(filepath.Join(dataDir, "data.db"))
	if err != nil || info.Size() == 0 {
		return "", fmt.Errorf("data.db is missing or empty -- refusing to back up nothing")
	}
	staged := filepath.Join(stageDir, "pb_data")
	if err := os.MkdirAll(staged, 0o700); err != nil {
		return "", err
	}
	if err := snapshotDataDB(app, filepath.Join(staged, "data.db")); err != nil {
		return "", fmt.Errorf("snapshot data.db: %w", err)
	}
	_ = os.Chmod(filepath.Join(staged, "data.db"), 0o600)
	for pass := 0; pass < 2; pass++ {
		if err := copyPBDataTree(dataDir, staged); err != nil {
			return "", err
		}
	}
	return staged, nil
}

// copyPBDataTree copies every regular file under dataDir into staged,
// skipping data.db and its WAL/SHM (the snapshot replaces them) and any
// non-regular entry (symlink, socket, fifo -- following a planted link
// would smuggle outside files into the archive). Files already staged
// with the same size and mtime are left alone, which is what makes the
// second pass in stagePBData cheap.
func copyPBDataTree(dataDir, staged string) error {
	return filepath.WalkDir(dataDir, func(path string, d fs.DirEntry, err error) error {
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
		if rel == "data.db" || rel == "data.db-wal" || rel == "data.db-shm" {
			return nil
		}
		// geoip/ is a re-downloadable lookup database, not forum data:
		// it was ~49 MiB of every archive on prod (2026-12-13) and
		// restores fine without it (visits show XX until it is back).
		if rel == "geoip" && d.IsDir() {
			return filepath.SkipDir
		}
		target := filepath.Join(staged, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0o700)
		}
		if !d.Type().IsRegular() {
			return nil
		}
		srcInfo, err := d.Info()
		if err != nil {
			return err
		}
		if dstInfo, err := os.Stat(target); err == nil &&
			dstInfo.Size() == srcInfo.Size() &&
			!dstInfo.ModTime().Before(srcInfo.ModTime()) {
			return nil
		}
		if err := copyFileBytes(path, target); err != nil {
			return err
		}
		// Preserve mtime so the second pass can tell "unchanged" apart
		// from "rewritten during the backup".
		_ = os.Chtimes(target, srcInfo.ModTime(), srcInfo.ModTime())
		return nil
	})
}

// copyFileBytes copies one file privately (0600): staged trees hold the
// whole database, and nothing in pb_data needs group/other access.
func copyFileBytes(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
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
	// Pad the manifest to a FIXED total size: size_bytes digit-count
	// changes must not change the manifest length, or the fixed-point
	// loop in buildBackupArchive can oscillate at a digit boundary.
	// Padding to a multiple-of-2048 boundary was not enough — when the
	// raw JSON itself crosses a boundary as the digit count grows, the
	// padded length jumps by a whole block and the point never
	// converges ("backup size did not converge" in the cloud tests).
	// A fixed 4096-byte manifest removes the variable entirely.
	// Trailing spaces are legal JSON whitespace for every reader.
	const manifestPaddedSize = 4096
	target := manifestPaddedSize
	for len(raw) >= target {
		target += manifestPaddedSize
	}
	for len(raw) < target-1 {
		raw = append(raw, ' ')
	}
	raw = append(raw, '\n')
	if err := os.WriteFile(filepath.Join(stageDir, "manifest.json"), raw, 0o600); err != nil {
		return err
	}
	out, err := os.OpenFile(destPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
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
		rel = filepath.ToSlash(rel)
		// Only the archive contract goes in: manifest.json + pb_data/**.
		// Anything else in staging (a stray temp file) must not ride
		// along -- the upload gate rightly refuses such archives.
		if rel != "manifest.json" && !strings.HasPrefix(rel, "pb_data/") {
			return nil
		}
		files = append(files, rel)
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
			Mode:    0o600,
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

// backupManifestSizeTolerance bounds |manifest.size_bytes - actual
// archive size| that verifyBackupArchive accepts. An exact fixed
// point is not always reachable: even with the manifest padded to a
// fixed length, changing the size_bytes DIGITS changes the gzip
// stream, so the compressed size can jitter by a few bytes and the
// iteration oscillates between two neighbouring sizes forever
// ("backup size did not converge" -- creation must never fail on
// that). 64 bytes is far above the observed jitter (single digits,
// plus a compressed 4096-space padding block if a boundary is
// crossed) and far below any truncation worth catching; the real
// size is always read from the filesystem, never from the manifest.
const backupManifestSizeTolerance = 64

// writeBackupArchiveConverged writes the archive, iterating
// man.SizeBytes toward the actual file size. It NEVER fails on
// non-convergence: after 8 passes it keeps the best pass (smallest
// |claim - actual|; rebuilt once if it was not the last, which
// reproduces it exactly -- normalized mtimes, sorted entries and a
// fixed-length manifest make the build deterministic) and accepts a
// claim within backupManifestSizeTolerance of the truth, which
// verifyBackupArchive tolerates for the reason documented there.
func writeBackupArchiveConverged(stageDir string, man *backupManifest, destPath string) error {
	bestDelta := int64(-1)
	var bestClaim, lastClaim, lastDelta int64
	for pass := 0; pass < 8; pass++ {
		if err := writeBackupArchive(stageDir, man, destPath); err != nil {
			return err
		}
		info, err := os.Stat(destPath)
		if err != nil {
			return err
		}
		lastClaim = man.SizeBytes
		lastDelta = man.SizeBytes - info.Size()
		if lastDelta < 0 {
			lastDelta = -lastDelta
		}
		if lastDelta == 0 {
			return nil
		}
		if bestDelta < 0 || lastDelta < bestDelta {
			bestDelta = lastDelta
			bestClaim = man.SizeBytes
		}
		man.SizeBytes = info.Size()
	}
	if lastDelta != bestDelta {
		man.SizeBytes = bestClaim
		if err := writeBackupArchive(stageDir, man, destPath); err != nil {
			return err
		}
	} else {
		// The archive on disk already carries a best claim; undo
		// the loop's final SizeBytes advance so man matches it.
		man.SizeBytes = lastClaim
	}
	return nil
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
	// size_bytes is the writer's claim, not truth (readers use the
	// filesystem), and an exact fixed point is not always reachable
	// -- see backupManifestSizeTolerance. A claim within tolerance
	// passes; 0 means the writer made no claim (legacy archives) and
	// also passes; anything further off means the manifest does not
	// describe this file.
	if man.SizeBytes > 0 {
		if info, err := f.Stat(); err == nil {
			delta := man.SizeBytes - info.Size()
			if delta < 0 {
				delta = -delta
			}
			if delta > backupManifestSizeTolerance {
				return fmt.Errorf("manifest size_bytes %d differs from archive size %d by more than %d bytes", man.SizeBytes, info.Size(), backupManifestSizeTolerance)
			}
		}
	}
	return nil
}

// buildBackupArchive runs the full creation pipeline for one backup:
// stage -> hash -> manifest -> archive (size fixed-point) -> verify ->
// atomic rename into the catalog. Caller holds the write lock.
func buildBackupArchive(app core.App, source string, now time.Time) (string, error) {
	catalog, err := ensureBackupCatalogDir(app)
	if err != nil {
		return "", err
	}
	hardenBackupCatalogPermissions(catalog)
	// Free-space precheck: the staging tree duplicates pb_data in full
	// and the archive adds up to another full (incompressible) copy
	// plus tar/gzip overhead. Require staging + archive estimate up
	// front so a full disk fails cheap instead of mid-archive; the old
	// stagedBytes/2 guess assumed compression that storage/ (already
	// compressed uploads) does not provide.
	var stagedBytes int64
	_ = filepath.WalkDir(app.DataDir(), func(path string, d fs.DirEntry, err error) error {
		if err == nil && d.IsDir() && d.Name() == "geoip" &&
			filepath.Dir(path) == filepath.Clean(app.DataDir()) {
			return filepath.SkipDir
		}
		if err == nil && d.Type().IsRegular() {
			if info, err2 := d.Info(); err2 == nil {
				stagedBytes += info.Size()
			}
		}
		return nil
	})
	if need := backupSpaceNeed(stagedBytes); need > 0 {
		if free, _, err := diskStats(catalog); err == nil && int64(free) < need {
			return "", fmt.Errorf("not enough free space for a backup (need ~%d bytes for staging + archive, free %d bytes)", need, free)
		}
	}
	// Same-second collision: a second backup inside one second must
	// never silently overwrite the first via rename. Advance the
	// stamp to the next free second (bounded); the manifest
	// CreatedAt follows the name actually used.
	name, dest, now, err := freeBackupName(catalog, now)
	if err != nil {
		return "", err
	}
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
	// its size field changes the archive it describes. Exact
	// convergence is best-effort, never a creation failure -- see
	// writeBackupArchiveConverged / backupManifestSizeTolerance.
	if err := writeBackupArchiveConverged(stageDir, man, tmpDest); err != nil {
		os.Remove(tmpDest)
		return "", err
	}
	if err := verifyBackupArchive(tmpDest); err != nil {
		os.Remove(tmpDest)
		return "", fmt.Errorf("backup verification failed: %w", err)
	}
	// Install without overwriting: link(2) fails if dest appeared in
	// the meantime (external deploy.py backup in the same second),
	// where rename(2) would silently replace it.
	if err := os.Link(tmpDest, dest); err != nil {
		os.Remove(tmpDest)
		return "", fmt.Errorf("backup name %s was taken during creation; retry: %w", name, err)
	}
	os.Remove(tmpDest)
	_ = os.Chmod(dest, 0o600)
	return name, nil
}

// backupSpaceNeed estimates free bytes a creation needs: the full
// staging copy plus a worst-case archive (incompressible contents +
// ~5% tar/gzip overhead + slack). Zero/negative input needs nothing.
func backupSpaceNeed(stagedBytes int64) int64 {
	if stagedBytes <= 0 {
		return 0
	}
	archiveEstimate := stagedBytes + stagedBytes/20 + (1 << 20)
	return stagedBytes + archiveEstimate
}

// freeBackupName resolves a canonical name at or after `now` whose file
// does not exist yet, advancing one second at a time (bounded, so a
// catalog stuffed with future stamps fails instead of looping).
func freeBackupName(catalog string, now time.Time) (string, string, time.Time, error) {
	for step := 0; step < 120; step++ {
		candidate := now.Add(time.Duration(step) * time.Second)
		name := backupFileName(candidate)
		dest := filepath.Join(catalog, name)
		if _, err := os.Stat(dest); os.IsNotExist(err) {
			return name, dest, candidate, nil
		} else if err != nil {
			return "", "", now, err
		}
	}
	return "", "", now, fmt.Errorf("no free backup name within two minutes of %s", now.UTC().Format(time.RFC3339))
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
	// Phase 6: a retention-pruned local backup must not leave its
	// cloud copies behind either. Async fan-out, same as the manual
	// delete path; failures are recorded per destination.
	for _, name := range removed {
		go deleteBackupFromClouds(app, name, performerID)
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

// backupUploadMaxUnpackedBytes caps the CUMULATIVE unpacked size of an
// uploaded archive, tied to the body limit: a small .tgz must not expand
// into an unbounded staging tree (gzip bomb) during verification and
// repacking. A var, not a const, so tests can lower it.
var backupUploadMaxUnpackedBytes int64 = backupUploadMaxBytes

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
