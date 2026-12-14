package main

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"

	"github.com/SiJunma/aerun/backend/internal/backupcrypto"
)

// TestBackupDecryptNeverDestroysInput pins the P1-12 safety rules:
// the encrypted input is byte-identical after a failed decrypt, an
// in-place (-in == -out) run is refused, and an existing output is
// refused without -force.
func TestBackupDecryptNeverDestroysInput(t *testing.T) {
	dir := t.TempDir()
	plain := []byte("fake tgz payload bytes")
	inPath := filepath.Join(dir, "backup.tgz.aerbenc")
	var enc bytes.Buffer
	if _, err := backupcrypto.Encrypt(&enc, bytes.NewReader(plain), "test-passphrase-123"); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(inPath, enc.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadFile(inPath)

	// Wrong passphrase: exit 3, input untouched, no output file.
	outPath := filepath.Join(dir, "backup.tgz")
	if code := run([]string{"-in", inPath, "-out", outPath, "-passphrase", "wrong-passphrase-1"}); code != 3 {
		t.Fatalf("wrong passphrase: exit %d, want 3", code)
	}
	after, _ := os.ReadFile(inPath)
	if !bytes.Equal(before, after) {
		t.Fatal("input was modified by a failed decrypt")
	}
	if _, err := os.Stat(outPath); !os.IsNotExist(err) {
		t.Fatal("failed decrypt must not leave an output file")
	}

	// in == out refused.
	if code := run([]string{"-in", inPath, "-out", inPath, "-passphrase", "test-passphrase-123"}); code != 2 {
		t.Fatalf("in==out: exit %d, want 2", code)
	}
	after, _ = os.ReadFile(inPath)
	if !bytes.Equal(before, after) {
		t.Fatal("in==out refusal still touched the input")
	}

	// Happy path via env, then existing-output refusal without -force.
	t.Setenv("AERUN_BACKUP_PASSPHRASE", "test-passphrase-123")
	if code := run([]string{"-in", inPath, "-out", outPath, "-passphrase-env", "AERUN_BACKUP_PASSPHRASE"}); code != 0 {
		t.Fatalf("happy path: exit %d, want 0", code)
	}
	got, err := os.ReadFile(outPath)
	if err != nil || !bytes.Equal(got, plain) {
		t.Fatalf("decrypted payload mismatch (err=%v)", err)
	}
	if code := run([]string{"-in", inPath, "-out", outPath, "-passphrase-env", "AERUN_BACKUP_PASSPHRASE"}); code != 2 {
		t.Fatalf("existing output without -force: exit %d, want 2", code)
	}
	if code := run([]string{"-in", inPath, "-out", outPath, "-passphrase-env", "AERUN_BACKUP_PASSPHRASE", "-force"}); code != 0 {
		t.Fatalf("-force overwrite: exit %d, want 0", code)
	}
}
