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
	if enc.Len() == 0 || (string(enc.Bytes()[:8]) != Magic && string(enc.Bytes()[:8]) != MagicV2) {
		t.Fatal("ciphertext must start with an AERBENC magic")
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
	// Trailing bytes after the terminator are an error, not a silent
	// splice tolerance.
	glued := append(append([]byte(nil), enc...), []byte("second file")...)
	if _, err := Decrypt(&out, bytes.NewReader(glued), "the-right-passphrase"); !errors.Is(err, ErrTrailingData) {
		t.Fatalf("trailing data: got %v, want ErrTrailingData", err)
	}
	// Encrypt writes v2 with the key fingerprint in the header.
	if string(enc[:8]) != MagicV2 {
		t.Fatalf("Encrypt must write %s, got %q", MagicV2, enc[:8])
	}
	if !bytes.Equal(enc[9:9+keyIDLen], KeyID("the-right-passphrase")) {
		t.Fatal("v2 header must carry the passphrase fingerprint")
	}
	if KeyIDHex("the-right-passphrase") == KeyIDHex("another-passphrase-1") {
		t.Fatal("different passphrases must fingerprint differently")
	}
	// Absurd iteration counts in a hostile header are refused before
	// any PBKDF2 work happens.
	hostile := append([]byte(nil), enc...)
	hostile[9+keyIDLen] = 0xFF
	hostile[9+keyIDLen+1] = 0xFF
	hostile[9+keyIDLen+2] = 0xFF
	hostile[9+keyIDLen+3] = 0xFF
	if _, err := Decrypt(&out, bytes.NewReader(hostile), "the-right-passphrase"); !errors.Is(err, ErrUnsupportedVersion) {
		t.Fatalf("absurd iterations: got %v, want ErrUnsupportedVersion", err)
	}
}

// TestBackupCryptoV1StillDecrypts hand-builds a v1 archive (the layout
// written before key-ids existed) and proves the reader still opens it.
func TestBackupCryptoV1StillDecrypts(t *testing.T) {
	plain := []byte("legacy v1 payload")
	salt := make([]byte, saltLen)
	nonce := make([]byte, nonceLen)
	for i := range salt {
		salt[i] = byte(i)
	}
	for i := range nonce {
		nonce[i] = byte(i + 100)
	}
	gcm, err := newGCM("legacy-passphrase", salt, 1000)
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	buf.WriteString(Magic)
	buf.WriteByte(VersionByte)
	var iterBytes [4]byte
	iterBytes[2] = 0x03
	iterBytes[3] = 0xE8 // 1000 iterations, big-endian
	buf.Write(iterBytes[:])
	buf.Write(salt)
	buf.Write(nonce)
	if err := writeChunk(&buf, gcm, nonce, 0, plain); err != nil {
		t.Fatal(err)
	}
	if err := writeChunk(&buf, gcm, nonce, terminatorIndex, nil); err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if _, err := Decrypt(&out, bytes.NewReader(buf.Bytes()), "legacy-passphrase"); err != nil {
		t.Fatalf("v1 decrypt: %v", err)
	}
	if !bytes.Equal(out.Bytes(), plain) {
		t.Fatal("v1 roundtrip mismatch")
	}
}

// TestKeyIDFingerprint pins the post-fix fingerprint contract: empty
// passphrase has no fingerprint, the hex form is KeyIDHexLen long, and
// the slow-KDF fingerprint differs from the legacy fast sha256 one
// (which must stay available only for recognising pre-fix copies).
func TestKeyIDFingerprint(t *testing.T) {
	if got := KeyIDHex(""); got != "" {
		t.Fatalf("KeyIDHex(\"\") = %q, want \"\"", got)
	}
	if got := LegacyKeyIDHex(""); got != "" {
		t.Fatalf("LegacyKeyIDHex(\"\") = %q, want \"\"", got)
	}
	if KeyID("") != nil {
		t.Fatal("KeyID(\"\") must be nil")
	}
	hexID := KeyIDHex("test-passphrase-123")
	if len(hexID) != KeyIDHexLen || KeyIDHexLen != 16 {
		t.Fatalf("KeyIDHex length = %d (KeyIDHexLen %d), want 16", len(hexID), KeyIDHexLen)
	}
	if hexID == LegacyKeyIDHex("test-passphrase-123") {
		t.Fatal("slow-KDF fingerprint must differ from the legacy sha256 fingerprint")
	}
	if len(LegacyKeyIDHex("test-passphrase-123")) != KeyIDHexLen {
		t.Fatal("legacy fingerprint must have the same hex length (object-name shape unchanged)")
	}
	if KeyIDHex("test-passphrase-123") != hexID {
		t.Fatal("fingerprint must be deterministic for the same passphrase")
	}
}
