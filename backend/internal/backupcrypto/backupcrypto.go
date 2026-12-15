// Package backupcrypto implements the offsite backup encryption format
// (PLAN_Admin_Backups.md phase 6, point 6): every archive uploaded to a
// cloud destination is encrypted before it leaves the VPS, and the same
// passphrase must decrypt it on a fresh install.
//
// Format "AERBENC1" (streaming, bounded memory):
//
//	header (41 bytes):
//	  magic      8 bytes   "AERBENC1"
//	  version    1 byte    0x01
//	  kdf_iters  4 bytes   big-endian uint32, PBKDF2 iteration count
//	  salt       16 bytes  random per archive
//	  base_nonce 12 bytes  random per archive (chunk nonces derive from it)
//
// "AERBENC2" is identical plus an 8-byte key-id fingerprint right after
// the version byte: which key encrypted this copy is visible next to
// the copy itself, so a rotated passphrase never silently orphans
// archives. The fingerprint is PBKDF2-HMAC-SHA256(passphrase, fixed
// domain salt, DefaultIterations, 8 bytes) -- deliberately as expensive
// to compute as deriving the encryption key, so the fingerprint (also
// shown in cloud object names) is NOT an offline passphrase verifier:
// guessing a passphrase against it costs the full KDF work factor per
// guess, exactly like guessing against the archive itself. (The first
// v2 writers used sha256(passphrase)[:8], a fast unsalted verifier;
// archives written by them carry that old fingerprint in the header
// and in their object names. Decrypt skips the fingerprint field
// entirely, so old and new v2 archives decrypt identically; see
// LegacyKeyIDHex for recognising pre-fix object names.)
// Decrypt accepts both magics; Encrypt writes v2.
//
//	body: the plaintext cut into 1 MiB chunks; chunk i is sealed with
//	AES-256-GCM under PBKDF2-HMAC-SHA256(passphrase, salt), nonce =
//	base_nonce with its last 4 bytes XORed by big-endian i. Each sealed
//	chunk is <uint32 BE length><ciphertext+tag> so a reader can stream
//	without buffering the archive. The stream ends with an authenticated
//	EMPTY terminator chunk sealed at index 0xFFFFFFFF (counter XOR all
//	ones -- unreachable by data chunks), so a truncated archive fails
//	closed instead of decrypting as a shorter valid one.
//
// The passphrase is never stored in the encrypted file. It lives in the
// forum settings (root-only handlers serve it masked), and the operator
// keeps a copy OFF the VPS: without it the cloud copies are
// unrecoverable by design. Decryption on a new VPS uses
// backend/cmd/backup-decrypt with the same passphrase; the output is a
// plain .tgz that the usual sha256 + manifest verification (and
// `db restore`) already understand.
package backupcrypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"sync"

	"golang.org/x/crypto/pbkdf2"
)

const (
	// Magic identifies an AERBENC1 archive (no key-id field).
	Magic = "AERBENC1"
	// MagicV2 identifies an AERBENC2 archive (key-id field present).
	MagicV2 = "AERBENC2"
	// VersionByte is the v1 format version.
	VersionByte = 0x01
	// VersionByteV2 is the v2 format version (key-id after version).
	VersionByteV2 = 0x02
	// MaxIterations bounds the header's PBKDF2 count on decrypt: a
	// hostile header must not turn the recovery tool into a CPU
	// denial-of-service against the operator's own machine.
	MaxIterations uint32 = 10_000_000
	// MinIterations is the floor accepted on decrypt.
	MinIterations uint32 = 1_000
	// DefaultIterations is the PBKDF2 work factor for new archives:
	// 600_000 matches the current OWASP guidance for
	// PBKDF2-HMAC-SHA256. Decryption honours the count in the header,
	// so raising this later never orphans old archives.
	DefaultIterations uint32 = 600_000
	// KeyIDHexLen is the length of KeyIDHex/LegacyKeyIDHex output
	// (keyIDLen bytes hex-encoded). Single source of truth for every
	// place that embeds or matches the fingerprint (object names,
	// retention patterns): hardcoding a different length there once
	// made retention blind to every fingerprinted object.
	KeyIDHexLen = 2 * keyIDLen
	// MinPassphraseLength is the floor the admin handlers enforce. The
	// passphrase is the only thing between a stolen cloud copy and the
	// whole forum database, so a short one is refused at save time.
	MinPassphraseLength = 12
)

