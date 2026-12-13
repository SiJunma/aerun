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

	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/backupcrypto"
)

// fakeS3 is a minimal in-memory S3: bucket HEAD, PUT/GET/DELETE object,
// ListObjectsV2 with the prefix filter. Keys are the virtual-hosted path.
type fakeS3 struct {
	mu      sync.Mutex
	objects map[string][]byte
	failPut bool
	puts    int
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
			f.puts++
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

func (f *fakeS3) putCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.puts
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

// TestOurArchiveObjectNameRoundtrip: every name objectNameFor can
// produce must be recognised by isOurArchiveObjectName (retention,
// backfill and delete all key off it), and foreign/short-fingerprint
// names must not. Regression for the {8}-vs-16-char fingerprint
// pattern that made fingerprinted objects invisible.
func TestOurArchiveObjectNameRoundtrip(t *testing.T) {
	d := cloudDestination{Prefix: "backups"}
	name := "pb_data-backup-20261213-030000.tgz"
	for _, fp := range []string{
		backupcrypto.KeyIDHex("test-passphrase-123"),
		backupcrypto.LegacyKeyIDHex("test-passphrase-123"),
		"",
	} {
		obj := d.objectNameFor(name, fp)
		if !isOurArchiveObjectName(obj) {
			t.Fatalf("objectNameFor(fp=%q) = %q, not recognised as ours", fp, obj)
		}
	}
	if len(backupcrypto.KeyIDHex("test-passphrase-123")) != backupcrypto.KeyIDHexLen {
		t.Fatal("fingerprint length must match backupcrypto.KeyIDHexLen")
	}
	for _, foreign := range []string{
		"backups/pb_data-backup-20261213-030000.k0123abcd.aerbenc", // 8-char fp: never produced
		"backups/pb_data-backup-20261213-030000.tgz",
		"backups/other-20261213-030000.aerbenc",
		"backups/pb_data-backup-20261213-030000.k0123abcd0123abcg.aerbenc", // non-hex
		"pb_data-backup-20261213-030000.aerbenc.bak",
	} {
		if isOurArchiveObjectName(foreign) {
			t.Fatalf("foreign object %q must not match", foreign)
		}
	}
}

// TestCloudTestConnectionPersistsRefreshRotation: the test-connection
// path mints a token like the upload path, so a provider rotation
// during a test must be persisted -- the SECOND test must present the
// rotated token, not the dead original.
func TestCloudTestConnectionPersistsRefreshRotation(t *testing.T) {
	app := newAerunTestApp(t)
	t.Cleanup(app.Cleanup)
	ts := newTestServer(t, app)
	t.Cleanup(ts.Close)
	tokens := seedIdentityFixtures(t, app)

	var mu sync.Mutex
	seen := []string{}
	next := map[string]string{"rt-1": "rt-2", "rt-2": "rt-3"}
	tokSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		rt := r.Form.Get("refresh_token")
		mu.Lock()
		seen = append(seen, rt)
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"access_token":"at-x","refresh_token":%q,"expires_in":3600}`, next[rt])
	}))
	defer tokSrv.Close()
	driveSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"files":[]}`))
	}))
	defer driveSrv.Close()
	t.Setenv("AERUN_GOOGLE_TOKEN_URL", tokSrv.URL)
	t.Setenv("AERUN_GOOGLE_DRIVE_API_BASE", driveSrv.URL)

	status, body := cloudCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups/cloud",
		`{"provider":"google_drive","enabled":true,"label":"drive","client_id":"cid","client_secret":"csec","refresh_token":"rt-1"}`,
		tokens["root"], "idem-cloud-rotate-create")
	if status != http.StatusOK {
		t.Fatalf("create drive destination: want 200, got %d (%s)", status, body)
	}
	var out struct {
		Destination struct {
			ID string `json:"id"`
		} `json:"destination"`
	}
	if err := json.Unmarshal(body, &out); err != nil || out.Destination.ID == "" {
		t.Fatalf("create decode: %v (%s)", err, body)
	}
	destID := out.Destination.ID
	for i := 0; i < 2; i++ {
		status, body = cloudCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups/cloud/"+destID+"/test", `{}`, tokens["root"], "")
		if status != http.StatusOK {
			t.Fatalf("connection test %d: want 200, got %d (%s)", i, status, body)
		}
	}
	mu.Lock()
	got := append([]string(nil), seen...)
	mu.Unlock()
	if len(got) != 2 || got[0] != "rt-1" || got[1] != "rt-2" {
		t.Fatalf("token endpoint saw refresh tokens %v, want [rt-1 rt-2] (rotation persisted on test path)", got)
	}
	rec, err := app.FindRecordById(backupCloudDestinationsCollection, destID)
	if err != nil {
		t.Fatal(err)
	}
	if rec.GetString("refresh_token") != "rt-3" {
		t.Fatalf("stored refresh_token = %q, want rt-3 after second rotation", rec.GetString("refresh_token"))
	}
}

