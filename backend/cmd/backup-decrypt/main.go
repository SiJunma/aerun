// Command backup-decrypt decrypts one offsite backup archive
// (AERBENC1, see internal/backupcrypto) with the forum's backup
// encryption passphrase -- the disaster-recovery path of
// PLAN_Admin_Backups.md phase 6: on a NEW VPS, download the latest
// encrypted archive from the cloud destination, run this tool with the
// passphrase kept off the VPS, and feed the plain .tgz to the usual
// restore (`deploy.py db restore` / the panel upload), which verifies
// sha256 + manifest as always.
//
// Usage:
//
//	backup-decrypt -in backup.tgz.aerbenc -out backup.tgz -passphrase '...'
//	backup-decrypt -in backup.tgz.aerbenc -passphrase-env AERUN_BACKUP_PASSPHRASE
//
// The passphrase is taken from -passphrase or the named environment
// variable, never from a file in the repo. Exit codes: 0 ok, 2 usage /
// I-O error, 3 wrong passphrase or corrupted archive (output discarded).
package main

import (
	"errors"
	"flag"
	"fmt"
	"os"

	"github.com/SiJunma/aerun/backend/internal/backupcrypto"
)

func main() {
	in := flag.String("in", "", "encrypted AERBENC1 archive to decrypt")
	out := flag.String("out", "", "plain .tgz to write (required)")
	pass := flag.String("passphrase", "", "backup encryption passphrase")
	passEnv := flag.String("passphrase-env", "", "environment variable holding the passphrase")
	flag.Parse()

	phrase := *pass
	if phrase == "" && *passEnv != "" {
		phrase = os.Getenv(*passEnv)
	}
	if *in == "" || *out == "" || phrase == "" {
		fmt.Fprintln(os.Stderr, "usage: backup-decrypt -in <encrypted> -out <plain.tgz> (-passphrase <phrase> | -passphrase-env <VAR>)")
		os.Exit(2)
	}

	src, err := os.Open(*in)
	if err != nil {
		fmt.Fprintln(os.Stderr, "open input:", err)
		os.Exit(2)
	}
	defer src.Close()

	dst, err := os.OpenFile(*out, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		fmt.Fprintln(os.Stderr, "open output:", err)
		os.Exit(2)
	}
	n, decErr := backupcrypto.Decrypt(dst, src, phrase)
	closeErr := dst.Close()
	if decErr != nil {
		_ = os.Remove(*out)
		if errors.Is(decErr, backupcrypto.ErrWrongPassphrase) ||
			errors.Is(decErr, backupcrypto.ErrTruncated) ||
			errors.Is(decErr, backupcrypto.ErrBadMagic) {
			fmt.Fprintln(os.Stderr, "decrypt failed:", decErr)
			os.Exit(3)
		}
		fmt.Fprintln(os.Stderr, "decrypt failed:", decErr)
		os.Exit(2)
	}
	if closeErr != nil {
		fmt.Fprintln(os.Stderr, "close output:", closeErr)
		os.Exit(2)
	}
	fmt.Printf("decrypted %d bytes -> %s\n", n, *out)
}
