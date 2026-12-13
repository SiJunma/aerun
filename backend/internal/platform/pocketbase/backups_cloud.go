package pocketbase

// Offsite backup destinations (PLAN_Admin_Backups.md phase 6).
// One row per destination in backup_cloud_destinations (migration
// 1799100000). Local backup stays primary; cloud is an encrypted
// second copy. Every archive is encrypted before leaving the VPS
// (internal/backupcrypto). S3-compatible providers (r2, s3, b2,
// wasabi) share one code path; Google Drive and Yandex Disk use
// their REST APIs with OAuth refresh tokens.

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/backupcrypto"
)

const backupCloudDestinationsCollection = "backup_cloud_destinations"

const (
	cloudProviderR2          = "r2"
	cloudProviderS3          = "s3"
	cloudProviderB2          = "b2"
	cloudProviderWasabi      = "wasabi"
	cloudProviderGoogleDrive = "google_drive"
	cloudProviderYandexDisk  = "yandex_disk"
)

var cloudProviders = map[string]bool{
	cloudProviderR2: true, cloudProviderS3: true, cloudProviderB2: true,
	cloudProviderWasabi: true, cloudProviderGoogleDrive: true, cloudProviderYandexDisk: true,
}

func cloudProviderIsS3(p string) bool {
	switch p {
	case cloudProviderR2, cloudProviderS3, cloudProviderB2, cloudProviderWasabi:
		return true
	}
	return false
}

func cloudDefaultEndpoint(p string) string {
	switch p {
	case cloudProviderR2:
		return "https://<ACCOUNT_ID>.r2.cloudflarestorage.com"
	case cloudProviderB2:
		return "https://s3.<region>.backblazeb2.com"
	case cloudProviderS3:
		return "https://s3.<region>.amazonaws.com"
	case cloudProviderWasabi:
		return "https://s3.<region>.wasabisys.com"
	}
	return ""
}

func cloudDefaultRegion(p string) string {
	switch p {
	case "r2":
		return "auto"
	case "s3":
		return "us-east-1"
	case "b2":
		return "us-west-001"
	case "wasabi":
		return "us-east-1"
	}
	return ""
}

func cloudConsoleURL(d cloudDestination) string {
	switch d.Provider {
	case cloudProviderR2:
		return "https://dash.cloudflare.com/?to=/:account/r2"
	case cloudProviderB2:
		return "https://www.backblaze.com/b2/cloud-storage-buckets"
	case cloudProviderS3:
		return "https://s3.console.aws.amazon.com/s3/home"
	case cloudProviderWasabi:
		return "https://console.wasabi.com/"
	case cloudProviderGoogleDrive:
		return "https://drive.google.com/drive/my-drive"
	case cloudProviderYandexDisk:
		return "https://disk.yandex.ru/"
	}
	return ""
}

const (
	googleDriveScope   = "https://www.googleapis.com/auth/drive.file"
	yandexDiskScope    = "cloud_api:disk.write"
	yandexDiskMaxBytes = int64(1) << 30
	defaultYandexPath  = "aerun-backups"
	encryptedSuffix    = ".aerbenc"
	cloudStatusOK      = "ok"
	cloudStatusError   = "error"
	cloudStatusPending = "pending"
)

var errCloudNotFound = errors.New("cloud destination not found")

// cloudDestination is one stored destination row, secrets included --
// server-side only; payload() never ships them.
type cloudDestination struct {
	ID              string
	Provider        string
	Enabled         bool
	Label           string
	Endpoint        string
	Bucket          string
	Prefix          string
	Region          string
	AccessKeyID     string
	SecretAccessKey string
	ClientID        string
	ClientSecret    string
	RefreshToken    string
	OAuthState      string
	FolderID        string
	FolderPath      string
	LastStatus      string
	LastError       string
	LastAttemptAt   string
	LastSuccessAt   string
	LastBackupName  string
	LastSizeBytes   int64
}

func cloudDestinationFromRecord(rec *core.Record) cloudDestination {
	return cloudDestination{
		ID:              rec.Id,
		Provider:        rec.GetString("provider"),
		Enabled:         rec.GetBool("enabled"),
		Label:           rec.GetString("label"),
		Endpoint:        rec.GetString("endpoint"),
		Bucket:          rec.GetString("bucket"),
		Prefix:          rec.GetString("prefix"),
		Region:          rec.GetString("region"),
		AccessKeyID:     rec.GetString("access_key_id"),
		SecretAccessKey: rec.GetString("secret_access_key"),
		ClientID:        rec.GetString("client_id"),
		ClientSecret:    rec.GetString("client_secret"),
		RefreshToken:    rec.GetString("refresh_token"),
		OAuthState:      rec.GetString("oauth_state"),
		FolderID:        rec.GetString("folder_id"),
		FolderPath:      rec.GetString("folder_path"),
		LastStatus:      rec.GetString("last_status"),
		LastError:       rec.GetString("last_error"),
		LastAttemptAt:   rec.GetString("last_attempt_at"),
		LastSuccessAt:   rec.GetString("last_success_at"),
		LastBackupName:  rec.GetString("last_backup_name"),
		LastSizeBytes:   int64(rec.GetFloat("last_size_bytes")),
	}
}

func (d cloudDestination) payload() map[string]any {
	return map[string]any{
		"id":                       d.ID,
		"provider":                 d.Provider,
		"enabled":                  d.Enabled,
		"label":                    d.Label,
		"endpoint":                 d.Endpoint,
		"bucket":                   d.Bucket,
		"prefix":                   d.Prefix,
		"region":                   d.Region,
		"folder_id":                d.FolderID,
		"folder_path":              d.FolderPath,
		"console_url":              cloudConsoleURL(d),
		"has_access_key_id":        d.AccessKeyID != "",
		"access_key_id_masked":     maskSecret(d.AccessKeyID),
		"has_secret_access_key":    d.SecretAccessKey != "",
		"secret_access_key_masked": maskSecret(d.SecretAccessKey),
		"client_id":                d.ClientID,
		"has_client_secret":        d.ClientSecret != "",
		"has_refresh_token":        d.RefreshToken != "",
		"last_status":              d.LastStatus,
		"last_error":               d.LastError,
		"last_attempt_at":          d.LastAttemptAt,
		"last_success_at":          d.LastSuccessAt,
		"last_backup_name":         d.LastBackupName,
		"last_size_bytes":          d.LastSizeBytes,
	}
}