func strPtr(s string) *string { return &s }
func boolPtr(b bool) *bool    { return &b }

// TestCloudProviderSwitchClearsOAuthSecrets: google_drive <->>
// yandex_disk must clear the other provider's client secret, refresh
// token, pending OAuth state and folder locator IN THE DB (the
// oauth_state clear used to exist only in the struct), while new
// credentials supplied in the same form survive.
func TestCloudProviderSwitchClearsOAuthSecrets(t *testing.T) {
	app := newAerunTestApp(t)
	t.Cleanup(app.Cleanup)
	col, err := app.FindCollectionByNameOrId(backupCloudDestinationsCollection)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ from, to string }{
		{cloudProviderGoogleDrive, cloudProviderYandexDisk},
		{cloudProviderYandexDisk, cloudProviderGoogleDrive},
	} {
		d := cloudDestination{
			Provider: tc.from, Enabled: true, Label: "switch",
			ClientID: "old-id", ClientSecret: "old-secret",
			RefreshToken: "old-refresh", OAuthState: "pending-state",
			FolderID: "drive-folder", FolderPath: "yandex-folder",
		}
		rec := core.NewRecord(col)
		if err := saveCloudDestination(app, rec, &d); err != nil {
			t.Fatal(err)
		}
		_, loaded, err := findCloudDestination(app, rec.Id)
		if err != nil {
			t.Fatal(err)
		}
		form := &cloudDestinationForm{
			Provider: strPtr(tc.to), ClientID: strPtr("new-id"), ClientSecret: strPtr("new-secret"),
			// A form carrying the old provider's folder values across
			// the switch must not resurrect them.
			FolderID: strPtr("drive-folder"), FolderPath: strPtr("yandex-folder"),
		}
		applyCloudForm(loaded, form, false)
		if err := saveCloudDestination(app, rec, loaded); err != nil {
			t.Fatal(err)
		}
		_, after, err := findCloudDestination(app, rec.Id)
		if err != nil {
			t.Fatal(err)
		}
		if after.Provider != tc.to || after.ClientID != "new-id" || after.ClientSecret != "new-secret" {
			t.Fatalf("%s->%s: provider/client = %q/%q/%q, want %q/new-id/new-secret",
				tc.from, tc.to, after.Provider, after.ClientID, after.ClientSecret, tc.to)
		}
		if after.RefreshToken != "" || after.OAuthState != "" {
			t.Fatalf("%s->%s: other provider's secrets linger: refresh=%q state=%q",
				tc.from, tc.to, after.RefreshToken, after.OAuthState)
		}
		// The irrelevant folder locator is cleared even though the
		// form carried it; the relevant one supplied in the form wins.
		if tc.to == cloudProviderYandexDisk && (after.FolderID != "" || after.FolderPath != "yandex-folder") {
			t.Fatalf("%s->%s: folder_id=%q folder_path=%q, want \"\"/yandex-folder",
				tc.from, tc.to, after.FolderID, after.FolderPath)
		}
		if tc.to == cloudProviderGoogleDrive && (after.FolderPath != "" || after.FolderID != "drive-folder") {
			t.Fatalf("%s->%s: folder_id=%q folder_path=%q, want drive-folder/\"\"",
				tc.from, tc.to, after.FolderID, after.FolderPath)
		}
		// Explicit clear-refresh also persists both clears.
		after.RefreshToken = "rt-again"
		after.OAuthState = "state-again"
		if err := saveCloudDestination(app, rec, after); err != nil {
			t.Fatal(err)
		}
		applyCloudForm(after, &cloudDestinationForm{ClearRefreshToken: boolPtr(true)}, false)
		if err := saveCloudDestination(app, rec, after); err != nil {
			t.Fatal(err)
		}
		_, cleared, err := findCloudDestination(app, rec.Id)
		if err != nil {
			t.Fatal(err)
		}
		if cleared.RefreshToken != "" || cleared.OAuthState != "" {
			t.Fatalf("clear-refresh not persisted: refresh=%q state=%q", cleared.RefreshToken, cleared.OAuthState)
		}
	}
}

