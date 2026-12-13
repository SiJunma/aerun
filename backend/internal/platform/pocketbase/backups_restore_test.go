package pocketbase

// Tests for the restore queue endpoint (PLAN_Admin_Backups.md phase
// 4): pre-flight verdicts and the task file. The actual swap runs in
// the external helper and is covered by its dry-run + the live stand
// check, not here.

import (
	"archive/tar"
	"compress/gzip"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// TestBackupRestoreQueuePreflight drives the endpoint's refusals and
// the happy path (task file written, second request refused).
func TestBackupRestoreQueuePreflight(t *testing.T) {
	catalog := withBackupCatalog(t)
	app := newAerunTestApp(t)
	defer app.Cleanup()
	ts := newTestServer(t, app)
	defer ts.Close()
	tokens := seedIdentityFixtures(t, app)

	// A valid backup to restore from.
	status, body, _ := categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups", `{}`, tokens["root"], "idem-restore-create")
	if status != http.StatusOK {
		t.Fatalf("create: want 200, got %d (%s)", status, body)
	}
	var created struct {
		Backup backupEntry `json:"backup"`
	}
	if err := json.Unmarshal(body, &created); err != nil {
		t.Fatal(err)
	}
	name := created.Backup.Name

	// Player cannot queue a restore.
	status, _, _ = categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups/"+name+"/restore", `{}`, tokens["player"], "idem-restore-player")
	if status != http.StatusForbidden {
		t.Fatalf("player restore: want 403, got %d", status)
	}
	// Missing backup -> 404.
	status, _, _ = categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups/pb_data-backup-19990101-000000.tgz/restore", `{}`, tokens["root"], "idem-restore-missing")
	if status != http.StatusNotFound {
		t.Fatalf("missing restore: want 404, got %d", status)
	}
	// Happy path: queue written.
	status, body, _ = categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups/"+name+"/restore", `{}`, tokens["root"], "idem-restore-queue-1")
	if status != http.StatusOK {
		t.Fatalf("queue restore: want 200, got %d (%s)", status, body)
	}
	taskRaw, err := os.ReadFile(filepath.Join(catalog, ".restore-task.json"))
	if err != nil {
		t.Fatalf("task file must exist: %v", err)
	}
	var task restoreTask
	if err := json.Unmarshal(taskRaw, &task); err != nil || task.Name != name {
		t.Fatalf("task mismatch: %+v err=%v", task, err)
	}
	// Second queue while one is pending -> 409.
	status, _, _ = categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups/"+name+"/restore", `{}`, tokens["root"], "idem-restore-queue-2")
	if status != http.StatusConflict {
		t.Fatalf("double queue: want 409, got %d", status)
	}
	// Consume the task (as the helper would) and continue.
	if err := os.Remove(filepath.Join(catalog, ".restore-task.json")); err != nil {
		t.Fatal(err)
	}

	// Backup newer than the code -> refused before anything is queued.
	newerName := "pb_data-backup-20261220-030000.tgz"
	newerPath := filepath.Join(catalog, newerName)
	{
		// Build a minimal archive whose manifest claims a future head.
		dir := t.TempDir()
		pb := filepath.Join(dir, "pb_data")
		if err := os.MkdirAll(pb, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(pb, "data.db"), []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
		hash, _, _ := contentHashDir(pb)
		man := &backupManifest{
			ForumID:       loadForumSettings(app).InstanceID,
			CreatedAt:     time.Now().UTC().Format(time.RFC3339),
			CreatedBy:     backupSourceManual,
			SHA256:        hash,
			MigrationHead: currentMigrationHead() + 100000,
		}
		stage := filepath.Join(dir, "stage")
		if err := os.MkdirAll(stage, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Rename(pb, filepath.Join(stage, "pb_data")); err != nil {
			t.Fatal(err)
		}
		p := filepath.Join(dir, "a.tgz")
		for pass := 0; pass < 4; pass++ {
			if err := writeBackupArchive(stage, man, p); err != nil {
				t.Fatal(err)
			}
			info, _ := os.Stat(p)
			if man.SizeBytes == info.Size() {
				break
			}
			man.SizeBytes = info.Size()
		}
		raw, _ := os.ReadFile(p)
		if err := os.WriteFile(newerPath, raw, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	status, body, _ = categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups/"+newerName+"/restore", `{}`, tokens["root"], "idem-restore-newer")
	if status != http.StatusBadRequest {
		t.Fatalf("newer-than-code restore: want 400, got %d (%s)", status, body)
	}
	if _, err := os.Stat(filepath.Join(catalog, ".restore-task.json")); err == nil {
		t.Fatal("refused restore must not queue a task")
	}

	// No-manifest backup: first attempt demands the explicit confirm,
	// the confirmed attempt queues.
	bareName := "pb_data-backup-20261209-030000.tgz"
	barePath := filepath.Join(catalog, bareName)
	{
		// A plain tar.gz of pb_data without manifest.json, built inline.
		dir := t.TempDir()
		pb := filepath.Join(dir, "pb_data")
		if err := os.MkdirAll(pb, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(pb, "data.db"), []byte("bare-db"), 0o644); err != nil {
			t.Fatal(err)
		}
		p := filepath.Join(dir, "bare.tgz")
		entries := []string{"pb_data/data.db"}
		if err := writePlainArchive(dir, entries, p); err != nil {
			t.Fatal(err)
		}
		raw, _ := os.ReadFile(p)
		if err := os.WriteFile(barePath, raw, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	status, body, _ = categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups/"+bareName+"/restore", `{}`, tokens["root"], "idem-restore-bare-1")
	if status != http.StatusConflict {
		t.Fatalf("bare restore without confirm: want 409, got %d (%s)", status, body)
	}
	status, body, _ = categoryCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups/"+bareName+"/restore", `{"confirm_no_manifest":true}`, tokens["root"], "idem-restore-bare-2")
	if status != http.StatusOK {
		t.Fatalf("bare restore with confirm: want 200, got %d (%s)", status, body)
	}
}

// writePlainArchive writes a minimal .tgz of the named entries without
// a manifest -- the pre-phase-0 shape.
func writePlainArchive(base string, entries []string, dest string) error {
	out, err := os.Create(dest)
	if err != nil {
		return err
	}
	defer out.Close()
	gz, err := gzip.NewWriterLevel(out, gzip.BestSpeed)
	if err != nil {
		return err
	}
	defer gz.Close()
	tw := tar.NewWriter(gz)
	defer tw.Close()
	for _, rel := range entries {
		full := filepath.Join(base, rel)
		info, err := os.Stat(full)
		if err != nil {
			return err
		}
		hdr := &tar.Header{Name: rel, Mode: 0o644, Size: info.Size()}
		if err := tw.WriteHeader(hdr); err != nil {
			return err
		}
		f, err := os.Open(full)
		if err != nil {
			return err
		}
		if _, err := io.Copy(tw, f); err != nil {
			f.Close()
			return err
		}
		f.Close()
	}
	return nil
}