func listCloudDestinations(app core.App) ([]cloudDestination, error) {
	records, err := app.FindAllRecords(backupCloudDestinationsCollection)
	if err != nil {
		return nil, err
	}
	out := make([]cloudDestination, 0, len(records))
	for _, rec := range records {
		out = append(out, cloudDestinationFromRecord(rec))
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}

func findCloudDestination(app core.App, id string) (*core.Record, *cloudDestination, error) {
	rec, err := app.FindRecordById(backupCloudDestinationsCollection, id)
	if err != nil || rec == nil {
		return nil, nil, errCloudNotFound
	}
	d := cloudDestinationFromRecord(rec)
	return rec, &d, nil
}

func backupCloudPassphrase(app core.App) string {
	rec, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || rec == nil {
		return ""
	}
	return strings.TrimSpace(rec.GetString("backup_cloud_encryption_passphrase"))
}

func (d cloudDestination) objectName(backupName string) string {
	enc := strings.TrimSuffix(backupName, ".tgz") + encryptedSuffix
	if p := strings.Trim(d.Prefix, "/"); p != "" {
		return p + "/" + enc
	}
	return enc
}

var cloudHTTPClient = &http.Client{Timeout: 10 * time.Minute}

// providerBaseURL resolves the non-S3 API root; tests point these at
// httptest servers through the AERUN_* overrides.
func providerBaseURL(provider string) string {
	switch provider {
	case cloudProviderGoogleDrive:
		if v := strings.TrimSpace(os.Getenv("AERUN_GOOGLE_DRIVE_API_BASE")); v != "" {
			return strings.TrimRight(v, "/")
		}
		return "https://www.googleapis.com"
	case cloudProviderYandexDisk:
		if v := strings.TrimSpace(os.Getenv("AERUN_YANDEX_DISK_API_BASE")); v != "" {
			return strings.TrimRight(v, "/")
		}
		return "https://cloud-api.yandex.net"
	}
	return ""
}

func tokenURL(provider string) string {
	switch provider {
	case cloudProviderGoogleDrive:
		if v := strings.TrimSpace(os.Getenv("AERUN_GOOGLE_TOKEN_URL")); v != "" {
			return v
		}
		return "https://oauth2.googleapis.com/token"
	case cloudProviderYandexDisk:
		if v := strings.TrimSpace(os.Getenv("AERUN_YANDEX_TOKEN_URL")); v != "" {
			return v
		}
		return "https://oauth.yandex.ru/token"
	}
	return ""
}

func authURL(provider string) string {
	switch provider {
	case cloudProviderGoogleDrive:
		return "https://accounts.google.com/o/oauth2/v2/auth"
	case cloudProviderYandexDisk:
		return "https://oauth.yandex.ru/authorize"
	}
	return ""
}

func oauthScope(provider string) string {
	if provider == cloudProviderGoogleDrive {
		return googleDriveScope
	}
	return yandexDiskScope
}

func cloudErrorSnippet(body []byte) string {
	s := strings.TrimSpace(string(body))
	if len(s) > 300 {
		s = s[:300]
	}
	return s
}

// oauthToken is a short-lived access token minted from the refresh token.
type oauthToken struct{ accessToken string }

func refreshOAuthToken(ctx context.Context, d cloudDestination) (*oauthToken, error) {
	if strings.TrimSpace(d.RefreshToken) == "" {
		return nil, errors.New("cloud: OAuth is not connected yet (no refresh token)")
	}
	form := url.Values{
		"grant_type":    {"refresh_token"},
		"refresh_token": {d.RefreshToken},
		"client_id":     {d.ClientID},
		"client_secret": {d.ClientSecret},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, tokenURL(d.Provider), strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := cloudHTTPClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("cloud: token refresh: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("cloud: token refresh failed (HTTP %d): %s", resp.StatusCode, cloudErrorSnippet(body))
	}
	var tok struct {
		AccessToken string `json:"access_token"`
	}
	if err := json.Unmarshal(body, &tok); err != nil || tok.AccessToken == "" {
		return nil, errors.New("cloud: token refresh returned no access token")
	}
	return &oauthToken{accessToken: tok.AccessToken}, nil
}

func exchangeOAuthCode(ctx context.Context, d cloudDestination, code, redirectURI string) (string, error) {
	form := url.Values{
		"grant_type":    {"authorization_code"},
		"code":          {code},
		"redirect_uri":  {redirectURI},
		"client_id":     {d.ClientID},
		"client_secret": {d.ClientSecret},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, tokenURL(d.Provider), strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := cloudHTTPClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("cloud: token exchange: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("cloud: token exchange failed (HTTP %d): %s", resp.StatusCode, cloudErrorSnippet(body))
	}
	var tok struct {
		RefreshToken string `json:"refresh_token"`
	}
	if err := json.Unmarshal(body, &tok); err != nil {
		return "", err
	}
	if tok.RefreshToken == "" {
		return "", errors.New("cloud: provider returned no refresh token (consent again granting offline access)")
	}
	return tok.RefreshToken, nil
}

// ── S3-compatible path (SigV4, hand-rolled) ────────────────────────────
// Virtual-hosted style: https://<bucket>.<host>/<key>

type s3Uploader struct{}

func s3EndpointURL(d cloudDestination) (*url.URL, error) {
	ep := strings.TrimSpace(d.Endpoint)
	if ep == "" {
		return nil, errors.New("cloud: S3 endpoint is empty")
	}
	if !strings.Contains(ep, "://") {
		ep = "https://" + ep
	}
	u, err := url.Parse(ep)
	if err != nil || u.Host == "" {
		return nil, fmt.Errorf("cloud: invalid S3 endpoint %q", d.Endpoint)
	}
	return u, nil
}

func s3ObjectURL(d cloudDestination, key string) (string, error) {
	u, err := s3EndpointURL(d)
	if err != nil {
		return "", err
	}
	parts := strings.Split(key, "/")
	for i, p := range parts {
		parts[i] = url.PathEscape(p)
	}
	return u.Scheme + "://" + d.Bucket + "." + u.Host + "/" + strings.Join(parts, "/"), nil
}

func hmacSHA256(key, data []byte) []byte {
	h := hmac.New(sha256.New, key)
	h.Write(data)
	return h.Sum(nil)
}

const emptyPayloadHashValue = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

func signS3Request(req *http.Request, d cloudDestination, payloadHash string, now time.Time) {
	region := strings.TrimSpace(d.Region)
	if region == "" {
		region = cloudDefaultRegion(d.Provider)
	}
	now = now.UTC()
	amzDate := now.Format("20060102T150405Z")
	dateStamp := now.Format("20060102")
	req.Header.Set("X-Amz-Date", amzDate)
	req.Header.Set("X-Amz-Content-Sha256", payloadHash)
	signedHeaders := "host;x-amz-content-sha256;x-amz-date"
	canonicalHeaders := "host:" + req.URL.Host + "\n" +
		"x-amz-content-sha256:" + payloadHash + "\n" +
		"x-amz-date:" + amzDate + "\n"
	canonicalURI := req.URL.EscapedPath()
	if canonicalURI == "" {
		canonicalURI = "/"
	}
	canonicalRequest := strings.Join([]string{
		req.Method, canonicalURI, req.URL.RawQuery, canonicalHeaders, signedHeaders, payloadHash,
	}, "\n")
	scope := dateStamp + "/" + region + "/s3/aws4_request"
	sum := sha256.Sum256([]byte(canonicalRequest))
	stringToSign := "AWS4-HMAC-SHA256\n" + amzDate + "\n" + scope + "\n" + hex.EncodeToString(sum[:])
	kDate := hmacSHA256([]byte("AWS4"+d.SecretAccessKey), []byte(dateStamp))
	kRegion := hmacSHA256(kDate, []byte(region))
	kService := hmacSHA256(kRegion, []byte("s3"))
	kSigning := hmacSHA256(kService, []byte("aws4_request"))
	signature := hex.EncodeToString(hmacSHA256(kSigning, []byte(stringToSign)))
	req.Header.Set("Authorization",
		"AWS4-HMAC-SHA256 Credential="+d.AccessKeyID+"/"+scope+
			", SignedHeaders="+signedHeaders+", Signature="+signature)
}

func s3Do(ctx context.Context, d cloudDestination, method, rawURL string, body io.Reader, payloadHash string) (*http.Response, []byte, error) {
	req, err := http.NewRequestWithContext(ctx, method, rawURL, body)
	if err != nil {
		return nil, nil, err
	}
	signS3Request(req, d, payloadHash, time.Now())
	resp, err := cloudHTTPClient.Do(req)
	if err != nil {
		host := rawURL
		if u, uerr := url.Parse(rawURL); uerr == nil {
			host = u.Host
		}
		return nil, nil, fmt.Errorf("cloud: %s %s: %w", method, host, err)
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	return resp, data, nil
}

func (s3Uploader) test(ctx context.Context, d cloudDestination) error {
	if strings.TrimSpace(d.AccessKeyID) == "" || strings.TrimSpace(d.SecretAccessKey) == "" {
		return errors.New("cloud: access key id and secret access key are required")
	}
	if strings.TrimSpace(d.Bucket) == "" {
		return errors.New("cloud: bucket is required")
	}
	u, err := s3EndpointURL(d)
	if err != nil {
		return err
	}
	bucketURL := u.Scheme + "://" + d.Bucket + "." + u.Host + "/"
	resp, body, err := s3Do(ctx, d, http.MethodHead, bucketURL, nil, emptyPayloadHashValue)
	if err != nil {
		return err
	}
	if resp.StatusCode == http.StatusOK {
		return nil
	}
	if resp.StatusCode == http.StatusForbidden {
		return errors.New("cloud: bucket exists but the credentials cannot access it (HTTP 403)")
	}
	return fmt.Errorf("cloud: S3 test failed (HTTP %d): %s", resp.StatusCode, cloudErrorSnippet(body))
}

func (s3Uploader) upload(ctx context.Context, d cloudDestination, objectName, path string, size int64, _ *oauthToken) error {
	rawURL, err := s3ObjectURL(d, objectName)
	if err != nil {
		return err
	}
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	hash := sha256.New()
	if _, err := io.Copy(hash, f); err != nil {
		return fmt.Errorf("cloud: hash encrypted archive: %w", err)
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return err
	}
	payloadHash := hex.EncodeToString(hash.Sum(nil))
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, rawURL, f)
	if err != nil {
		return err
	}
	req.ContentLength = size
	signS3Request(req, d, payloadHash, time.Now())
	resp, err := cloudHTTPClient.Do(req)
	if err != nil {
		return fmt.Errorf("cloud: S3 upload: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("cloud: S3 upload failed (HTTP %d): %s", resp.StatusCode, cloudErrorSnippet(body))
	}
	return nil
}

type s3ListResult struct {
	XMLName          xml.Name `xml:"ListBucketResult"`
	IsTruncated      bool     `xml:"IsTruncated"`
	NextContinuation string   `xml:"NextContinuationToken"`
	Contents         []struct {
		Key string `xml:"Key"`
	} `xml:"Contents"`
}

func (s3Uploader) list(ctx context.Context, d cloudDestination, _ *oauthToken) ([]string, error) {
	u, err := s3EndpointURL(d)
	if err != nil {
		return nil, err
	}
	base := u.Scheme + "://" + d.Bucket + "." + u.Host + "/"
	var names []string
	token := ""
	for page := 0; page < 20; page++ {
		q := url.Values{"list-type": {"2"}}
		if p := strings.Trim(d.Prefix, "/"); p != "" {
			q.Set("prefix", p+"/")
		}
		if token != "" {
			q.Set("continuation-token", token)
		}
		resp, body, err := s3Do(ctx, d, http.MethodGet, base+"?"+q.Encode(), nil, emptyPayloadHashValue)
		if err != nil {
			return nil, err
		}
		if resp.StatusCode != http.StatusOK {
			return nil, fmt.Errorf("cloud: S3 list failed (HTTP %d): %s", resp.StatusCode, cloudErrorSnippet(body))
		}
		var lr s3ListResult
		if err := xml.Unmarshal(body, &lr); err != nil {
			return nil, fmt.Errorf("cloud: S3 list response unreadable: %w", err)
		}
		for _, c := range lr.Contents {
			baseName := c.Key[strings.LastIndex(c.Key, "/")+1:]
			if strings.HasSuffix(baseName, encryptedSuffix) {
				names = append(names, c.Key)
			}
		}
		if !lr.IsTruncated || lr.NextContinuation == "" {
			break
		}
		token = lr.NextContinuation
	}
	sort.Sort(sort.Reverse(sort.StringSlice(names)))
	return names, nil
}

func (s3Uploader) remove(ctx context.Context, d cloudDestination, objectName string, _ *oauthToken) error {
	rawURL, err := s3ObjectURL(d, objectName)
	if err != nil {
		return err
	}
	resp, body, err := s3Do(ctx, d, http.MethodDelete, rawURL, nil, emptyPayloadHashValue)
	if err != nil {
		return err
	}
	if resp.StatusCode == http.StatusNotFound || (resp.StatusCode >= 200 && resp.StatusCode < 300) {
		return nil
	}
	return fmt.Errorf("cloud: S3 delete failed (HTTP %d): %s", resp.StatusCode, cloudErrorSnippet(body))
}

// ── Google Drive (resumable upload, drive.file scope) ──────────────────

type googleDriveUploader struct{}

func driveRequest(ctx context.Context, tok *oauthToken, method, rawURL string, body io.Reader) (*http.Response, []byte, error) {
	req, err := http.NewRequestWithContext(ctx, method, rawURL, body)
	if err != nil {
		return nil, nil, err
	}
	req.Header.Set("Authorization", "Bearer "+tok.accessToken)
	resp, err := cloudHTTPClient.Do(req)
	if err != nil {
		return nil, nil, fmt.Errorf("cloud: Drive %s: %w", method, err)
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	return resp, data, nil
}

func (googleDriveUploader) test(ctx context.Context, d cloudDestination) error {
	tok, err := refreshOAuthToken(ctx, d)
	if err != nil {
		return err
	}
	_, err = googleDriveList(ctx, d, tok)
	return err
}

func (googleDriveUploader) upload(ctx context.Context, d cloudDestination, objectName, path string, size int64, tok *oauthToken) error {
	if tok == nil {
		var err error
		if tok, err = refreshOAuthToken(ctx, d); err != nil {
			return err
		}
	}
	meta := map[string]any{"name": filepathBase(objectName)}
	if strings.TrimSpace(d.FolderID) != "" {
		meta["parents"] = []string{strings.TrimSpace(d.FolderID)}
	}
	metaJSON, _ := json.Marshal(meta)
	initURL := providerBaseURL(d.Provider) + "/upload/drive/v3/files?uploadType=resumable"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, initURL, strings.NewReader(string(metaJSON)))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+tok.accessToken)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Upload-Content-Type", "application/octet-stream")
	req.Header.Set("X-Upload-Content-Length", fmt.Sprint(size))
	resp, err := cloudHTTPClient.Do(req)
	if err != nil {
		return fmt.Errorf("cloud: Drive upload init: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		return fmt.Errorf("cloud: Drive upload init failed (HTTP %d): %s", resp.StatusCode, cloudErrorSnippet(body))
	}
	sessionURL := resp.Header.Get("Location")
	if sessionURL == "" {
		return errors.New("cloud: Drive upload init returned no session URL")
	}
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	putReq, err := http.NewRequestWithContext(ctx, http.MethodPut, sessionURL, f)
	if err != nil {
		return err
	}
	putReq.ContentLength = size
	putReq.Header.Set("Content-Type", "application/octet-stream")
	putResp, err := cloudHTTPClient.Do(putReq)
	if err != nil {
		return fmt.Errorf("cloud: Drive upload: %w", err)
	}
	defer putResp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(putResp.Body, 1<<20))
	if putResp.StatusCode < 200 || putResp.StatusCode >= 300 {
		return fmt.Errorf("cloud: Drive upload failed (HTTP %d): %s", putResp.StatusCode, cloudErrorSnippet(body))
	}
	return nil
}

func googleDriveList(ctx context.Context, d cloudDestination, tok *oauthToken) ([]cloudObject, error) {
	q := "name contains '.aerbenc'"
	if fid := strings.TrimSpace(d.FolderID); fid != "" {
		q = "'" + fid + "' in parents and " + q
	}
	u := providerBaseURL(d.Provider) + "/drive/v3/files?fields=files(id,name,modifiedTime)&pageSize=1000&q=" + url.QueryEscape(q)
	resp, body, err := driveRequest(ctx, tok, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("cloud: Drive list failed (HTTP %d): %s", resp.StatusCode, cloudErrorSnippet(body))
	}
	var out struct {
		Files []struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		} `json:"files"`
	}
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, fmt.Errorf("cloud: Drive list unreadable: %w", err)
	}
	objs := make([]cloudObject, 0, len(out.Files))
	for _, f := range out.Files {
		objs = append(objs, cloudObject{id: f.ID, name: f.Name})
	}
	sort.Slice(objs, func(i, j int) bool { return objs[i].name > objs[j].name })
	return objs, nil
}

func (googleDriveUploader) listNames(ctx context.Context, d cloudDestination, tok *oauthToken) ([]string, error) {
	objs, err := googleDriveList(ctx, d, tok)
	if err != nil {
		return nil, err
	}
	names := make([]string, len(objs))
	for i, o := range objs {
		names[i] = o.name
	}
	return names, nil
}

func (googleDriveUploader) findByName(ctx context.Context, d cloudDestination, tok *oauthToken, name string) (string, bool) {
	objs, err := googleDriveList(ctx, d, tok)
	if err != nil {
		return "", false
	}
	for _, o := range objs {
		if o.name == name {
			return o.id, true
		}
	}
	return "", false
}

func (googleDriveUploader) remove(ctx context.Context, d cloudDestination, objectName string, tok *oauthToken) error {
	if tok == nil {
		var err error
		if tok, err = refreshOAuthToken(ctx, d); err != nil {
			return err
		}
	}
	id, ok := googleDriveUploader{}.findByName(ctx, d, tok, filepathBase(objectName))
	if !ok {
		return nil
	}
	u := providerBaseURL(d.Provider) + "/drive/v3/files/" + url.PathEscape(id)
	resp, body, err := driveRequest(ctx, tok, http.MethodDelete, u, nil)
	if err != nil {
		return err
	}
	if resp.StatusCode == http.StatusNotFound || (resp.StatusCode >= 200 && resp.StatusCode < 300) {
		return nil
	}
	return fmt.Errorf("cloud: Drive delete failed (HTTP %d): %s", resp.StatusCode, cloudErrorSnippet(body))
}

func filepathBase(p string) string {
	if i := strings.LastIndex(p, "/"); i >= 0 {
		return p[i+1:]
	}
	return p
}

// cloudObject pairs a provider-native id with its display name (Drive
// needs the id to delete; the others delete by name).
type cloudObject struct {
	id   string
	name string
}

// ── Yandex Disk (REST API only -- WebDAV needs a paid plan) ─────────────

type yandexUploader struct{}

func yandexFolder(d cloudDestination) string {
	p := strings.Trim(strings.TrimSpace(d.FolderPath), "/")
	if p == "" {
		p = defaultYandexPath
	}
	return p
}

func yandexRequest(ctx context.Context, tok *oauthToken, method, rawURL string, body io.Reader) (*http.Response, []byte, error) {
	req, err := http.NewRequestWithContext(ctx, method, rawURL, body)
	if err != nil {
		return nil, nil, err
	}
	if tok != nil {
		req.Header.Set("Authorization", "OAuth "+tok.accessToken)
	}
	resp, err := cloudHTTPClient.Do(req)
	if err != nil {
		return nil, nil, fmt.Errorf("cloud: Yandex %s: %w", method, err)
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	return resp, data, nil
}

func yandexEnsureFolder(ctx context.Context, d cloudDestination, tok *oauthToken) error {
	path := yandexFolder(d)
	u := providerBaseURL(d.Provider) + "/v1/disk/resources?path=" + url.QueryEscape(path)
	resp, _, err := yandexRequest(ctx, tok, http.MethodGet, u, nil)
	if err != nil {
		return err
	}
	if resp.StatusCode == http.StatusOK {
		return nil
	}
	if resp.StatusCode == http.StatusNotFound {
		putResp, body, err := yandexRequest(ctx, tok, http.MethodPut, u, nil)
		if err != nil {
			return err
		}
		if putResp.StatusCode >= 200 && putResp.StatusCode < 300 {
			return nil
		}
		return fmt.Errorf("cloud: Yandex folder create failed (HTTP %d): %s", putResp.StatusCode, cloudErrorSnippet(body))
	}
	return fmt.Errorf("cloud: Yandex disk check failed (HTTP %d)", resp.StatusCode)
}

func (yandexUploader) test(ctx context.Context, d cloudDestination) error {
	tok, err := refreshOAuthToken(ctx, d)
	if err != nil {
		return err
	}
	return yandexEnsureFolder(ctx, d, tok)
}

func (yandexUploader) upload(ctx context.Context, d cloudDestination, objectName, path string, size int64, tok *oauthToken) error {
	if size > yandexDiskMaxBytes {
		return fmt.Errorf("cloud: Yandex Disk free upload limit is 1 GiB, archive is %d bytes", size)
	}
	if tok == nil {
		var err error
		if tok, err = refreshOAuthToken(ctx, d); err != nil {
			return err
		}
	}
	if err := yandexEnsureFolder(ctx, d, tok); err != nil {
		return err
	}
	remotePath := "disk:/" + yandexFolder(d) + "/" + filepathBase(objectName)
	linkURL := providerBaseURL(d.Provider) + "/v1/disk/resources/upload?path=" + url.QueryEscape(remotePath) + "&overwrite=true"
	resp, body, err := yandexRequest(ctx, tok, http.MethodGet, linkURL, nil)
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("cloud: Yandex upload link failed (HTTP %d): %s", resp.StatusCode, cloudErrorSnippet(body))
	}
	var link struct {
		Href string `json:"href"`
	}
	if err := json.Unmarshal(body, &link); err != nil || link.Href == "" {
		return errors.New("cloud: Yandex upload link response unreadable")
	}
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	putReq, err := http.NewRequestWithContext(ctx, http.MethodPut, link.Href, f)
	if err != nil {
		return err
	}
	putReq.ContentLength = size
	putResp, err := cloudHTTPClient.Do(putReq)
	if err != nil {
		return fmt.Errorf("cloud: Yandex upload: %w", err)
	}
	defer putResp.Body.Close()
	putBody, _ := io.ReadAll(io.LimitReader(putResp.Body, 1<<20))
	if putResp.StatusCode < 200 || putResp.StatusCode >= 300 {
		return fmt.Errorf("cloud: Yandex upload failed (HTTP %d): %s", putResp.StatusCode, cloudErrorSnippet(putBody))
	}
	return nil
}

func yandexList(ctx context.Context, d cloudDestination, tok *oauthToken) ([]cloudObject, error) {
	u := providerBaseURL(d.Provider) + "/v1/disk/resources?path=" + url.QueryEscape(yandexFolder(d)) + "&limit=1000"
	resp, body, err := yandexRequest(ctx, tok, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode == http.StatusNotFound {
		return nil, nil
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("cloud: Yandex list failed (HTTP %d): %s", resp.StatusCode, cloudErrorSnippet(body))
	}
	var out struct {
		Embedded struct {
			Items []struct {
				Name string `json:"name"`
				Path string `json:"path"`
			} `json:"items"`
		} `json:"_embedded"`
	}
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, fmt.Errorf("cloud: Yandex list unreadable: %w", err)
	}
	objs := make([]cloudObject, 0, len(out.Embedded.Items))
	for _, it := range out.Embedded.Items {
		if strings.HasSuffix(it.Name, encryptedSuffix) {
			objs = append(objs, cloudObject{id: it.Path, name: it.Name})
		}
	}
	sort.Slice(objs, func(i, j int) bool { return objs[i].name > objs[j].name })
	return objs, nil
}

func (yandexUploader) remove(ctx context.Context, d cloudDestination, objectName string, tok *oauthToken) error {
	if tok == nil {
		var err error
		if tok, err = refreshOAuthToken(ctx, d); err != nil {
			return err
		}
	}
	remotePath := "disk:/" + yandexFolder(d) + "/" + filepathBase(objectName)
	u := providerBaseURL(d.Provider) + "/v1/disk/resources?path=" + url.QueryEscape(remotePath)
	resp, body, err := yandexRequest(ctx, tok, http.MethodDelete, u, nil)
	if err != nil {
		return err
	}
	if resp.StatusCode == http.StatusNotFound || (resp.StatusCode >= 200 && resp.StatusCode < 300) {
		return nil
	}
	return fmt.Errorf("cloud: Yandex delete failed (HTTP %d): %s", resp.StatusCode, cloudErrorSnippet(body))
}

// ── Uploader pipeline ────────────────────────────────────────────────────

type cloudUploader interface {
	test(ctx context.Context, d cloudDestination) error
	upload(ctx context.Context, d cloudDestination, objectName, path string, size int64, tok *oauthToken) error
	remove(ctx context.Context, d cloudDestination, objectName string, tok *oauthToken) error
}

func cloudUploaderFor(d cloudDestination) cloudUploader {
	if cloudProviderIsS3(d.Provider) {
		return s3Uploader{}
	}
	switch d.Provider {
	case cloudProviderGoogleDrive:
		return googleDriveUploader{}
	case cloudProviderYandexDisk:
		return yandexUploader{}
	}
	return nil
}

func cloudListNames(ctx context.Context, d cloudDestination, up cloudUploader, tok *oauthToken) ([]string, error) {
	switch u := up.(type) {
	case s3Uploader:
		return u.list(ctx, d, tok)
	case googleDriveUploader:
		return u.listNames(ctx, d, tok)
	case yandexUploader:
		objs, err := yandexList(ctx, d, tok)
		if err != nil {
			return nil, err
		}
		names := make([]string, len(objs))
		for i, o := range objs {
			names[i] = o.name
		}
		return names, nil
	}
	return nil, errors.New("cloud: unsupported provider")
}

func prepareEncryptedTemp(app core.App, catalog, backupName string) (string, int64, error) {
	passphrase := backupCloudPassphrase(app)
	if passphrase == "" {
		return "", 0, errors.New("cloud: encryption passphrase is not configured")
	}
	src, err := os.Open(filepath.Join(catalog, backupName))
	if err != nil {
		return "", 0, err
	}
	defer src.Close()
	tmp, err := os.CreateTemp(catalog, ".cloud-upload-*.aerbenc")
	if err != nil {
		return "", 0, err
	}
	tmpPath := tmp.Name()
	_ = os.Chmod(tmpPath, 0o600)
	if _, err := backupcrypto.Encrypt(tmp, src, passphrase); err != nil {
		tmp.Close()
		os.Remove(tmpPath)
		return "", 0, fmt.Errorf("cloud: encrypt backup: %w", err)
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmpPath)
		return "", 0, err
	}
	info, err := os.Stat(tmpPath)
	if err != nil {
		os.Remove(tmpPath)
		return "", 0, err
	}
	return tmpPath, info.Size(), nil
}

