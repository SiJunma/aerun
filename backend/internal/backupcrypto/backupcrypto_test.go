package backupcrypto

import (
	"bytes"
	"crypto/rand"
	"errors"
	"testing"
)

func roundtrip(t *testing.T, plain []byte, pass string) []byte {
	t.Helper()
	var enc bytes.Buffer
	if _, err := Encrypt(&enc, bytes.NewReader(plain), pass); err != nil {
		t.Fatalf("encrypt: %v", err)
	}
	if enc.Len() == 0 || string(enc.Bytes()[:8]) != Magic {
		t.Fatal("ciphertext must start with the AERBENC1 magic")
	}
	var dec bytes.Buffer
	n, err := Decrypt(&dec, bytes.NewReader(enc.Bytes()), pass)
	if err != nil {
		t.Fatalf("decrypt: %v", err)
	}
	if n != int64(len(plain)) || !bytes.Equal(dec.Bytes(), plain) {
		t.Fatalf("roundtrip mismatch: %d bytes back, want %d equal", n, len(plain))
	}
	return enc.Bytes()
}

func TestBackupCryptoRoundtrip(t *testing.T) {
	// Empty, small, exactly one chunk, and multi-chunk archives.
	for _, size := range []int{0, 1, 100, chunkSize, chunkSize + 7, 2*chunkSize + 12345} {
		plain := make([]byte, size)
		if _, err := rand.Read(plain); err != nil {
			t.Fatal(err)
		}
		roundtrip(t, plain, "correct horse battery staple")
	}
}

func TestBackupCryptoWrongPassphraseAndDamage(t *testing.T) {
	plain := []byte("pb_data-backup payload bytes")
	enc := roundtrip(t, plain, "the-right-passphrase")

	var out bytes.Buffer
	if _, err := Decrypt(&out, bytes.NewReader(enc), "the-wrong-passphrase"); !errors.Is(err, ErrWrongPassphrase) {
		t.Fatalf("wrong passphrase: got %v, want ErrWrongPassphrase", err)
	}
	// Truncated: drop the terminator chunk (cut the tail).
	if _, err := Decrypt(&out, bytes.NewReader(enc[:len(enc)-8]), "the-right-passphrase"); err == nil {
		t.Fatal("truncated archive must fail closed")
	}
	// Corrupted middle byte: authentication must catch it.
	mut := append([]byte(nil), enc...)
	mut[len(mut)/2] ^= 0xFF
	if _, err := Decrypt(&out, bytes.NewReader(mut), "the-right-passphrase"); !errors.Is(err, ErrWrongPassphrase) {
		t.Fatalf("corrupted chunk: got %v, want ErrWrongPassphrase", err)
	}
	// Not our format at all.
	if _, err := Decrypt(&out, bytes.NewReader([]byte("plain tgz bytes here")), "the-right-passphrase"); !errors.Is(err, ErrBadMagic) {
		t.Fatalf("bad magic: got %v, want ErrBadMagic", err)
	}
	// Empty passphrase never seals.
	if _, err := Encrypt(&out, bytes.NewReader(plain), ""); err == nil {
		t.Fatal("empty passphrase must be refused")
	}
}