// TestCloudOAuthStateSingleUse: consumption clears+persists the state
// before any exchange, so a replay (even parallel) finds nothing; a
// wrong state does not consume the real one; an expired state is
// cleared on sight.
func TestCloudOAuthStateSingleUse(t *testing.T) {
	app := newAerunTestApp(t)
	t.Cleanup(app.Cleanup)
	col, err := app.FindCollectionByNameOrId(backupCloudDestinationsCollection)
	if err != nil {
		t.Fatal(err)
	}
	d := cloudDestination{Provider: cloudProviderGoogleDrive, ClientID: "cid", ClientSecret: "csec"}
	rec := core.NewRecord(col)
	if err := saveCloudDestination(app, rec, &d); err != nil {
		t.Fatal(err)
	}
	setState := func(state string, expires time.Time) {
		t.Helper()
		rec.Set("oauth_state", encodeOAuthState(cloudProviderGoogleDrive, state, expires))
		if err := app.Save(rec); err != nil {
			t.Fatal(err)
		}
	}
	storedState := func() string {
		t.Helper()
		fresh, err := app.FindRecordById(backupCloudDestinationsCollection, rec.Id)
		if err != nil {
			t.Fatal(err)
		}
		return fresh.GetString("oauth_state")
	}

	setState("state-abc", time.Now().Add(5*time.Minute))
	if _, err := consumeCloudOAuthState(app, cloudProviderGoogleDrive, "state-wrong"); err == nil {
		t.Fatal("wrong state must not consume")
	}
	if storedState() == "" {
		t.Fatal("wrong state must not clear the pending state")
	}
	target, err := consumeCloudOAuthState(app, cloudProviderGoogleDrive, "state-abc")
	if err != nil || target == nil || target.ID != rec.Id {
		t.Fatalf("first consume: target=%v err=%v", target, err)
	}
	if storedState() != "" {
		t.Fatal("consumed state must be cleared in the DB before exchange")
	}
	if _, err := consumeCloudOAuthState(app, cloudProviderGoogleDrive, "state-abc"); err == nil {
		t.Fatal("replayed state must fail")
	}

	// Parallel replay: exactly one winner.
	setState("state-parallel", time.Now().Add(5*time.Minute))
	var wg sync.WaitGroup
	var winsMu sync.Mutex
	wins := 0
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := consumeCloudOAuthState(app, cloudProviderGoogleDrive, "state-parallel"); err == nil {
				winsMu.Lock()
				wins++
				winsMu.Unlock()
			}
		}()
	}
	wg.Wait()
	if wins != 1 {
		t.Fatalf("parallel consume winners = %d, want exactly 1", wins)
	}

	setState("state-expired", time.Now().Add(-time.Minute))
	if _, err := consumeCloudOAuthState(app, cloudProviderGoogleDrive, "state-expired"); err == nil {
		t.Fatal("expired state must fail")
	}
	if storedState() != "" {
		t.Fatal("expired state must be cleared")
	}
}

