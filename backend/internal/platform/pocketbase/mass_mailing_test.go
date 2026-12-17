package pocketbase

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// seedMailingUser creates an account with the knobs audience rules read.
func seedMailingUser(t testing.TB, app *tests.TestApp, id, nick, role, status string, verified bool, posts int, lastSeenDaysAgo int, settings map[string]any) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		t.Fatalf("users collection: %v", err)
	}
	rec := core.NewRecord(col)
	rec.Set("id", id)
	rec.Set("email", nick+"@example.com")
	rec.SetVerified(verified)
	rec.SetPassword(testPassword)
	rec.Set("nickname", nick)
	rec.Set("nickname_normalized", auth.NormalizeNickname(nick))
	rec.Set("role", role)
	rec.Set("status", status)
	rec.Set("posts_count", posts)
	rec.Set("last_seen", time.Now().UTC().Add(-time.Duration(lastSeenDaysAgo)*24*time.Hour).Format("2006-01-02 15:04:05.000Z"))
	if settings != nil {
		rec.Set("settings", settings)
	}
	if err := app.Save(rec); err != nil {
		t.Fatalf("seed user %s: %v", nick, err)
	}
	return rec
}

func recipientIDs(res *mailingResolution) map[string]bool {
	ids := map[string]bool{}
	for _, r := range res.Recipients {
		ids[r.Id] = true
	}
	return ids
}

func TestMailingAudienceRulesAndHardExclusions(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	seedMailingUser(t, app, "mailactive00001", "Active", "player", "active", true, 50, 1, nil)
	seedMailingUser(t, app, "mailsleepy00001", "Sleepy", "player", "active", true, 50, 90, nil)
	seedMailingUser(t, app, "mailmod00000001", "Mod", "moderator", "active", true, 5, 1, nil)
	seedMailingUser(t, app, "mailunver000001", "Unver", "player", "active", false, 50, 1, nil)
	seedMailingUser(t, app, "mailbanned00001", "Banned", "player", "banned", true, 50, 1, nil)
	seedMailingUser(t, app, "mailpending0001", "Pending", "player", "pending", true, 50, 1, nil)
	seedMailingUser(t, app, "mailoptout00001", "Optout", "player", "active", true, 50, 1,
		map[string]any{"email_notifications": map[string]any{"announcements": false}})
	deleted := seedMailingUser(t, app, "maildeleted0001", "Deleted", "player", "active", true, 50, 1, nil)
	deleted.Set("status", string(auth.StatusDeleted))
	if err := app.Save(deleted); err != nil {
		t.Fatalf("soft-delete seed: %v", err)
	}
	undeliverable := seedMailingUser(t, app, "mailundeliv0001", "Undeliv", "player", "active", true, 50, 1, nil)
	undeliverable.Set("email_undeliverable", true)
	if err := app.Save(undeliverable); err != nil {
		t.Fatalf("undeliverable seed: %v", err)
	}

	// All + verified-only (default): only the three clean accounts.
	res, err := resolveMailingAudience(app, mailingAudience{Base: "all"}, time.Now())
	if err != nil {
		t.Fatalf("resolve all: %v", err)
	}
	ids := recipientIDs(res)
	for _, want := range []string{"mailactive00001", "mailsleepy00001", "mailmod00000001"} {
		if !ids[want] {
			t.Errorf("all/verified: %s must be a recipient", want)
		}
	}
	for _, banned := range []string{"mailunver000001", "mailbanned00001", "mailpending0001", "mailoptout00001", "maildeleted0001", "mailundeliv0001"} {
		if ids[banned] {
			t.Errorf("all/verified: %s must be hard-excluded", banned)
		}
	}
	if res.HardExcluded != 6 {
		t.Errorf("hard excluded count = %d, want 6", res.HardExcluded)
	}

	// Force-include cannot resurrect an opted-out account.
	res, err = resolveMailingAudience(app, mailingAudience{
		Base: "manual", IncludeIDs: []string{"mailoptout00001", "mailactive00001"},
	}, time.Now())
	if err != nil {
		t.Fatalf("resolve manual: %v", err)
	}
	ids = recipientIDs(res)
	if ids["mailoptout00001"] || !ids["mailactive00001"] || len(ids) != 1 {
		t.Errorf("manual include must not force the opted-out account, got %v", ids)
	}

	// Roles + activity + posts rules combine by AND.
	res, err = resolveMailingAudience(app, mailingAudience{
		Base: "roles", RoleIDs: []string{"player"},
		ActivityMode: "inactive_longer", ActivityDays: 30, MinPosts: 10,
	}, time.Now())
	if err != nil {
		t.Fatalf("resolve rules: %v", err)
	}
	ids = recipientIDs(res)
	if len(ids) != 1 || !ids["mailsleepy00001"] {
		t.Errorf("sleeping-player rule must select only Sleepy, got %v", ids)
	}

	// Manual exclude over rules; verified rule relaxed admits Unver.
	verifiedOff := false
	res, err = resolveMailingAudience(app, mailingAudience{
		Base: "all", VerifiedOnly: &verifiedOff,
		ExcludeIDs: []string{"mailactive00001"},
	}, time.Now())
	if err != nil {
		t.Fatalf("resolve relaxed: %v", err)
	}
	ids = recipientIDs(res)
	if ids["mailactive00001"] || !ids["mailunver000001"] {
		t.Errorf("manual exclude / relaxed verified wrong: %v", ids)
	}
	if res.ManualExcluded != 1 {
		t.Errorf("manual excluded = %d, want 1", res.ManualExcluded)
	}
}