func recordCloudAttempt(app core.App, id, status, errText, backupName string, size int64, now time.Time) {
	rec, err := app.FindRecordById(backupCloudDestinationsCollection, id)
	if err != nil || rec == nil {
		return
	}
	rec.Set("last_status", status)
	rec.Set("last_attempt_at", now.UTC().Format(time.RFC3339))
	if status == cloudStatusOK {
		rec.Set("last_error", "")
		rec.Set("last_success_at", now.UTC().Format(time.RFC3339))
		rec.Set("last_backup_name", backupName)
		rec.Set("last_size_bytes", float64(size))
	} else {
		if len(errText) > 512 {
			errText = errText[:512]
		}
		rec.Set("last_error", errText)
	}
	_ = app.Save(rec)
}

func uploadBackupToDestination(ctx context.Context, app core.App, d cloudDestination, backupName, encPath string, encSize int64) error {
	up := cloudUploaderFor(d)
	if up == nil {
		return fmt.Errorf("cloud: unsupported provider %q", d.Provider)
	}
	var tok *oauthToken
	if !cloudProviderIsS3(d.Provider) {
		var err error
		if tok, err = refreshOAuthToken(ctx, d); err != nil {
			return err
		}
	}
	if err := up.upload(ctx, d, d.objectName(backupName), encPath, encSize, tok); err != nil {
		return err
	}
	keep := clampBackupRetention(loadForumSettings(app).BackupRetentionCount)
	names, err := cloudListNames(ctx, d, up, tok)
	if err != nil {
		app.Logger().Warn("cloud retention list failed", "destination", d.ID, "error", err)
		return nil
	}
	for _, name := range names[keep:] {
		if err := up.remove(ctx, d, name, tok); err != nil {
			app.Logger().Warn("cloud retention delete failed", "destination", d.ID, "name", name, "error", err)
		}
	}
	return nil
}

