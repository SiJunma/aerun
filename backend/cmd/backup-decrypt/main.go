// Command backup-decrypt decrypts one offsite backup archive
// (AERBENC1, see internal/backupcrypto) with the forum's backup
// encryption passphrase -- the disaster-recovery path of
// PLAN_Admin_Backups.md phase 6: on a NEW VPS, download the latest
// encrypted archive from the cloud destination, run this tool with the
// passphrase kept off the VPS, and feed the plain .tgz to the usual
// restore (`deploy.py db restore` / the panel upload), which verifies
// sha256 + manifest as always.
//
// Usage (prefer the env form — argv lands in shell history and ps):
//
//	backup-decrypt -in backup.tgz.aerbenc -out backup.tgz -passphrase-env AERUN_BACKUP_PASSPHRASE
//	backup-decrypt -in backup.tgz.aerbenc -out backup.tgz -passphrase '...'
//
// Safety rules (a recovery tool must never destroy the only copy):
//   - -in and -out must be different files (compared by absolute path);
//   - -out is never truncated in place: plaintext goes to a temp file
//     next to it and is renamed over only on full success;
//   - an existing -out is refused unless -force is given;
//   - on ANY failure the temp file is removed and the input is
//     untouched — always.
//
// Exit codes: 0 ok, 2 usage / I-O error, 3 wrong passphrase or
// corrupted archive.
package main

import (
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"

	"github.com/SiJunma/aerun/backend/internal/backupcrypto"
)

func main() {
	os.Exit(run(os.Args[1:]))
}

// run is the testable core; main is a thin exit-code wrapper.
func run(args []string) int {
	fs := flag.NewFlagSet("backup-decrypt", flag.ContinueOnError)
	in := fs.String("in", "", "encrypted AERBENC archive to decrypt")
	out := fs.String("out", "", "plain .tgz to write (required)")
	pass := fs.String("passphrase", "", "backup encryption passphrase (prefer -passphrase-env)")
	passEnv := fs.String("passphrase-env", "", "environment variable holding the passphrase")
	force := fs.Bool("force", false, "overwrite -out if it already exists")
	if err := fs.Parse(args); err != nil {
		return 2
	}

	phrase := *pass
	if phrase == "" && *passEnv != "" {
		phrase = os.Getenv(*passEnv)
	}
	if *in == "" || *out == "" || phrase == "" {
		fmt.Fprintln(os.Stderr, "usage: backup-decrypt -in <encrypted> -out <plain.tgz> (-passphrase-env <VAR> | -passphrase <phrase>) [-force]")
		return 2
	}

	inAbs, err1 := filepath.Abs(*in)
	outAbs, err2 := filepath.Abs(*out)
	if err1 != nil || err2 != nil {
		fmt.Fprintln(os.Stderr, "resolve paths:", err1, err2)
		return 2
	}
	if inAbs == outAbs {
		fmt.Fprintln(os.Stderr, "refusing: -in and -out are the same file")
		return 2
	}
	if _, err := os.Stat(outAbs); err == nil && !*force {
		fmt.Fprintln(os.Stderr, "refusing: output exists (pass -force to overwrite):", outAbs)
		return 2
	}

	src, err := os.Open(inAbs)
	if err != nil {
		fmt.Fprintln(os.Stderr, "open input:", err)
		return 2
	}
	defer src.Close()

	tmp, err := os.CreateTemp(filepath.Dir(outAbs), ".backup-decrypt-*.tmp")
	if err != nil {
		fmt.Fprintln(os.Stderr, "create temp output:", err)
		return 2
	}
	tmpPath := tmp.Name()
	_ = os.Chmod(tmpPath, 0o600)

	n, decErr := backupcrypto.Decrypt(tmp, src, phrase)
	closeErr := tmp.Close()
	if decErr != nil {
		_ = os.Remove(tmpPath)
		if errors.Is(decErr, backupcrypto.ErrWrongPassphrase) ||
			errors.Is(decErr, backupcrypto.ErrTruncated) ||
			errors.Is(decErr, backupcrypto.ErrBadMagic) ||
			errors.Is(decErr, backupcrypto.ErrTrailingData) {
			fmt.Fprintln(os.Stderr, "decrypt failed (input untouched):", decErr)
			return 3
		}
		fmt.Fprintln(os.Stderr, "decrypt failed (input untouched):", decErr)
		return 2
	}
	if closeErr != nil {
		_ = os.Remove(tmpPath)
		fmt.Fprintln(os.Stderr, "close output:", closeErr)
		return 2
	}
	if *force {
		_ = os.Remove(outAbs)
	}
	if err := os.Rename(tmpPath, outAbs); err != nil {
		_ = os.Remove(tmpPath)
		fmt.Fprintln(os.Stderr, "install output:", err)
		return 2
	}
	fmt.Printf("decrypted %d bytes -> %s\n", n, outAbs)
	return 0
}