func TestUnsubscribeTokenVerifyAndTamper(t *testing.T) {
	secret := "test-secret"
	token := unsubscribeToken(secret, "user00000000001")
	if !verifyUnsubscribeToken(secret, "user00000000001", token) {
		t.Fatal("own token must verify")
	}
	if verifyUnsubscribeToken(secret, "user00000000002", token) {
		t.Fatal("another account must not verify with this token")
	}
	tampered := token[:len(token)-1] + "A"
	if tampered == token {
		tampered = token[:len(token)-1] + "B"
	}
	if verifyUnsubscribeToken(secret, "user00000000001", tampered) {
		t.Fatal("tampered token must not verify")
	}
	if verifyUnsubscribeToken("other-secret", "user00000000001", token) {
		t.Fatal("wrong secret must not verify")
	}
}

func TestMailingAllowanceCaps(t *testing.T) {
	cases := []struct {
		hourly, daily, sentHour, sentDay, batch, want int
	}{
		{200, 200, 0, 0, 20, 20},    // small audience: whole batch
		{200, 200, 195, 195, 20, 5}, // hourly cap binds
		{500, 200, 0, 199, 20, 1},   // daily cap binds
		{200, 200, 200, 200, 20, 0}, // exhausted
		{200, 200, 300, 300, 20, 0}, // over-sent never goes negative
		{200, 200, 0, 0, 0, 0},      // no batch room
	}
	for _, c := range cases {
		if got := mailingAllowance(c.hourly, c.daily, c.sentHour, c.sentDay, c.batch); got != c.want {
			t.Errorf("allowance(%d,%d,%d,%d,%d) = %d, want %d",
				c.hourly, c.daily, c.sentHour, c.sentDay, c.batch, got, c.want)
		}
	}
}

func TestMailingBBCodeRenderingIsSafe(t *testing.T) {
	html := renderMailingBBCodeHTML("Hello [b]world[/b] <script>alert(1)</script>\n\n[url=https://example.com]link[/url] [url=javascript:alert(1)]bad[/url]")
	if strings.Contains(html, "<script>") {
		t.Fatalf("raw HTML must be escaped: %s", html)
	}
	if !strings.Contains(html, "<strong>world</strong>") {
		t.Fatalf("bold must render: %s", html)
	}
	if !strings.Contains(html, `href="https://example.com"`) {
		t.Fatalf("https link must render: %s", html)
	}
	if strings.Contains(html, "javascript:") {
		t.Fatalf("javascript: link must degrade to text: %s", html)
	}
	text := renderMailingBBCodeText("[b]Hi[/b] [url=https://example.com]link[/url]")
	if text != "Hi link (https://example.com)" {
		t.Fatalf("plain text = %q", text)
	}
}

type recordingSender struct {
	sent []MailPayload
}

func (s *recordingSender) Send(_ context.Context, payload MailPayload) error {
	s.sent = append(s.sent, payload)
	return nil
}