// dispatchCloudUploads is the async fan-out after a successful local
// backup: encrypt once, upload to every enabled destination in
// parallel, record per-destination status + audit. One destination
// failing never fails the backup or blocks the others.
var cloudUploadMu sync.Mutex

func dispatchCloudUploads(app core.App, backupName, performerID string) {
	cloudUploadMu.Lock()
	defer cloudUploadMu.Unlock()
	dests, err := listCloudDestinations(app)
	if err != nil {
		app.Logger().Warn("cloud destinations list failed", "error", err)
		return
	}
	var enabled []cloudDestination
	for _, d := range dests {
		if d.Enabled {
			enabled = append(enabled, d)
		}
	}
	if len(enabled) == 0 {
		return
	}
	encPath, encSize, err := prepareEncryptedTemp(app, backupCatalogDir(app), backupName)
	if err != nil {
		app.Logger().Warn("cloud upload prepare failed", "error", err)
		now := time.Now()
		for _, d := range enabled {
			recordCloudAttempt(app, d.ID, cloudStatusError, err.Error(), backupName, 0, now)
			_ = recordAuditLog(app, "backup_cloud_upload_failed", performerID, map[string]any{
				"destination_id": d.ID, "provider": d.Provider, "name": backupName, "error": err.Error(),
			})
		}
		return
	}
	defer os.Remove(encPath)
	var wg sync.WaitGroup
	for _, d := range enabled {
		wg.Add(1)
		go func(d cloudDestination) {
			defer wg.Done()
			ctx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
			defer cancel()
			now := time.Now()
			if err := uploadBackupToDestination(ctx, app, d, backupName, encPath, encSize); err != nil {
				app.Logger().Warn("cloud upload failed", "destination", d.ID, "error", err)
				recordCloudAttempt(app, d.ID, cloudStatusError, err.Error(), backupName, 0, now)
				_ = recordAuditLog(app, "backup_cloud_upload_failed", performerID, map[string]any{
					"destination_id": d.ID, "provider": d.Provider, "name": backupName, "error": err.Error(),
				})
				return
			}
			recordCloudAttempt(app, d.ID, cloudStatusOK, "", backupName, encSize, now)
			_ = recordAuditLog(app, "backup_cloud_uploaded", performerID, map[string]any{
				"destination_id": d.ID, "provider": d.Provider, "name": backupName, "size_bytes": encSize,
			})
		}(d)
	}
	wg.Wait()
}