const (
	saltLen     = 16
	nonceLen    = 12
	keyIDLen    = 8
	headerLen   = 8 + 1 + 4 + saltLen + nonceLen // 41 (v1)
	headerLenV2 = headerLen + keyIDLen           // 49 (v2: + key-id)
	chunkSize   = 1 << 20                        // 1 MiB plaintext per chunk
	lengthBytes = 4
	// terminatorIndex is the chunk counter reserved for the final
	// empty chunk; data chunks count 0,1,2,... and never reach it.
	terminatorIndex uint32 = 0xFFFFFFFF
)

// Errors for the decrypt path; callers distinguish a wrong passphrase
// from structural damage only to shape the operator-facing message --
// both fail closed. ErrWrongPassphrase also covers a corrupted chunk.
var (
	ErrBadMagic           = errors.New("backupcrypto: not an AERBENC encrypted backup")
	ErrWrongPassphrase    = errors.New("backupcrypto: decryption failed (wrong passphrase or corrupted archive)")
	ErrTruncated          = errors.New("backupcrypto: encrypted backup is truncated")
	ErrTrailingData       = errors.New("backupcrypto: trailing data after the encrypted stream terminator")
	ErrUnsupportedVersion = errors.New("backupcrypto: unsupported encrypted backup version")
)

// keyIDSalt domain-separates the fingerprint derivation from the
// archive key derivation (which uses a random per-archive salt), so
// the fingerprint can never be (part of) an encryption key. It is a
// fixed public constant: the offline-guessing cost comes from the
// iteration count, not from salt secrecy.
const keyIDSalt = "aerun-backup-key-id-v2"

// KeyID is the passphrase fingerprint stored in v2 headers and cloud
// object names: PBKDF2-HMAC-SHA256(passphrase, keyIDSalt,
// DefaultIterations) truncated to keyIDLen bytes. It identifies the
// KEY, not the archive. The full KDF work factor is the point: a
// fingerprint visible in a bucket listing must not let an attacker
// test passphrase guesses faster than attacking the archive itself
// (the pre-fix sha256 fingerprint did exactly that). Empty passphrase
// has no fingerprint and yields nil.
// keyIDCache memoizes the last computed fingerprint: the admin panel
// asks for it on every destination-list load, and a 600k-iteration KDF
// per page load made the cloud tab visibly hang (and invited saves
// against a half-loaded form). Keyed by a hash of the passphrase, one
// entry only -- rotation replaces it.
var keyIDCache struct {
	sync.Mutex
	passHash [sha256.Size]byte
	id       []byte
}

func KeyID(passphrase string) []byte {
	if passphrase == "" {
		return nil
	}
	passHash := sha256.Sum256([]byte(passphrase))
	keyIDCache.Lock()
	defer keyIDCache.Unlock()
	if keyIDCache.id != nil && keyIDCache.passHash == passHash {
		return append([]byte(nil), keyIDCache.id...)
	}
	id := pbkdf2.Key([]byte(passphrase), []byte(keyIDSalt), int(DefaultIterations), keyIDLen, sha256.New)
	keyIDCache.passHash = passHash
	keyIDCache.id = append([]byte(nil), id...)
	return id
}

// KeyIDHex is KeyID rendered for object names and logs (KeyIDHexLen
// hex chars). Empty passphrase renders as "" (no fingerprint suffix).
func KeyIDHex(passphrase string) string {
	if passphrase == "" {
		return ""
	}
	return hex.EncodeToString(KeyID(passphrase))
}

// LegacyKeyIDHex is the PRE-FIX fingerprint, sha256(passphrase)[:8]
// hex-encoded. It exists ONLY so delete/backfill can still recognise
// cloud copies uploaded before the fingerprint became a slow KDF
// output (their object names carry this value). Never use it for new
// archives or names: as a fast unsalted hash it is an offline
// passphrase verifier. Empty passphrase renders as "".
func LegacyKeyIDHex(passphrase string) string {
	if passphrase == "" {
		return ""
	}
	sum := sha256.Sum256([]byte(passphrase))
	return hex.EncodeToString(sum[:keyIDLen])
}