// TestCampaignWorkerDedupeSkipAndPriority queues a campaign letter to
// an opted-out recipient plus a transactional letter, and proves:
// transactional goes first, the campaign letter is skipped with a
// reason at send time, and re-enqueueing the same dedupe key is a
// no-op.
func TestCampaignWorkerDedupeSkipAndPriority(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	optedOut := seedMailingUser(t, app, "mailskip0000001", "Skip", "player", "active", true, 0, 0,
		map[string]any{"email_notifications": map[string]any{"announcements": false}})
	active := seedMailingUser(t, app, "mailgo000000001", "Go", "player", "active", true, 0, 0, nil)

	col, err := app.FindCollectionByNameOrId(mailCampaignsCollectionName)
	if err != nil {
		t.Fatalf("mail_campaigns: %v", err)
	}
	campaign := core.NewRecord(col)
	campaign.Set("subject", "News")
	campaign.Set("body", "Body")
	campaign.Set("status", "queued")
	idsRaw, _ := json.Marshal([]string{optedOut.Id, active.Id})
	campaign.Set("recipient_ids", idsRaw)
	if err := app.Save(campaign); err != nil {
		t.Fatalf("campaign seed: %v", err)
	}

	secret, err := mailingUnsubscribeSecret(app)
	if err != nil {
		t.Fatalf("secret: %v", err)
	}
	for _, recipient := range []*core.Record{optedOut, active} {
		letter := renderCampaignLetter(app, "News {nick}", "Hello [b]{nick}[/b]", recipient, secret)
		dedupe := "campaign:" + campaign.Id + ":" + recipient.Id
		if err := enqueueCampaignEvent(app, dedupe, campaign.Id, letter); err != nil {
			t.Fatalf("enqueue: %v", err)
		}
		// Dedupe: the same key again must not create a second row.
		if err := enqueueCampaignEvent(app, dedupe, campaign.Id, letter); err != nil {
			t.Fatalf("re-enqueue: %v", err)
		}
	}
	if err := enqueueOutboxEvent(app, "tx-1", "email:password_reset", MailPayload{
		RecipientID: active.Id, ToEmail: active.Email(), Subject: "DM", BodyText: "hi",
	}); err != nil {
		t.Fatalf("enqueue transactional: %v", err)
	}

	events, err := app.FindAllRecords(outboxEventsCollectionName)
	if err != nil {
		t.Fatalf("events: %v", err)
	}
	if len(events) != 3 {
		t.Fatalf("dedupe failed: %d events, want 3", len(events))
	}

	sender := &recordingSender{}
	worker := NewOutboxWorker()
	processed, err := worker.ProcessBatch(context.Background(), app, sender, 20)
	if err != nil {
		t.Fatalf("process batch: %v", err)
	}
	if processed != 3 {
		t.Fatalf("processed = %d, want 3", processed)
	}
	if len(sender.sent) != 2 {
		t.Fatalf("sent = %d, want 2 (transactional + one campaign)", len(sender.sent))
	}
	if sender.sent[0].Subject != "DM" {
		t.Fatalf("transactional must go first, got %q", sender.sent[0].Subject)
	}
	campaignLetter := sender.sent[1]
	if campaignLetter.Headers["List-Unsubscribe"] == "" ||
		campaignLetter.Headers["List-Unsubscribe-Post"] != "List-Unsubscribe=One-Click" {
		t.Fatalf("unsubscribe headers missing: %v", campaignLetter.Headers)
	}
	if !strings.Contains(campaignLetter.BodyText, "Unsubscribe") {
		t.Fatalf("footer missing from text body: %q", campaignLetter.BodyText)
	}

	counters := campaignCounters(app, campaign)
	if counters.Sent != 1 || counters.Skipped != 1 || counters.Pending != 0 {
		t.Fatalf("counters = %+v, want sent 1 skipped 1 pending 0", counters)
	}
	fresh, _ := app.FindRecordById(mailCampaignsCollectionName, campaign.Id)
	if fresh.GetString("status") != "done" {
		t.Fatalf("campaign status = %q, want done", fresh.GetString("status"))
	}
}

func TestMassMailingPermissionCeiling(t *testing.T) {
	if auth.PermissionAllowedAtRank(auth.PermManageMassMailing, 600) {
		t.Fatal("moderator rank must not hold manage_mass_mailing")
	}
	if !auth.PermissionAllowedAtRank(auth.PermManageMassMailing, 800) {
		t.Fatal("admin rank must hold manage_mass_mailing")
	}
	if err := validateMassMailingCeiling([]string{"manage_mass_mailing"}, 400); err == nil {
		t.Fatal("granting below admin must be refused")
	}
	if err := validateMassMailingCeiling([]string{"manage_mass_mailing"}, 801); err != nil {
		t.Fatalf("custom role in the admin band must be allowed: %v", err)
	}

	// Resolution strips the key from a stored below-admin row.
	app := newAerunTestApp(t)
	defer app.Cleanup()
	roles, err := app.FindAllRecords(rolesCollectionName)
	if err != nil {
		t.Fatalf("roles: %v", err)
	}
	for _, role := range roles {
		if role.GetString("role_id") == "moderator" {
			role.Set("permissions", append(role.GetStringSlice("permissions"), "manage_mass_mailing"))
			if err := app.Save(role); err != nil {
				t.Fatalf("poison moderator row: %v", err)
			}
		}
		if role.GetString("role_id") == "admin" {
			found := false
			for _, perm := range role.GetStringSlice("permissions") {
				if perm == "manage_mass_mailing" {
					found = true
				}
			}
			if !found {
				t.Fatal("admin row must hold manage_mass_mailing by default")
			}
		}
	}
	perms, ok := storedRolePermissions(app, auth.RoleModerator)
	if !ok {
		t.Fatal("moderator row must resolve")
	}
	for _, perm := range perms {
		if perm == auth.PermManageMassMailing {
			t.Fatal("resolution must strip manage_mass_mailing below admin rank")
		}
	}
}