// deleteBackupFromClouds removes one archive from every enabled
// destination after a local delete. Best-effort: cloud failures are
// recorded + audited and never undo the local delete.
func deleteBackupFromClouds(app core.App, backupName, performerID string) {
	cloudUploadMu.Lock()
	defer cloudUploadMu.Unlock()
	dests, err := listCloudDestinations(app)
	if err != nil {
		return
	}
	for _, d := range dests {
		if !d.Enabled {
			continue
		}
		up := cloudUploaderFor(d)
		if up == nil {
			continue
		}
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		var tok *oauthToken
		if !cloudProviderIsS3(d.Provider) {
			tok, _ = refreshOAuthToken(ctx, d)
			if tok == nil {
				cancel()
				recordCloudAttempt(app, d.ID, cloudStatusError, "cloud: OAuth refresh failed during cloud delete", backupName, 0, time.Now())
				continue
			}
		}
		if err := up.remove(ctx, d, d.objectName(backupName), tok); err != nil {
			app.Logger().Warn("cloud delete failed", "destination", d.ID, "error", err)
			recordCloudAttempt(app, d.ID, cloudStatusError, err.Error(), backupName, 0, time.Now())
			_ = recordAuditLog(app, "backup_cloud_delete_failed", performerID, map[string]any{
				"destination_id": d.ID, "provider": d.Provider, "name": backupName, "error": err.Error(),
			})
		} else {
			_ = recordAuditLog(app, "backup_cloud_deleted", performerID, map[string]any{
				"destination_id": d.ID, "provider": d.Provider, "name": backupName,
			})
		}
		cancel()
	}
}