// TestCloudYandexSizeEstimate: the 1 GiB precheck compares the
// ENCRYPTED size (plaintext + header/framing), so a plaintext just
// under the limit still refuses.
func TestCloudYandexSizeEstimate(t *testing.T) {
	if got := encryptedSizeEstimate(0); got != 89 {
		t.Fatalf("estimate(0) = %d, want 89 (49 header + 2 framed chunks)", got)
	}
	if got := encryptedSizeEstimate(1 << 20); got != (1<<20)+89 {
		t.Fatalf("estimate(1MiB) = %d, want %d", got, (1<<20)+89)
	}
	if got := encryptedSizeEstimate((1 << 20) + 1); got != (1<<20)+1+49+60 {
		t.Fatalf("estimate(1MiB+1) = %d, want %d", got, (1<<20)+1+49+60)
	}
	if _, tooLarge := yandexTooLarge(yandexDiskMaxBytes - 10); !tooLarge {
		t.Fatal("plaintext 10 bytes under 1 GiB encrypts over the limit and must refuse")
	}
	if _, tooLarge := yandexTooLarge(1024); tooLarge {
		t.Fatal("small archive must not refuse")
	}
}

// TestCloudDriveDedupeListErrorIsError: a failed dedupe list must
// abort the Drive upload, not read as "no copy yet".
func TestCloudDriveDedupeListErrorIsError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte("boom"))
	}))
	defer srv.Close()
	t.Setenv("AERUN_GOOGLE_DRIVE_API_BASE", srv.URL)
	d := cloudDestination{ID: "dest-drive", Provider: cloudProviderGoogleDrive}
	tok := &oauthToken{accessToken: "at", destinationID: d.ID}
	err := googleDriveUploader{}.upload(context.Background(), d,
		"pb_data-backup-20261213-120000.k0123456789abcdef.aerbenc", "/nonexistent", 123, tok)
	if err == nil || !strings.Contains(err.Error(), "dedupe") {
		t.Fatalf("dedupe list failure must abort upload, got %v", err)
	}
}

// TestCloudManualUploadIdempotencyAndWriteLock: the manual upload
// persists its idempotency claim+result (a same-key retry replays
// without a second PUT) and refuses while backupWriteLock is held.
func TestCloudManualUploadIdempotencyAndWriteLock(t *testing.T) {
	ts, fake, _, endpoint, tokens := setupCloudTest(t)
	setCloudPassphrase(t, ts, tokens["root"])
	destID := createS3Destination(t, ts, tokens["root"], "http://"+endpoint, "aerun-test", true)

	status, body := cloudCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups", `{}`, tokens["root"], "idem-cloud-manual-backup")
	if status != http.StatusOK {
		t.Fatalf("create backup: want 200, got %d (%s)", status, body)
	}
	var created struct {
		Backup struct {
			Name string `json:"name"`
		} `json:"backup"`
	}
	_ = json.Unmarshal(body, &created)
	waitCloudStatusForBackup(t, ts, tokens["root"], destID, created.Backup.Name)

	if !backupWriteLock.TryAcquire() {
		t.Fatal("backupWriteLock unexpectedly held")
	}
	status, body = cloudCall(t, http.MethodPost, ts.URL+"/api/aerun/admin/backups/cloud/"+destID+"/upload-latest",
		`{}`, tokens["root"], "idem-cloud-manual-locked")
	backupWriteLock.Release()
	if status != http.StatusConflict {
		t.Fatalf("manual upload during backup: want 409, got %d (%s)", status, body)
	}

	putsBefore := fake.putCount()
	url := ts.URL + "/api/aerun/admin/backups/cloud/" + destID + "/upload-latest"
	status, body, _ = categoryCall(t, http.MethodPost, url, `{}`, tokens["root"], "idem-cloud-manual-1")
	if status != http.StatusOK {
		t.Fatalf("manual upload: want 200, got %d (%s)", status, body)
	}
	status, body, hdr := categoryCall(t, http.MethodPost, url, `{}`, tokens["root"], "idem-cloud-manual-1")
	if status != http.StatusOK {
		t.Fatalf("manual upload replay: want 200, got %d (%s)", status, body)
	}
	if hdr.Get("Idempotency-Replayed") != "true" {
		t.Fatalf("second same-key manual upload must replay, headers=%v body=%s", hdr, body)
	}
	if got := fake.putCount() - putsBefore; got != 1 {
		t.Fatalf("manual upload PUTs = %d, want exactly 1 (replay must not re-upload)", got)
	}
}

