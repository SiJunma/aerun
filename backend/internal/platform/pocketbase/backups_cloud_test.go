package pocketbase

// Phase-6 tests: cloud destination CRUD + root-only gate, encrypted
// upload against a fake S3, retention + local-delete propagation, and
// one-destination-failure isolation. Google Drive/Yandex paths are
// covered to the token-refresh seam by the fake token endpoint.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/SiJunma/aerun/backend/internal/backupcrypto"
)

// fakeS3 is a minimal in-memory S3: bucket HEAD, PUT/GET/DELETE object,
// ListObjectsV2 with the prefix filter. Keys are the virtual-hosted path.
type fakeS3 struct {
	mu      sync.Mutex
	objects map[string][]byte
	failPut bool
}

func newFakeS3() *fakeS3 { return &fakeS3{objects: map[string][]byte{}} }

func (f *fakeS3) handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		key := strings.TrimPrefix(r.URL.Path, "/")
		switch r.Method {
		case http.MethodHead:
			if key == "" {
				w.WriteHeader(http.StatusOK)
				return
			}
			w.WriteHeader(http.StatusOK)
		case http.MethodPut:
			if f.failPut {
				w.WriteHeader(http.StatusInternalServerError)
				_, _ = w.Write([]byte("<Error><Code>InternalError</Code></Error>"))
				return
			}
			data, _ := io.ReadAll(r.Body)
			f.objects[key] = data
			w.WriteHeader(http.StatusOK)
		case http.MethodDelete:
			delete(f.objects, key)
			w.WriteHeader(http.StatusNoContent)
		case http.MethodGet:
			prefix := r.URL.Query().Get("prefix")
			var keys []string
			for k := range f.objects {
				if strings.HasPrefix(k, prefix) {
					keys = append(keys, k)
				}
			}
			sort.Strings(keys)
			var b strings.Builder
			b.WriteString(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">`)
			for _, k := range keys {
				fmt.Fprintf(&b, "<Contents><Key>%s</Key></Contents>", k)
			}
			b.WriteString("</ListBucketResult>")
			w.Header().Set("Content-Type", "application/xml")
			_, _ = w.Write([]byte(b.String()))
		default:
			w.WriteHeader(http.StatusMethodNotAllowed)
		}
	})
}