// ── HTTP surface (requireRoot in run.go) ─────────────────────────────────

func cloudDestinationPayloads(app core.App) []map[string]any {
	dests, err := listCloudDestinations(app)
	if err != nil {
		return []map[string]any{}
	}
	out := make([]map[string]any, 0, len(dests))
	for _, d := range dests {
		out = append(out, d.payload())
	}
	return out
}

func cloudEncryptionPayload(app core.App) map[string]any {
	pass := backupCloudPassphrase(app)
	return map[string]any{
		"encryption_configured": pass != "",
		"passphrase_masked":     maskSecret(pass),
		"passphrase_length":     len(pass),
	}
}

func listCloudDestinationsHandler(e *core.RequestEvent) error {
	return e.JSON(http.StatusOK, map[string]any{
		"destinations": cloudDestinationPayloads(e.App),
		"encryption":   cloudEncryptionPayload(e.App),
		"request_id":   requestIDFrom(e),
	})
}

type cloudDestinationForm struct {
	Provider        *string `json:"provider"`
	Enabled         *bool   `json:"enabled"`
	Label           *string `json:"label"`
	Endpoint        *string `json:"endpoint"`
	Bucket          *string `json:"bucket"`
	Prefix          *string `json:"prefix"`
	Region          *string `json:"region"`
	AccessKeyID     *string `json:"access_key_id"`
	SecretAccessKey *string `json:"secret_access_key"`
	ClearSecret     *bool   `json:"clear_secret_access_key"`
	ClientID        *string `json:"client_id"`
	ClientSecret    *string `json:"client_secret"`
	ClearClient     *bool   `json:"clear_client_secret"`
	RefreshToken    *string `json:"refresh_token"`
	FolderID        *string `json:"folder_id"`
	FolderPath      *string `json:"folder_path"`
}

func validateCloudDestination(d *cloudDestination) error {
	if !cloudProviders[d.Provider] {
		return validationError("unsupported cloud provider")
	}
	if cloudProviderIsS3(d.Provider) {
		if strings.TrimSpace(d.Endpoint) == "" {
			return validationError("endpoint is required for S3-compatible destinations")
		}
		if strings.TrimSpace(d.Bucket) == "" {
			return validationError("bucket is required")
		}
		if d.AccessKeyID == "" || d.SecretAccessKey == "" {
			return validationError("access key id and secret access key are required")
		}
		if strings.TrimSpace(d.Region) == "" {
			d.Region = cloudDefaultRegion(d.Provider)
		}
	}
	if d.Provider == cloudProviderGoogleDrive || d.Provider == cloudProviderYandexDisk {
		if strings.TrimSpace(d.ClientID) == "" || strings.TrimSpace(d.ClientSecret) == "" {
			return validationError("OAuth client id and client secret are required (connect OAuth after saving)")
		}
	}
	return nil
}