// TestCloudLegacyFingerprintDeleteAndBackfill: copies named with the
// legacy pre-fix fingerprint count as present for backfill and are
// removed by a local delete.
func TestCloudLegacyFingerprintDeleteAndBackfill(t *testing.T) {
	ts, fake, _, endpoint, tokens := setupCloudTest(t)
	setCloudPassphrase(t, ts, tokens["root"])
	destID := createS3Destination(t, ts, tokens["root"], "http://"+endpoint, "aerun-test", true)
	legacyFP := backupcrypto.LegacyKeyIDHex("test-passphrase-123")
	if legacyFP == "" || legacyFP == backupcrypto.KeyIDHex("test-passphrase-123") {
		t.Fatalf("legacy fingerprint %q must differ from current", legacyFP)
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
	first := makeBackup("idem-cloud-legacy-1")
	waitCloudStatusForBackup(t, ts, tokens["root"], destID, first)

	// Swap the current-fingerprint copy for a legacy-named one, then a
	// second backup's backfill must recognise it as present.
	legacyKey := "backups/" + strings.TrimSuffix(first, ".tgz") + ".k" + legacyFP + ".aerbenc"
	fake.mu.Lock()
	for k := range fake.objects {
		delete(fake.objects, k)
	}
	fake.objects[legacyKey] = []byte("legacy-copy")
	fake.mu.Unlock()
	putsBefore := fake.putCount()

	time.Sleep(1100 * time.Millisecond)
	second := makeBackup("idem-cloud-legacy-2")
	waitCloudStatusForBackup(t, ts, tokens["root"], destID, second)
	keys := fake.keys()
	foundLegacy := false
	for _, k := range keys {
		if k == legacyKey {
			foundLegacy = true
		}
		if strings.Contains(k, strings.TrimSuffix(first, ".tgz")) && k != legacyKey {
			t.Fatalf("backfill re-uploaded %s despite legacy copy, keys=%v", first, keys)
		}
	}
	if !foundLegacy {
		t.Fatalf("legacy copy must survive backfill, keys=%v", keys)
	}
	if got := fake.putCount() - putsBefore; got != 1 {
		t.Fatalf("PUTs during second dispatch = %d, want 1 (only the new archive)", got)
	}

	// Local delete of the first backup removes the legacy copy too.
	status, body := cloudCall(t, http.MethodDelete, ts.URL+"/api/aerun/admin/backups/"+first, ``, tokens["root"], "idem-cloud-legacy-del")
	if status != http.StatusOK {
		t.Fatalf("local delete: want 200, got %d (%s)", status, body)
	}
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		gone := true
		for _, k := range fake.keys() {
			if k == legacyKey {
				gone = false
			}
		}
		if gone {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	for _, k := range fake.keys() {
		if k == legacyKey {
			t.Fatalf("legacy copy must be deleted with the local backup, keys=%v", fake.keys())
		}
	}
}