// deriveKey runs PBKDF2-HMAC-SHA256(passphrase, salt) -> AES-256 key.
func deriveKey(passphrase string, salt []byte, iterations uint32) []byte {
	return pbkdf2.Key([]byte(passphrase), salt, int(iterations), 32, sha256.New)
}

// chunkNonce derives the GCM nonce for a chunk index: the base nonce
// with its last four bytes XORed by the big-endian counter.
func chunkNonce(base []byte, index uint32) []byte {
	nonce := make([]byte, nonceLen)
	copy(nonce, base)
	var counter [4]byte
	binary.BigEndian.PutUint32(counter[:], index)
	for i := 0; i < 4; i++ {
		nonce[nonceLen-4+i] ^= counter[i]
	}
	return nonce
}

func newGCM(passphrase string, salt []byte, iterations uint32) (cipher.AEAD, error) {
	block, err := aes.NewCipher(deriveKey(passphrase, salt, iterations))
	if err != nil {
		return nil, fmt.Errorf("backupcrypto: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("backupcrypto: %w", err)
	}
	return gcm, nil
}

// writeChunk frames and writes one sealed chunk.
func writeChunk(w io.Writer, gcm cipher.AEAD, baseNonce []byte, index uint32, plain []byte) error {
	sealed := gcm.Seal(nil, chunkNonce(baseNonce, index), plain, nil)
	var lenBytes [lengthBytes]byte
	binary.BigEndian.PutUint32(lenBytes[:], uint32(len(sealed)))
	if _, err := w.Write(lenBytes[:]); err != nil {
		return fmt.Errorf("backupcrypto: write chunk: %w", err)
	}
	if _, err := w.Write(sealed); err != nil {
		return fmt.Errorf("backupcrypto: write chunk: %w", err)
	}
	return nil
}

// Encrypt streams plaintext from r to w under passphrase and returns the
// number of plaintext bytes sealed. Any error leaves a partial file that
// must be discarded.
func Encrypt(w io.Writer, r io.Reader, passphrase string) (int64, error) {
	if passphrase == "" {
		return 0, errors.New("backupcrypto: empty passphrase")
	}
	salt := make([]byte, saltLen)
	if _, err := rand.Read(salt); err != nil {
		return 0, fmt.Errorf("backupcrypto: read salt: %w", err)
	}
	baseNonce := make([]byte, nonceLen)
	if _, err := rand.Read(baseNonce); err != nil {
		return 0, fmt.Errorf("backupcrypto: read nonce: %w", err)
	}
	gcm, err := newGCM(passphrase, salt, DefaultIterations)
	if err != nil {
		return 0, err
	}

	header := make([]byte, 0, headerLenV2)
	header = append(header, MagicV2...)
	header = append(header, VersionByteV2)
	header = append(header, KeyID(passphrase)...)
	var iterBytes [4]byte
	binary.BigEndian.PutUint32(iterBytes[:], DefaultIterations)
	header = append(header, iterBytes[:]...)
	header = append(header, salt...)
	header = append(header, baseNonce...)
	if _, err := w.Write(header); err != nil {
		return 0, fmt.Errorf("backupcrypto: write header: %w", err)
	}

	buf := make([]byte, chunkSize)
	var index uint32
	var total int64
	for {
		n, readErr := io.ReadFull(r, buf)
		if readErr != nil && readErr != io.EOF && readErr != io.ErrUnexpectedEOF {
			return total, fmt.Errorf("backupcrypto: read plaintext: %w", readErr)
		}
		// An exactly-full final buffer is followed by a (0, EOF) read;
		// that trailing empty read must NOT become an empty data
		// chunk (the reader treats empty chunks past index 0 as
		// damage). The empty ARCHIVE still seals one empty chunk.
		if n > 0 || index == 0 {
			if err := writeChunk(w, gcm, baseNonce, index, buf[:n]); err != nil {
				return total, err
			}
			total += int64(n)
			index++
		}
		if readErr != nil { // short read: this was the last data chunk
			break
		}
	}
	if err := writeChunk(w, gcm, baseNonce, terminatorIndex, nil); err != nil {
		return total, err
	}
	return total, nil
}

// Decrypt streams the plaintext of an AERBENC1 archive from r to w.
// A wrong passphrase fails on the first chunk; a truncated archive
// (missing terminator) fails with ErrTruncated. Partial plaintext may
// already have been written on error -- callers must discard the output.
func Decrypt(w io.Writer, r io.Reader, passphrase string) (int64, error) {
	if passphrase == "" {
		return 0, errors.New("backupcrypto: empty passphrase")
	}
	magic := make([]byte, 8)
	if _, err := io.ReadFull(r, magic); err != nil {
		return 0, ErrTruncated
	}
	version := byte(0)
	tailLen := headerLen - 8
	switch string(magic) {
	case Magic:
		version = VersionByte
	case MagicV2:
		version = VersionByteV2
		tailLen = headerLenV2 - 8
	default:
		return 0, ErrBadMagic
	}
	rest := make([]byte, tailLen)
	if _, err := io.ReadFull(r, rest); err != nil {
		return 0, ErrTruncated
	}
	header := append(magic, rest...)
	// v2 layout after magic: version(1) keyid(8) iters(4) salt(16) nonce(12)
	// v1 layout after magic: version(1) iters(4) salt(16) nonce(12)
	off := 8
	if header[off] != version {
		return 0, fmt.Errorf("%w: 0x%02x", ErrUnsupportedVersion, header[off])
	}
	off++
	if version == VersionByteV2 {
		off += keyIDLen // fingerprint only; correctness is proven by GCM tags
	}
	iterations := binary.BigEndian.Uint32(header[off : off+4])
	off += 4
	if iterations < MinIterations || iterations > MaxIterations {
		return 0, fmt.Errorf("%w: kdf iterations %d out of accepted range", ErrUnsupportedVersion, iterations)
	}
	salt := header[off : off+saltLen]
	off += saltLen
	baseNonce := header[off : off+nonceLen]
	gcm, err := newGCM(passphrase, salt, iterations)
	if err != nil {
		return 0, err
	}

	var index uint32
	var total int64
	for {
		var lenBytes [lengthBytes]byte
		if _, err := io.ReadFull(r, lenBytes[:]); err != nil {
			return total, ErrTruncated
		}
		sealedLen := binary.BigEndian.Uint32(lenBytes[:])
		if sealedLen == 0 || sealedLen > uint32(chunkSize+gcm.Overhead()) {
			return total, ErrWrongPassphrase
		}
		sealed := make([]byte, sealedLen)
		if _, err := io.ReadFull(r, sealed); err != nil {
			return total, ErrTruncated
		}
		// Data chunk first: only the terminator uses index 0xFFFFFFFF,
		// which the sequential counter reaches only after 4G chunks.
		if plain, err := gcm.Open(nil, chunkNonce(baseNonce, index), sealed, nil); err == nil {
			if len(plain) == 0 && index != 0 {
				// Encrypt seals an empty chunk only for an empty
				// archive (its first read). Anywhere else an
				// empty chunk is structural damage.
				return total, ErrWrongPassphrase
			}
			if _, err := w.Write(plain); err != nil {
				return total, fmt.Errorf("backupcrypto: write plaintext: %w", err)
			}
			total += int64(len(plain))
			index++
			continue
		}
		// Not a data chunk: an authenticated terminator ends the
		// stream cleanly; anything else is a wrong passphrase,
		// corruption, or a forged/truncated tail.
		if _, err := gcm.Open(nil, chunkNonce(baseNonce, terminatorIndex), sealed, nil); err == nil {
			// Anything after the terminator is a different file
			// glued on (or corruption): fail closed instead of
			// quietly accepting a spliced archive.
			if extra, err := io.ReadAll(r); err == nil && len(extra) > 0 {
				return total, ErrTrailingData
			} else if err != nil {
				return total, ErrTruncated
			}
			return total, nil
		}
		return total, ErrWrongPassphrase
	}
}