func applyCloudForm(dst *cloudDestination, form *cloudDestinationForm, isNew bool) {
	if form.Provider != nil {
		dst.Provider = strings.TrimSpace(*form.Provider)
	}
	if form.Enabled != nil {
		dst.Enabled = *form.Enabled
	}
	if form.Label != nil {
		dst.Label = strings.TrimSpace(*form.Label)
	}
	if form.Endpoint != nil {
		dst.Endpoint = strings.TrimSpace(*form.Endpoint)
	}
	if form.Bucket != nil {
		dst.Bucket = strings.TrimSpace(*form.Bucket)
	}
	if form.Prefix != nil {
		dst.Prefix = strings.Trim(strings.TrimSpace(*form.Prefix), "/")
	}
	if form.Region != nil {
		dst.Region = strings.TrimSpace(*form.Region)
	}
	if form.ClearSecret != nil && *form.ClearSecret {
		dst.SecretAccessKey = ""
	} else if v := ptrString(form.SecretAccessKey); v != "" {
		dst.SecretAccessKey = v
	}
	if form.ClearClient != nil && *form.ClearClient {
		dst.ClientSecret = ""
	} else if v := ptrString(form.ClientSecret); v != "" {
		dst.ClientSecret = v
	}
	if form.AccessKeyID != nil {
		dst.AccessKeyID = strings.TrimSpace(*form.AccessKeyID)
	}
	if form.ClientID != nil {
		dst.ClientID = strings.TrimSpace(*form.ClientID)
	}
	if v := ptrString(form.RefreshToken); v != "" {
		dst.RefreshToken = v
	}
	if form.FolderID != nil {
		dst.FolderID = strings.TrimSpace(*form.FolderID)
	}
	if form.FolderPath != nil {
		dst.FolderPath = strings.Trim(strings.TrimSpace(*form.FolderPath), "/")
	}
	if isNew && dst.Region == "" {
		dst.Region = cloudDefaultRegion(dst.Provider)
	}
}

func saveCloudDestination(app core.App, rec *core.Record, d *cloudDestination) error {
	rec.Set("provider", d.Provider)
	rec.Set("enabled", d.Enabled)
	rec.Set("label", d.Label)
	rec.Set("endpoint", d.Endpoint)
	rec.Set("bucket", d.Bucket)
	rec.Set("prefix", d.Prefix)
	rec.Set("region", d.Region)
	rec.Set("access_key_id", d.AccessKeyID)
	rec.Set("secret_access_key", d.SecretAccessKey)
	rec.Set("client_id", d.ClientID)
	rec.Set("client_secret", d.ClientSecret)
	rec.Set("refresh_token", d.RefreshToken)
	rec.Set("folder_id", d.FolderID)
	rec.Set("folder_path", d.FolderPath)
	return app.Save(rec)
}

func createCloudDestinationHandler(e *core.RequestEvent) error {
	var form cloudDestinationForm
	if err := e.BindBody(&form); err != nil {
		return validationError("invalid cloud destination payload")
	}
	d := cloudDestination{}
	applyCloudForm(&d, &form, true)
	if err := validateCloudDestination(&d); err != nil {
		return err
	}
	col, err := e.App.FindCollectionByNameOrId(backupCloudDestinationsCollection)
	if err != nil {
		return internalError("cloud destinations collection unavailable", err)
	}
	rec := core.NewRecord(col)
	if err := saveCloudDestination(e.App, rec, &d); err != nil {
		return internalError("failed to save cloud destination", err)
	}
	_ = recordAuditLog(e.App, "backup_cloud_destination_created", e.Auth.Id, map[string]any{
		"destination_id": rec.Id, "provider": d.Provider,
	})
	return e.JSON(http.StatusOK, map[string]any{
		"destination":  cloudDestinationFromRecord(rec).payload(),
		"destinations": cloudDestinationPayloads(e.App),
		"request_id":   requestIDFrom(e),
	})
}

func updateCloudDestinationHandler(e *core.RequestEvent) error {
	id := strings.TrimSpace(e.Request.PathValue("id"))
	rec, d, err := findCloudDestination(e.App, id)
	if err != nil {
		return notFoundError("cloud destination not found")
	}
	var form cloudDestinationForm
	if err := e.BindBody(&form); err != nil {
		return validationError("invalid cloud destination payload")
	}
	applyCloudForm(d, &form, false)
	if err := validateCloudDestination(d); err != nil {
		return err
	}
	if err := saveCloudDestination(e.App, rec, d); err != nil {
		return internalError("failed to save cloud destination", err)
	}
	_ = recordAuditLog(e.App, "backup_cloud_destination_updated", e.Auth.Id, map[string]any{
		"destination_id": d.ID, "provider": d.Provider,
	})
	return e.JSON(http.StatusOK, map[string]any{
		"destination":  cloudDestinationFromRecord(rec).payload(),
		"destinations": cloudDestinationPayloads(e.App),
		"request_id":   requestIDFrom(e),
	})
}

func deleteCloudDestinationHandler(e *core.RequestEvent) error {
	id := strings.TrimSpace(e.Request.PathValue("id"))
	rec, d, err := findCloudDestination(e.App, id)
	if err != nil {
		return notFoundError("cloud destination not found")
	}
	if err := e.App.Delete(rec); err != nil {
		return internalError("failed to delete cloud destination", err)
	}
	_ = recordAuditLog(e.App, "backup_cloud_destination_deleted", e.Auth.Id, map[string]any{
		"destination_id": d.ID, "provider": d.Provider,
	})
	return e.JSON(http.StatusOK, map[string]any{
		"deleted":      true,
		"destinations": cloudDestinationPayloads(e.App),
		"request_id":   requestIDFrom(e),
	})
}

func testCloudDestinationHandler(e *core.RequestEvent) error {
	id := strings.TrimSpace(e.Request.PathValue("id"))
	_, d, err := findCloudDestination(e.App, id)
	if err != nil {
		return notFoundError("cloud destination not found")
	}
	up := cloudUploaderFor(*d)
	if up == nil {
		return validationError("unsupported cloud provider")
	}
	ctx, cancel := context.WithTimeout(e.Request.Context(), 60*time.Second)
	defer cancel()
	if err := up.test(ctx, *d); err != nil {
		_ = recordAuditLog(e.App, "backup_cloud_test_failed", e.Auth.Id, map[string]any{
			"destination_id": d.ID, "provider": d.Provider, "error": err.Error(),
		})
		return validationError("cloud connection test failed: " + err.Error())
	}
	_ = recordAuditLog(e.App, "backup_cloud_test_ok", e.Auth.Id, map[string]any{
		"destination_id": d.ID, "provider": d.Provider,
	})
	return e.JSON(http.StatusOK, map[string]any{
		"ok": true, "provider": d.Provider, "request_id": requestIDFrom(e),
	})
}