func (f *fakeS3) keys() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]string, 0, len(f.objects))
	for k := range f.objects {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// s3RewriteTransport rewrites virtual-hosted URLs
// (https://bucket.127.0.0.1:PORT/key) onto the fake server and strips
// the bucket label so the fake sees plain keys.
type s3RewriteTransport struct{}

func (t s3RewriteTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	host := req.URL.Host
	// bucket.<host> -> <host>, path unchanged.
	if i := strings.Index(host, "."); i >= 0 {
		req2 := req.Clone(req.Context())
		u := *req.URL
		u.Scheme = "http"
		u.Host = host[i+1:]
		req2.URL = &u
		req2.Host = u.Host
		return http.DefaultTransport.RoundTrip(req2)
	}
	return http.DefaultTransport.RoundTrip(req)
}

// setupCloudTest wires a test app, a fake S3 and the rewrite transport
// that maps virtual-hosted bucket URLs onto the fake. The returned
// endpoint ("127.0.0.1:PORT") is what destinations are configured with.
func setupCloudTest(t *testing.T) (ts *httptest.Server, fake *fakeS3, catalog, endpoint string, tokens map[string]string) {
	t.Helper()
	catalog = withBackupCatalog(t)
	app := newAerunTestApp(t)
	t.Cleanup(app.Cleanup)
	ts = newTestServer(t, app)
	t.Cleanup(ts.Close)
	tokens = seedIdentityFixtures(t, app)
	fake = newFakeS3()
	s3srv := httptest.NewServer(fake.handler())
	t.Cleanup(s3srv.Close)
	endpoint = strings.TrimPrefix(s3srv.URL, "http://")

	oldClient := cloudHTTPClient
	cloudHTTPClient = &http.Client{Transport: s3RewriteTransport{}, Timeout: 30 * time.Second}
	t.Cleanup(func() { cloudHTTPClient = oldClient })
	return ts, fake, catalog, endpoint, tokens
}

func cloudCall(t *testing.T, method, url, bodyJSON, token, idem string) (int, []byte) {
	t.Helper()
	status, respBody, _ := categoryCall(t, method, url, bodyJSON, token, idem)
	return status, respBody
}

func setCloudPassphrase(t *testing.T, ts *httptest.Server, token string) {
	t.Helper()
	status, body := cloudCall(t, http.MethodPatch, ts.URL+"/api/aerun/admin/backups/cloud/encryption",
		`{"passphrase":"test-passphrase-123"}`, token, "idem-cloud-pass-1")
	if status != http.StatusOK {
		t.Fatalf("set passphrase: want 200, got %d (%s)", status, body)
	}
}

func createS3Destination(t *testing.T, ts *httptest.Server, token, endpoint, bucket string, enabled bool) string {
	t.Helper()
	enabledJSON := "false"
	if enabled {
		enabledJSON = "true"
	}
	body := fmt.Sprintf(`{"provider":"r2","enabled":%s,"label":"test-r2","endpoint":%q,"bucket":%q,"prefix":"backups","region":"auto","access_key_id":"AKIDTEST","secret_access_key":"secretsecret"}`,
		enabledJSON, endpoint, bucket)
	status, respBody := cloudCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups/cloud", body, token, "idem-cloud-create-1")
	if status != http.StatusOK {
		t.Fatalf("create destination: want 200, got %d (%s)", status, respBody)
	}
	var out struct {
		Destination struct {
			ID string `json:"id"`
		} `json:"destination"`
	}
	if err := json.Unmarshal(respBody, &out); err != nil || out.Destination.ID == "" {
		t.Fatalf("create destination decode: %v (%s)", err, respBody)
	}
	if strings.Contains(string(respBody), "secretsecret") {
		t.Fatal("secret access key must never appear in the payload")
	}
	return out.Destination.ID
}

// waitCloudStatus polls a destination's last_status until it matches.
func waitCloudStatus(t *testing.T, ts *httptest.Server, token, destID, want string) {
	t.Helper()
	deadline := time.Now().Add(30 * time.Second)
	for time.Now().Before(deadline) {
		status, body := cloudCall(t, http.MethodGet, ts.URL+"/api/aerun/admin/backups/cloud", "", token, "")
		if status == http.StatusOK {
			var out struct {
				Destinations []struct {
					ID             string `json:"id"`
					LastStatus     string `json:"last_status"`
					LastBackupName string `json:"last_backup_name"`
				} `json:"destinations"`
			}
			if err := json.Unmarshal(body, &out); err == nil {
				for _, d := range out.Destinations {
					if d.ID == destID && d.LastStatus == want {
						return
					}
				}
			}
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatalf("destination %s never reached status %q", destID, want)
}

func waitCloudStatusForBackup(t *testing.T, ts *httptest.Server, token, destID, backupName string) {
	t.Helper()
	deadline := time.Now().Add(30 * time.Second)
	for time.Now().Before(deadline) {
		status, body := cloudCall(t, http.MethodGet, ts.URL+"/api/aerun/admin/backups/cloud", "", token, "")
		if status == http.StatusOK {
			var out struct {
				Destinations []struct {
					ID             string `json:"id"`
					LastStatus     string `json:"last_status"`
					LastBackupName string `json:"last_backup_name"`
				} `json:"destinations"`
			}
			if err := json.Unmarshal(body, &out); err == nil {
				for _, d := range out.Destinations {
					if d.ID == destID && d.LastStatus == cloudStatusOK && d.LastBackupName == backupName {
						return
					}
				}
			}
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatalf("destination %s never reported upload of %s", destID, backupName)
}

// TestCloudDestinationsGateAndCRUD covers: root-only on every cloud
// route, masked secrets on the wire, unsupported provider refused.
func TestCloudDestinationsGateAndCRUD(t *testing.T) {
	ts, _, _, endpoint, tokens := setupCloudTest(t)

	status, _ := cloudCall(t, http.MethodGet, ts.URL+"/api/aerun/admin/backups/cloud", "", "", "")
	if status != http.StatusUnauthorized {
		t.Fatalf("guest cloud list: want 401, got %d", status)
	}
	status, _ = cloudCall(t, http.MethodGet, ts.URL+"/api/aerun/admin/backups/cloud", "", tokens["player"], "")
	if status != http.StatusForbidden {
		t.Fatalf("player cloud list: want 403, got %d", status)
	}

	destID := createS3Destination(t, ts, tokens["root"], "http://"+endpoint, "aerun-test", true)

	status, body := cloudCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups/cloud",
		`{"provider":"dropbox","enabled":true}`, tokens["root"], "idem-cloud-bad-provider")
	if status != http.StatusBadRequest {
		t.Fatalf("unsupported provider: want 400, got %d (%s)", status, body)
	}
	status, _ = cloudCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups/cloud",
		`{"provider":"r2","endpoint":"http://x","bucket":"b"}`, tokens["player"], "idem-cloud-player-create")
	if status != http.StatusForbidden {
		t.Fatalf("player create: want 403, got %d", status)
	}

	status, body = cloudCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups/cloud/"+destID+"/test", `{}`, tokens["root"], "idem-cloud-test-1")
	if status != http.StatusOK {
		t.Fatalf("connection test: want 200, got %d (%s)", status, body)
	}
	missingID := createS3Destination(t, ts, tokens["root"], "http://127.0.0.1:1", "aerun-test", false)
	status, body = cloudCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups/cloud/"+missingID+"/test", `{}`, tokens["root"], "idem-cloud-test-2")
	if status != http.StatusBadRequest {
		t.Fatalf("dead endpoint test: want 400, got %d (%s)", status, body)
	}

	status, _ = cloudCall(t, http.MethodPatch, ts.URL+"/api/aerun/admin/backups/cloud/encryption",
		`{"passphrase":"short"}`, tokens["root"], "idem-cloud-pass-short")
	if status != http.StatusBadRequest {
		t.Fatalf("short passphrase: want 400, got %d", status)
	}
	setCloudPassphrase(t, ts, tokens["root"])
	status, body = cloudCall(t, http.MethodGet, ts.URL+"/api/aerun/admin/backups/cloud", "", tokens["root"], "")
	if status != http.StatusOK || strings.Contains(string(body), "test-passphrase-123") {
		t.Fatalf("passphrase must be masked on the wire: %d (%s)", status, body)
	}
}

// TestCloudUploadAfterBackup: a local backup fans out encrypted; a
// failing second destination does not block the first; the uploaded
// object decrypts to the manifest-verified archive.
func TestCloudUploadAfterBackup(t *testing.T) {
	ts, fake, catalog, endpoint, tokens := setupCloudTest(t)
	setCloudPassphrase(t, ts, tokens["root"])
	goodID := createS3Destination(t, ts, tokens["root"], "http://"+endpoint, "aerun-test", true)
	deadID := createS3Destination(t, ts, tokens["root"], "http://127.0.0.1:1", "aerun-dead", true)

	status, body := cloudCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups", `{}`, tokens["root"], "idem-cloud-create-backup")
	if status != http.StatusOK {
		t.Fatalf("create backup: want 200, got %d (%s)", status, body)
	}
	var created struct {
		Backup struct {
			Name string `json:"name"`
		} `json:"backup"`
	}
	if err := json.Unmarshal(body, &created); err != nil || created.Backup.Name == "" {
		t.Fatalf("create decode: %v (%s)", err, body)
	}
	name := created.Backup.Name

	waitCloudStatus(t, ts, tokens["root"], goodID, cloudStatusOK)
	waitCloudStatus(t, ts, tokens["root"], deadID, cloudStatusError)

	keyID := backupcrypto.KeyIDHex("test-passphrase-123")
	wantKey := "backups/" + strings.TrimSuffix(name, ".tgz") + ".k" + keyID + ".aerbenc"
	ciphertext, ok := fake.objects[wantKey]
	if !ok {
		t.Fatalf("fake S3 objects = %v, want %q", fake.keys(), wantKey)
	}
	var plain bytes.Buffer
	if _, err := backupcrypto.Decrypt(&plain, bytes.NewReader(ciphertext), "test-passphrase-123"); err != nil {
		t.Fatalf("decrypt uploaded archive: %v", err)
	}
	localBytes, err := os.ReadFile(filepath.Join(catalog, name))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(plain.Bytes(), localBytes) {
		t.Fatal("decrypted cloud archive must equal the local backup byte for byte")
	}
	des, _ := os.ReadDir(catalog)
	for _, de := range des {
		if strings.HasPrefix(de.Name(), ".cloud-upload-") {
			t.Fatalf("encrypted temp leaked: %s", de.Name())
		}
	}
}

// TestCloudDisabledDestinationSkipped: nothing sent, nothing recorded.
func TestCloudDisabledDestinationSkipped(t *testing.T) {
	ts, fake, _, endpoint, tokens := setupCloudTest(t)
	setCloudPassphrase(t, ts, tokens["root"])
	createS3Destination(t, ts, tokens["root"], "http://"+endpoint, "aerun-test", false)

	status, body := cloudCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups", `{}`, tokens["root"], "idem-cloud-disabled-backup")
	if status != http.StatusOK {
		t.Fatalf("create backup: want 200, got %d (%s)", status, body)
	}
	time.Sleep(1500 * time.Millisecond)
	if keys := fake.keys(); len(keys) != 0 {
		t.Fatalf("disabled destination must receive nothing, got %v", keys)
	}
}

// TestCloudFirstUploadEmptyBucketKeep7 is the P0 regression test: the
// first upload into an empty destination with the default retention
// (7) used to panic on names[keep:] and kill the whole backend from
// the dispatch goroutine. It must land cleanly with status ok.
func TestCloudFirstUploadEmptyBucketKeep7(t *testing.T) {
	ts, fake, _, endpoint, tokens := setupCloudTest(t)
	setCloudPassphrase(t, ts, tokens["root"])
	destID := createS3Destination(t, ts, tokens["root"], "http://"+endpoint, "aerun-test", true)

	status, body := cloudCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups", `{}`, tokens["root"], "idem-cloud-first-backup")
	if status != http.StatusOK {
		t.Fatalf("create backup: want 200, got %d (%s)", status, body)
	}
	waitCloudStatus(t, ts, tokens["root"], destID, cloudStatusOK)
	if keys := fake.keys(); len(keys) != 1 {
		t.Fatalf("first upload into empty bucket: want exactly 1 object, got %v", keys)
	}
	keys := fake.keys()
	if !strings.Contains(keys[0], ".k") || !strings.HasSuffix(keys[0], ".aerbenc") {
		t.Fatalf("object name must carry the key fingerprint, got %q", keys[0])
	}
}

// TestCloudDeleteReachesDisabledDestination: a local delete removes
// the cloud copy even from a DISABLED destination.
func TestCloudDeleteReachesDisabledDestination(t *testing.T) {
	ts, fake, _, endpoint, tokens := setupCloudTest(t)
	setCloudPassphrase(t, ts, tokens["root"])
	destID := createS3Destination(t, ts, tokens["root"], "http://"+endpoint, "aerun-test", true)

	status, body := cloudCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups", `{}`, tokens["root"], "idem-cloud-del-backup")
	if status != http.StatusOK {
		t.Fatalf("create backup: want 200, got %d (%s)", status, body)
	}
	var created struct {
		Backup struct {
			Name string `json:"name"`
		} `json:"backup"`
	}
	_ = json.Unmarshal(body, &created)
	name := created.Backup.Name
	waitCloudStatusForBackup(t, ts, tokens["root"], destID, name)
	if len(fake.keys()) != 1 {
		t.Fatalf("want 1 cloud object before disable, got %v", fake.keys())
	}

	status, body = cloudCall(t, http.MethodPatch, ts.URL+"/api/aerun/admin/backups/cloud/"+destID,
		`{"enabled":false}`, tokens["root"], "idem-cloud-disable-1")
	if status != http.StatusOK {
		t.Fatalf("disable destination: want 200, got %d (%s)", status, body)
	}
	status, body = cloudCall(t, http.MethodDelete, ts.URL+"/api/aerun/admin/backups/"+name, ``, tokens["root"], "idem-cloud-del-1")
	if status != http.StatusOK {
		t.Fatalf("local delete: want 200, got %d (%s)", status, body)
	}
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) && len(fake.keys()) != 0 {
		time.Sleep(100 * time.Millisecond)
	}
	if len(fake.keys()) != 0 {
		t.Fatalf("disabled destination must still lose its copy on local delete, keys=%v", fake.keys())
	}
}

// TestCloudRefreshTokenRotation: a provider that rotates the refresh
// token on refresh must surface the new token to the caller (which
// persists it), or the next refresh uses a dead token.
func TestCloudRefreshTokenRotation(t *testing.T) {
	var mu sync.Mutex
	seen := []string{}
	tokSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		mu.Lock()
		seen = append(seen, r.Form.Get("refresh_token"))
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"access_token":"at-1","refresh_token":"rt-2","expires_in":3600}`))
	}))
	defer tokSrv.Close()
	t.Setenv("AERUN_GOOGLE_TOKEN_URL", tokSrv.URL)

	d := cloudDestination{ID: "dest-rotate", Provider: cloudProviderGoogleDrive, ClientID: "cid", ClientSecret: "csec", RefreshToken: "rt-1"}
	tok, err := refreshOAuthToken(context.Background(), d)
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if tok.accessToken != "at-1" {
		t.Fatalf("access token = %q, want at-1", tok.accessToken)
	}
	if tok.rotatedRefresh != "rt-2" {
		t.Fatalf("rotated refresh = %q, want rt-2 surfaced for persistence", tok.rotatedRefresh)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(seen) != 1 || seen[0] != "rt-1" {
		t.Fatalf("token endpoint saw refresh tokens %v, want [rt-1]", seen)
	}
}

// TestCloudRetentionPrunePropagates: a retention-pruned local backup
// loses its cloud copy too (applyBackupRetention fans out deletes).
func TestCloudRetentionPrunePropagates(t *testing.T) {
	ts, fake, _, endpoint, tokens := setupCloudTest(t)
	setCloudPassphrase(t, ts, tokens["root"])
	destID := createS3Destination(t, ts, tokens["root"], "http://"+endpoint, "aerun-test", true)

	status, body := cloudCall(t, http.MethodPatch, ts.URL+"/api/aerun/admin/backups/settings",
		`{"retention_count":1}`, tokens["root"], "idem-cloud-prune-set")
	if status != http.StatusOK {
		t.Fatalf("set retention 1: want 200, got %d (%s)", status, body)
	}
	makeBackup := func(idem string) string {
		s, b := cloudCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups", `{}`, tokens["root"], idem)
		if s != http.StatusOK {
			t.Fatalf("create backup: want 200, got %d (%s)", s, b)
		}
		var out struct {
			Backup struct {
				Name string `json:"name"`
			} `json:"backup"`
		}
		_ = json.Unmarshal(b, &out)
		return out.Backup.Name
	}
	first := makeBackup("idem-cloud-prune-1")
	waitCloudStatusForBackup(t, ts, tokens["root"], destID, first)
	time.Sleep(1100 * time.Millisecond)
	second := makeBackup("idem-cloud-prune-2")
	waitCloudStatusForBackup(t, ts, tokens["root"], destID, second)

	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) && len(fake.keys()) != 1 {
		time.Sleep(100 * time.Millisecond)
	}
	keys := fake.keys()
	if len(keys) != 1 {
		t.Fatalf("cloud must hold exactly the newest copy after local prune, got %v", keys)
	}
	if strings.Contains(keys[0], strings.TrimSuffix(first, ".tgz")) {
		t.Fatalf("pruned backup %s must be gone from cloud, keys=%v", first, keys)
	}
	if !strings.Contains(keys[0], strings.TrimSuffix(second, ".tgz")) {
		t.Fatalf("newest backup %s must remain in cloud, keys=%v", second, keys)
	}
}

// TestCloudEndpointAndBucketValidation pins the P1-10 rules: https
// (loopback excepted), S3 bucket grammar, no private-IP endpoints.
func TestCloudEndpointAndBucketValidation(t *testing.T) {
	for _, ep := range []string{
		"https://123456789012.r2.cloudflarestorage.com",
		"https://s3.us-west-001.backblazeb2.com",
		"http://127.0.0.1:9000",
		"http://localhost:9000",
	} {
		if err := validateCloudEndpoint(ep); err != nil {
			t.Fatalf("endpoint %q must validate: %v", ep, err)
		}
	}
	for _, ep := range []string{
		"http://s3.example.com",
		"https://user:pass@s3.example.com",
		"https://s3.example.com/path",
		"https://s3.example.com/?x=1",
		"https://10.0.0.5",
		"https://192.168.1.20:9000",
		"https://172.16.0.9",
		"ftp://s3.example.com",
	} {
		if err := validateCloudEndpoint(ep); err == nil {
			t.Fatalf("endpoint %q must be refused", ep)
		}
	}
	for _, b := range []string{"aerun-backups", "a.b-c.1", "abc"} {
		if err := validateS3Bucket(b); err != nil {
			t.Fatalf("bucket %q must validate: %v", b, err)
		}
	}
	for _, b := range []string{"ab", "Aerun", "a/b", "a@evil.com", "1.2.3.4", "-abc", "abc-", "a..b", "a.-b", strings.Repeat("x", 64)} {
		if err := validateS3Bucket(b); err == nil {
			t.Fatalf("bucket %q must be refused", b)
		}
	}
}

// TestCloudRetentionAndLocalDelete: cloud keeps the local limit, and a
// local delete removes the cloud copy.
func TestCloudRetentionAndLocalDelete(t *testing.T) {
	ts, fake, _, endpoint, tokens := setupCloudTest(t)
	setCloudPassphrase(t, ts, tokens["root"])
	destID := createS3Destination(t, ts, tokens["root"], "http://"+endpoint, "aerun-test", true)

	status, body := cloudCall(t, http.MethodPatch, ts.URL+"/api/aerun/admin/backups/settings",
		`{"retention_count":2}`, tokens["root"], "idem-cloud-retention-set")
	if status != http.StatusOK {
		t.Fatalf("set retention: want 200, got %d (%s)", status, body)
	}

	makeBackup := func(idem string) string {
		s, b := cloudCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups", `{}`, tokens["root"], idem)
		if s != http.StatusOK {
			t.Fatalf("create backup: want 200, got %d (%s)", s, b)
		}
		var out struct {
			Backup struct {
				Name string `json:"name"`
			} `json:"backup"`
		}
		_ = json.Unmarshal(b, &out)
		return out.Backup.Name
	}
	first := makeBackup("idem-cloud-ret-1")
	waitCloudStatusForBackup(t, ts, tokens["root"], destID, first)
	time.Sleep(1100 * time.Millisecond)
	second := makeBackup("idem-cloud-ret-2")
	waitCloudStatusForBackup(t, ts, tokens["root"], destID, second)
	time.Sleep(1100 * time.Millisecond)
	third := makeBackup("idem-cloud-ret-3")
	waitCloudStatusForBackup(t, ts, tokens["root"], destID, third)

	keys := fake.keys()
	if len(keys) != 2 {
		t.Fatalf("cloud retention 2 must keep exactly 2 objects, got %v", keys)
	}
	for _, k := range keys {
		if strings.Contains(k, strings.TrimSuffix(first, ".tgz")) {
			t.Fatalf("oldest backup %s must be pruned in cloud, keys=%v", first, keys)
		}
	}

	status, _ = cloudCall(t, http.MethodDelete, ts.URL+"/api/aerun/admin/backups/"+third, ``, tokens["root"], "idem-cloud-delete-1")
	if status != http.StatusOK {
		t.Fatalf("local delete: want 200, got %d", status)
	}
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) && len(fake.keys()) != 1 {
		time.Sleep(100 * time.Millisecond)
	}
	if len(fake.keys()) != 1 {
		t.Fatalf("cloud copy of deleted backup must be gone, keys=%v", fake.keys())
	}
}