// cloudOAuthRedirectURI is the single redirect URI the provider apps
// must allowlist.
func cloudOAuthRedirectURI(e *core.RequestEvent, provider string) string {
	base := strings.TrimRight(publicURLFrom(e), "/")
	return base + "/api/aerun/admin/backups/cloud/oauth/callback?provider=" + provider
}

func startCloudOAuthHandler(e *core.RequestEvent) error {
	id := strings.TrimSpace(e.Request.PathValue("id"))
	rec, d, err := findCloudDestination(e.App, id)
	if err != nil {
		return notFoundError("cloud destination not found")
	}
	if cloudProviderIsS3(d.Provider) {
		return validationError("OAuth connect is only for Google Drive and Yandex Disk destinations")
	}
	if strings.TrimSpace(d.ClientID) == "" || strings.TrimSpace(d.ClientSecret) == "" {
		return validationError("save the OAuth client id and client secret first")
	}
	var stateBytes [16]byte
	if _, err := rand.Read(stateBytes[:]); err != nil {
		return internalError("failed to mint OAuth state", err)
	}
	state := hex.EncodeToString(stateBytes[:])
	rec.Set("oauth_state", state)
	if err := e.App.Save(rec); err != nil {
		return internalError("failed to store OAuth state", err)
	}
	redirectURI := cloudOAuthRedirectURI(e, d.Provider)
	q := url.Values{
		"response_type": {"code"},
		"client_id":     {d.ClientID},
		"redirect_uri":  {redirectURI},
		"scope":         {oauthScope(d.Provider)},
		"state":         {state},
	}
	if d.Provider == cloudProviderGoogleDrive {
		q.Set("access_type", "offline")
		q.Set("prompt", "consent")
	}
	return e.JSON(http.StatusOK, map[string]any{
		"authorize_url": authURL(d.Provider) + "?" + q.Encode(),
		"redirect_uri":  redirectURI,
		"request_id":    requestIDFrom(e),
	})
}

func cloudOAuthCallbackHandler(e *core.RequestEvent) error {
	provider := strings.TrimSpace(e.Request.URL.Query().Get("provider"))
	code := strings.TrimSpace(e.Request.URL.Query().Get("code"))
	state := strings.TrimSpace(e.Request.URL.Query().Get("state"))
	if provider == "" || code == "" || state == "" {
		return validationError("missing OAuth callback parameters")
	}
	dests, err := listCloudDestinations(e.App)
	if err != nil {
		return internalError("failed to list cloud destinations", err)
	}
	var target *cloudDestination
	for i := range dests {
		if dests[i].Provider == provider && dests[i].OAuthState == state {
			target = &dests[i]
			break
		}
	}
	if target == nil {
		return validationError("OAuth state does not match any pending connection")
	}
	rec, _, err := findCloudDestination(e.App, target.ID)
	if err != nil {
		return notFoundError("cloud destination not found")
	}
	ctx, cancel := context.WithTimeout(e.Request.Context(), 60*time.Second)
	defer cancel()
	refresh, err := exchangeOAuthCode(ctx, *target, code, cloudOAuthRedirectURI(e, provider))
	if err != nil {
		return validationError("OAuth token exchange failed: " + err.Error())
	}
	rec.Set("refresh_token", refresh)
	rec.Set("oauth_state", "")
	if err := e.App.Save(rec); err != nil {
		return internalError("failed to store refresh token", err)
	}
	_ = recordAuditLog(e.App, "backup_cloud_oauth_connected", e.Auth.Id, map[string]any{
		"destination_id": target.ID, "provider": provider,
	})
	return e.JSON(http.StatusOK, map[string]any{
		"connected":    true,
		"destination":  cloudDestinationFromRecord(rec).payload(),
		"destinations": cloudDestinationPayloads(e.App),
		"request_id":   requestIDFrom(e),
	})
}

func updateCloudEncryptionHandler(e *core.RequestEvent) error {
	body := struct {
		Passphrase *string `json:"passphrase"`
		Clear      *bool   `json:"clear"`
	}{}
	if err := e.BindBody(&body); err != nil {
		return validationError("invalid encryption payload")
	}
	rec, err := e.App.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || rec == nil {
		return internalError("forum settings row is missing", err)
	}
	cleared := body.Clear != nil && *body.Clear
	if cleared {
		rec.Set("backup_cloud_encryption_passphrase", "")
	} else if body.Passphrase != nil {
		pass := strings.TrimSpace(*body.Passphrase)
		if len(pass) < backupcrypto.MinPassphraseLength {
			return validationError("encryption passphrase must be at least 12 characters")
		}
		rec.Set("backup_cloud_encryption_passphrase", pass)
	} else {
		return validationError("passphrase or clear is required")
	}
	if err := e.App.Save(rec); err != nil {
		return internalError("failed to save encryption passphrase", err)
	}
	_ = recordAuditLog(e.App, "backup_cloud_encryption_updated", e.Auth.Id, map[string]any{
		"cleared": cleared,
	})
	return e.JSON(http.StatusOK, map[string]any{
		"encryption": cloudEncryptionPayload(e.App),
		"request_id": requestIDFrom(e),
	})
}

// uploadLatestToCloudHandler is the card's manual "upload latest now".
func uploadLatestToCloudHandler(e *core.RequestEvent) error {
	id := strings.TrimSpace(e.Request.PathValue("id"))
	_, d, err := findCloudDestination(e.App, id)
	if err != nil {
		return notFoundError("cloud destination not found")
	}
	entries, err := listBackupEntries(e.App)
	if err != nil || len(entries) == 0 {
		return validationError("no local backup to upload yet")
	}
	backupName := entries[0].Name
	encPath, encSize, err := prepareEncryptedTemp(e.App, backupCatalogDir(e.App), backupName)
	if err != nil {
		return validationError(err.Error())
	}
	defer os.Remove(encPath)
	ctx, cancel := context.WithTimeout(e.Request.Context(), 15*time.Minute)
	defer cancel()
	now := time.Now()
	if err := uploadBackupToDestination(ctx, e.App, *d, backupName, encPath, encSize); err != nil {
		recordCloudAttempt(e.App, d.ID, cloudStatusError, err.Error(), backupName, 0, now)
		_ = recordAuditLog(e.App, "backup_cloud_upload_failed", e.Auth.Id, map[string]any{
			"destination_id": d.ID, "provider": d.Provider, "name": backupName, "error": err.Error(),
		})
		return validationError("cloud upload failed: " + err.Error())
	}
	recordCloudAttempt(e.App, d.ID, cloudStatusOK, "", backupName, encSize, now)
	_ = recordAuditLog(e.App, "backup_cloud_uploaded", e.Auth.Id, map[string]any{
		"destination_id": d.ID, "provider": d.Provider, "name": backupName, "size_bytes": encSize,
	})
	return e.JSON(http.StatusOK, map[string]any{
		"ok":           true,
		"destinations": cloudDestinationPayloads(e.App),
		"request_id":   requestIDFrom(e),
	})
}
