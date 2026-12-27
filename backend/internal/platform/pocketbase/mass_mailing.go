package pocketbase

// Mass mailing, phase 1 (CONCEPT_MASS_MAILING.md, route A).
//
// A campaign is one mail_campaigns row plus one outbox event per
// recipient (event_type mail:campaign, dedupe campaign:{id}:{userId}).
// The audience is always resolved HERE, from rules + manual edits the
// admin UI sends; the client never sends a ready address list, so the
// hard exclusions (opt-out, ban, pending, deleted, unverified when
// the rule is on, undeliverable) cannot be bypassed by a crafted
// request. Preview and launch run the same resolver; launch snapshots
// the recipient ids, and the worker re-checks opt-out/ban per letter
// at send time, so an unsubscribe after launch still wins.
//
// Progress counters are computed from outbox_events at read time, not
// stored as aggregates: the queue is the truth, and a stored counter
// would be a second truth free to drift from it.

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"html/template"
	"net/http"
	"net/mail"
	"net/url"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

const (
	mailCampaignsCollectionName = "mail_campaigns"
	mailCampaignEventType       = "mail:campaign"
	mailCampaignTestEventType   = "mail:campaign_test"

	defaultMailingHourlyCap = 200
	defaultMailingDailyCap  = 200
	maxMailingCap           = 10000
)

func clampMailingCap(n int) int {
	if n < 1 {
		return 1
	}
	if n > maxMailingCap {
		return maxMailingCap
	}
	return n
}

// --- Audience ---------------------------------------------------------------

// mailingAudience is the filter the admin UI builds (§6). Base is
// "all", "roles" or "manual" (empty base, checkbox additions only).
// Rules combine by AND. IncludeIDs/ExcludeIDs are the manual checkbox
// edits layered over the rules.
type mailingAudience struct {
	Base            string   `json:"base"`
	RoleIDs         []string `json:"role_ids"`
	ActivityMode    string   `json:"activity_mode"` // "", "active_within", "inactive_longer"
	ActivityDays    int      `json:"activity_days"`
	RegisteredAfter string   `json:"registered_after"` // YYYY-MM-DD
	AccountAgeDays  int      `json:"account_age_days"`
	MinPosts        int      `json:"min_posts"`
	VerifiedOnly    *bool    `json:"verified_only"` // nil = default on
	IncludeIDs      []string `json:"include_ids"`
	ExcludeIDs      []string `json:"exclude_ids"`
}

func (a mailingAudience) verifiedOnly() bool {
	return a.VerifiedOnly == nil || *a.VerifiedOnly
}

func (a mailingAudience) validate() error {
	switch a.Base {
	case "", "all", "roles", "manual":
	default:
		return validationError("unknown audience base")
	}
	switch a.ActivityMode {
	case "", "active_within", "inactive_longer":
	default:
		return validationError("unknown activity mode")
	}
	if a.ActivityMode != "" && (a.ActivityDays < 1 || a.ActivityDays > 3650) {
		return validationError("activity_days must be between 1 and 3650")
	}
	if a.AccountAgeDays < 0 || a.AccountAgeDays > 36500 {
		return validationError("account_age_days is out of range")
	}
	if a.MinPosts < 0 || a.MinPosts > 1000000 {
		return validationError("min_posts is out of range")
	}
	if a.RegisteredAfter != "" {
		if _, err := time.Parse("2006-01-02", a.RegisteredAfter); err != nil {
			return validationError("registered_after must be YYYY-MM-DD")
		}
	}
	if len(a.IncludeIDs)+len(a.ExcludeIDs) > 10000 {
		return validationError("too many manual audience edits")
	}
	return nil
}

// mailingPerson is one evaluated account. HardExclusions holds reason
// keys (unverified, banned, pending, deleted, opted_out,
// undeliverable, no_email) — any one of them removes the person no
// matter what the checkboxes say.
type mailingPerson struct {
	Record         *core.Record
	InRules        bool
	ManualInclude  bool
	ManualExclude  bool
	HardExclusions []string
	Selected       bool
}

type mailingResolution struct {
	People         []mailingPerson
	Recipients     []*core.Record
	RulesCount     int
	ManualIncluded int
	ManualExcluded int
	HardExcluded   int
	RoleCounts     map[string]int
}

func announcementsEnabled(user *core.Record) bool {
	return emailNotificationsPref(user, "announcements")
}

// mailingHardExclusions lists why an account can never receive a
// campaign letter under this audience, in display order.
func mailingHardExclusions(user *core.Record, aud mailingAudience) []string {
	var reasons []string
	status := user.GetString("status")
	if isUserDeleted(user) {
		reasons = append(reasons, "deleted")
	}
	if status == string(auth.StatusBanned) {
		reasons = append(reasons, "banned")
	}
	if status == string(auth.StatusPending) {
		reasons = append(reasons, "pending")
	}
	if strings.TrimSpace(user.Email()) == "" {
		reasons = append(reasons, "no_email")
	} else if aud.verifiedOnly() && !user.GetBool("verified") {
		reasons = append(reasons, "unverified")
	}
	if user.GetBool("email_undeliverable") {
		reasons = append(reasons, "undeliverable")
	}
	if !announcementsEnabled(user) {
		reasons = append(reasons, "opted_out")
	}
	return reasons
}

func mailingInRules(user *core.Record, aud mailingAudience, now time.Time) bool {
	switch aud.Base {
	case "manual":
		return false
	case "roles":
		if !slices.Contains(aud.RoleIDs, user.GetString("role")) {
			return false
		}
	}
	// Base "all" (and the empty default) starts from everyone; the
	// hard exclusions below are what keep the list honest.
	if aud.ActivityMode != "" {
		// The activity rule reads the column the concept names; the
		// display helper's created-floor would hide a genuinely stale
		// last_seen. Empty falls back to registration.
		lastSeen := user.GetDateTime("last_seen").Time()
		if lastSeen.IsZero() {
			lastSeen = user.GetDateTime("created").Time()
		}
		cutoff := now.Add(-time.Duration(aud.ActivityDays) * 24 * time.Hour)
		if aud.ActivityMode == "active_within" && lastSeen.Before(cutoff) {
			return false
		}
		if aud.ActivityMode == "inactive_longer" && !lastSeen.Before(cutoff) {
			return false
		}
	}
	created := user.GetDateTime("created").Time()
	if aud.RegisteredAfter != "" {
		after, err := time.Parse("2006-01-02", aud.RegisteredAfter)
		if err == nil && created.Before(after) {
			return false
		}
	}
	if aud.AccountAgeDays > 0 && created.After(now.Add(-time.Duration(aud.AccountAgeDays)*24*time.Hour)) {
		return false
	}
	if aud.MinPosts > 0 && user.GetInt("posts_count") < aud.MinPosts {
		return false
	}
	return true
}

// resolveMailingAudience evaluates every account against the filter.
// The forum is small and the preview needs per-person badges anyway,
// so this is one full scan with in-memory evaluation — the same code
// path for preview and launch, which is the property that keeps them
// from disagreeing.
func resolveMailingAudience(app core.App, aud mailingAudience, now time.Time) (*mailingResolution, error) {
	if err := aud.validate(); err != nil {
		return nil, err
	}
	users, err := app.FindAllRecords(usersCollectionName)
	if err != nil {
		return nil, internalError("failed to load users for audience", err)
	}
	include := make(map[string]bool, len(aud.IncludeIDs))
	for _, id := range aud.IncludeIDs {
		include[id] = true
	}
	exclude := make(map[string]bool, len(aud.ExcludeIDs))
	for _, id := range aud.ExcludeIDs {
		exclude[id] = true
	}

	res := &mailingResolution{RoleCounts: map[string]int{}}
	for _, user := range users {
		res.RoleCounts[user.GetString("role")]++
		person := mailingPerson{
			Record:         user,
			InRules:        mailingInRules(user, aud, now),
			ManualInclude:  include[user.Id],
			ManualExclude:  exclude[user.Id],
			HardExclusions: mailingHardExclusions(user, aud),
		}
		wouldReceive := person.InRules || person.ManualInclude
		if person.InRules {
			res.RulesCount++
		}
		if wouldReceive && len(person.HardExclusions) > 0 {
			res.HardExcluded++
		}
		if wouldReceive && len(person.HardExclusions) == 0 && person.ManualExclude {
			res.ManualExcluded++
		}
		if !person.InRules && person.ManualInclude && len(person.HardExclusions) == 0 && !person.ManualExclude {
			res.ManualIncluded++
		}
		person.Selected = wouldReceive && !person.ManualExclude && len(person.HardExclusions) == 0
		if person.Selected {
			res.Recipients = append(res.Recipients, user)
		}
		res.People = append(res.People, person)
	}
	sort.Slice(res.People, func(i, j int) bool {
		a, b := res.People[i].Record, res.People[j].Record
		na, nb := strings.ToLower(a.GetString("nickname")), strings.ToLower(b.GetString("nickname"))
		if na != nb {
			return na < nb
		}
		return a.Id < b.Id
	})
	return res, nil
}

// --- Unsubscribe token --------------------------------------------------------

// mailingUnsubscribeSecret returns the stored HMAC secret, minting and
// persisting one when the row predates the migration.
func mailingUnsubscribeSecret(app core.App) (string, error) {
	settings := loadForumSettings(app)
	if settings.MailingUnsubscribeSecret != "" {
		return settings.MailingUnsubscribeSecret, nil
	}
	var b [32]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", internalError("failed to mint unsubscribe secret", err)
	}
	secret := hex.EncodeToString(b[:])
	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		return "", internalError("forum settings row is missing", err)
	}
	record.Set("mailing_unsubscribe_secret", secret)
	if err := app.Save(record); err != nil {
		return "", internalError("failed to store unsubscribe secret", err)
	}
	return secret, nil
}

// unsubscribeToken is HMAC-SHA256(secret, "unsubscribe:"+userId),
// base64url. It proves the link was minted by the server for THAT
// account; guessing another account's token means guessing the HMAC.
func unsubscribeToken(secret, userID string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte("unsubscribe:" + userID))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func verifyUnsubscribeToken(secret, userID, token string) bool {
	if secret == "" || userID == "" || token == "" {
		return false
	}
	return hmac.Equal([]byte(unsubscribeToken(secret, userID)), []byte(token))
}

func unsubscribeURL(app core.App, secret, userID string) string {
	base := strings.TrimSuffix(strings.TrimSpace(app.Settings().Meta.AppURL), "/")
	return base + "/api/aerun/mailing/unsubscribe?u=" + url.QueryEscape(userID) +
		"&t=" + url.QueryEscape(unsubscribeToken(secret, userID))
}

// setAnnouncementsPref writes settings.email_notifications.announcements
// preserving every sibling key.
func setAnnouncementsPref(app core.App, user *core.Record, enabled bool) error {
	settings := map[string]any{}
	if raw := user.Get("settings"); raw != nil {
		switch v := raw.(type) {
		case types.JSONRaw:
			_ = json.Unmarshal([]byte(v), &settings)
		case string:
			_ = json.Unmarshal([]byte(v), &settings)
		case map[string]any:
			settings = v
		default:
			data, _ := json.Marshal(v)
			_ = json.Unmarshal(data, &settings)
		}
	}
	group, _ := settings["email_notifications"].(map[string]any)
	if group == nil {
		group = map[string]any{}
	}
	group["announcements"] = enabled
	settings["email_notifications"] = group
	user.Set("settings", settings)
	return app.Save(user)
}

// unsubscribeHandler serves the one-click opt-out: GET from the letter
// footer and POST from the mail client's List-Unsubscribe-Post both
// land here, no login, token-checked. The response is a plain page
// that needs no further action (§9).
func unsubscribeHandler(e *core.RequestEvent) error {
	userID := strings.TrimSpace(e.Request.URL.Query().Get("u"))
	token := strings.TrimSpace(e.Request.URL.Query().Get("t"))
	secret, err := mailingUnsubscribeSecret(e.App)
	if err != nil {
		return err
	}
	appName := template.HTMLEscapeString(effectiveAppName(e.App))
	if !verifyUnsubscribeToken(secret, userID, token) {
		e.Response.Header().Set("Content-Type", "text/html; charset=utf-8")
		e.Response.WriteHeader(http.StatusForbidden)
		_, _ = e.Response.Write([]byte("<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>" + appName +
			"</title></head><body><p>This unsubscribe link is not valid.</p></body></html>"))
		return nil
	}
	user, err := e.App.FindRecordById(usersCollectionName, userID)
	if err != nil || user == nil {
		return notFoundError("account not found")
	}
	if err := setAnnouncementsPref(e.App, user, false); err != nil {
		return internalError("failed to unsubscribe", err)
	}
	e.Response.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = e.Response.Write([]byte("<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>" + appName +
		"</title></head><body><p>You have been unsubscribed from announcement emails. " +
		"You can turn them back on any time in your forum profile settings.</p></body></html>"))
	return nil
}

// --- BBCode rendering ---------------------------------------------------------

var (
	bbURLNamedRe  = regexp.MustCompile(`(?is)\[url=([^\]]+)\](.*?)\[/url\]`)
	bbURLBareRe   = regexp.MustCompile(`(?is)\[url\](.*?)\[/url\]`)
	bbImgRe       = regexp.MustCompile(`(?is)\[img\](.*?)\[/img\]`)
	bbQuoteRe     = regexp.MustCompile(`(?is)\[quote(?:=[^\]]*)?\](.*?)\[/quote\]`)
	bbCodeBlockRe = regexp.MustCompile(`(?is)\[code\](.*?)\[/code\]`)
	bbListRe      = regexp.MustCompile(`(?is)\[list(?:=[^\]]*)?\](.*?)\[/list\]`)
	bbSimpleTags  = []struct {
		re   *regexp.Regexp
		open string
		shut string
	}{
		{regexp.MustCompile(`(?is)\[b\](.*?)\[/b\]`), "<strong>", "</strong>"},
		{regexp.MustCompile(`(?is)\[i\](.*?)\[/i\]`), "<em>", "</em>"},
		{regexp.MustCompile(`(?is)\[u\](.*?)\[/u\]`), "<u>", "</u>"},
		{regexp.MustCompile(`(?is)\[s\](.*?)\[/s\]`), "<s>", "</s>"},
	}
	bbAnyTagRe = regexp.MustCompile(`(?is)\[/?[a-z][a-z0-9]*(?:=[^\]]*)?\]`)
)

// safeMailLink reports whether a BBCode link target may become an
// href. Only http/https/mailto survive; javascript:, data: and
// protocol-relative tricks degrade to plain text.
func safeMailLink(raw string) (string, bool) {
	target := strings.TrimSpace(template.HTMLEscapeString(strings.TrimSpace(raw)))
	// The input here is already HTML-escaped text; unescape the one
	// sequence that legitimately appears in URLs before parsing.
	target = strings.ReplaceAll(target, "&amp;", "&")
	u, err := url.Parse(target)
	if err != nil || u.Host == "" && u.Scheme != "mailto" {
		return "", false
	}
	switch strings.ToLower(u.Scheme) {
	case "http", "https", "mailto":
		return template.HTMLEscapeString(target), true
	}
	return "", false
}

// renderMailingBBCodeHTML renders the safe BBCode subset for email.
// The source is HTML-escaped FIRST, so raw HTML in the body can never
// inject markup; tags are then expanded over the escaped text, and
// link targets are scheme-checked. Unknown tags are stripped, their
// text kept. Paragraphs split on blank lines, single newlines become
// <br>.
func renderMailingBBCodeHTML(source string) string {
	text := template.HTMLEscapeString(source)

	text = bbCodeBlockRe.ReplaceAllString(text, "<pre>$1</pre>")
	text = bbQuoteRe.ReplaceAllString(text, "<blockquote>$1</blockquote>")
	text = bbListRe.ReplaceAllStringFunc(text, func(block string) string {
		inner := bbListRe.FindStringSubmatch(block)[1]
		items := strings.Split(inner, "[*]")
		var b strings.Builder
		b.WriteString("<ul>")
		for _, item := range items {
			item = strings.TrimSpace(item)
			if item != "" {
				b.WriteString("<li>" + item + "</li>")
			}
		}
		b.WriteString("</ul>")
		return b.String()
	})
	text = bbURLNamedRe.ReplaceAllStringFunc(text, func(m string) string {
		parts := bbURLNamedRe.FindStringSubmatch(m)
		if href, ok := safeMailLink(parts[1]); ok {
			return `<a href="` + href + `">` + parts[2] + "</a>"
		}
		return parts[2]
	})
	text = bbURLBareRe.ReplaceAllStringFunc(text, func(m string) string {
		parts := bbURLBareRe.FindStringSubmatch(m)
		if href, ok := safeMailLink(parts[1]); ok {
			return `<a href="` + href + `">` + parts[1] + "</a>"
		}
		return parts[1]
	})
	text = bbImgRe.ReplaceAllStringFunc(text, func(m string) string {
		parts := bbImgRe.FindStringSubmatch(m)
		if src, ok := safeMailLink(parts[1]); ok && !strings.HasPrefix(strings.ToLower(src), "mailto:") {
			return `<img src="` + src + `" alt="" style="max-width:100%">`
		}
		return ""
	})
	for _, tag := range bbSimpleTags {
		text = tag.re.ReplaceAllString(text, tag.open+"$1"+tag.shut)
	}
	text = bbAnyTagRe.ReplaceAllString(text, "")

	paragraphs := strings.Split(text, "\n\n")
	for i, p := range paragraphs {
		p = strings.ReplaceAll(strings.TrimSpace(p), "\n", "<br>")
		if p != "" && !strings.HasPrefix(p, "<ul>") && !strings.HasPrefix(p, "<blockquote>") && !strings.HasPrefix(p, "<pre>") {
			p = "<p>" + p + "</p>"
		}
		paragraphs[i] = p
	}
	return strings.Join(paragraphs, "\n")
}

// renderMailingBBCodeText is the plain-text alternative from the same
// source: links keep their target, list items become bullets, every
// other tag is stripped.
func renderMailingBBCodeText(source string) string {
	text := bbURLNamedRe.ReplaceAllStringFunc(source, func(m string) string {
		parts := bbURLNamedRe.FindStringSubmatch(m)
		if strings.TrimSpace(parts[1]) == strings.TrimSpace(parts[2]) {
			return parts[2]
		}
		return parts[2] + " (" + strings.TrimSpace(parts[1]) + ")"
	})
	text = bbURLBareRe.ReplaceAllString(text, "$1")
	text = bbImgRe.ReplaceAllString(text, "")
	text = strings.ReplaceAll(text, "[*]", "\n- ")
	text = bbAnyTagRe.ReplaceAllString(text, "")
	return strings.TrimSpace(text)
}

// renderCampaignLetter builds one recipient's letter: {nick}
// substitution, BBCode body in the shared wrapper, the mailing
// footer (why + unsubscribe), plain-text alternative, and the
// List-Unsubscribe headers.
func renderCampaignLetter(app core.App, subject, body string, recipient *core.Record, secret string) MailPayload {
	nick := recipient.GetString("nickname")
	subject = sanitizeMailSubject(strings.ReplaceAll(subject, "{nick}", nick))
	body = strings.ReplaceAll(body, "{nick}", nick)
	unsub := unsubscribeURL(app, secret, recipient.Id)
	appName := effectiveAppName(app)

	inner := renderMailingBBCodeHTML(body) +
		`<hr><p style="color:#64748b;font-size:13px">You received this announcement because you are a member of ` +
		template.HTMLEscapeString(appName) +
		`. <a href="` + template.HTMLEscapeString(unsub) + `">Unsubscribe from announcements</a>.</p>`
	html := wrapWithGlobalLayout(app, subject, inner)
	text := renderMailingBBCodeText(body) +
		"\n\n--\nYou received this announcement because you are a member of " + appName +
		".\nUnsubscribe from announcements: " + unsub

	settings := loadForumSettings(app)
	return MailPayload{
		RecipientID: recipient.Id,
		ToEmail:     recipient.Email(),
		Subject:     subject,
		BodyText:    text,
		BodyHTML:    html,
		Headers: map[string]string{
			"List-Unsubscribe":      "<" + unsub + ">",
			"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
		},
		FromAddress: settings.MailingFromAddress,
		ReplyTo:     settings.MailingReplyTo,
	}
}

// --- Campaign counters --------------------------------------------------------

type mailingCounters struct {
	Total     int `json:"recipients_total"`
	Sent      int `json:"sent"`
	Skipped   int `json:"skipped"`
	Failed    int `json:"failed"`
	Pending   int `json:"pending"`
	Cancelled int `json:"cancelled"`
}

// campaignCounters computes progress from the outbox rows. A skipped
// letter is stored as sent-with-reason (the outbox convention), so
// the split reads last_error.
func campaignCounters(app core.App, campaign *core.Record) mailingCounters {
	counters := mailingCounters{Total: len(decodeMailingStringList(campaign.Get("recipient_ids")))}
	events, err := app.FindAllRecords(outboxEventsCollectionName,
		dbx.HashExp{"campaign_id": campaign.Id})
	if err != nil {
		return counters
	}
	for _, event := range events {
		switch event.GetString("status") {
		case "sent":
			if strings.HasPrefix(event.GetString("last_error"), "skipped:") {
				counters.Skipped++
			} else {
				counters.Sent++
			}
		case "failed":
			counters.Failed++
		case "pending", "sending", "uncertain":
			counters.Pending++
		case "cancelled":
			counters.Cancelled++
		}
	}
	return counters
}

func decodeMailingStringList(raw any) []string {
	switch v := raw.(type) {
	case types.JSONRaw:
		var out []string
		_ = json.Unmarshal([]byte(v), &out)
		return out
	case string:
		var out []string
		_ = json.Unmarshal([]byte(v), &out)
		return out
	case []string:
		return v
	default:
		data, _ := json.Marshal(v)
		var out []string
		_ = json.Unmarshal(data, &out)
		return out
	}
}

func campaignPayload(app core.App, campaign *core.Record) map[string]any {
	var audience any
	if raw := campaign.Get("audience"); raw != nil {
		switch v := raw.(type) {
		case types.JSONRaw:
			_ = json.Unmarshal([]byte(v), &audience)
		case string:
			_ = json.Unmarshal([]byte(v), &audience)
		default:
			audience = v
		}
	}
	return map[string]any{
		"id":          campaign.Id,
		"subject":     campaign.GetString("subject"),
		"body":        campaign.GetString("body"),
		"audience":    audience,
		"status":      campaign.GetString("status"),
		"created_by":  campaign.GetString("created_by"),
		"created":     campaign.GetDateTime("created").String(),
		"started_at":  campaign.GetString("started_at"),
		"finished_at": campaign.GetString("finished_at"),
		"counters":    campaignCounters(app, campaign),
	}
}

// refreshCampaignStatus derives queued/sending/done from the queue
// after worker activity. Paused/cancelled/draft are operator states
// and are never overwritten here.
func refreshCampaignStatus(app core.App, campaignID string) error {
	if campaignID == "" {
		return nil
	}
	campaign, err := app.FindRecordById(mailCampaignsCollectionName, campaignID)
	if err != nil {
		return err
	}
	status := campaign.GetString("status")
	if status != "queued" && status != "sending" {
		return nil
	}
	counters := campaignCounters(app, campaign)
	next := "sending"
	if counters.Pending == 0 {
		next = "done"
		campaign.Set("finished_at", time.Now().UTC().Format(time.RFC3339))
	}
	if next != status || next == "done" {
		campaign.Set("status", next)
		return app.Save(campaign)
	}
	return nil
}

// campaignSkipReason re-checks the recipient at send time: opt-out,
// ban, pending, deletion and the undeliverable flag all stop a queued
// letter even though the launch snapshot addressed it.
func campaignSkipReason(app core.App, rec *core.Record) string {
	var payload MailPayload
	if raw := rec.Get("payload"); raw != nil {
		switch p := raw.(type) {
		case types.JSONRaw:
			_ = json.Unmarshal([]byte(p), &payload)
		case string:
			_ = json.Unmarshal([]byte(p), &payload)
		default:
			data, _ := json.Marshal(p)
			_ = json.Unmarshal(data, &payload)
		}
	}
	if payload.RecipientID == "" {
		return "unparseable campaign event"
	}
	user, err := app.FindRecordById(usersCollectionName, payload.RecipientID)
	if err != nil || user == nil {
		return "recipient gone"
	}
	if isUserDeleted(user) {
		return "account deleted"
	}
	switch user.GetString("status") {
	case string(auth.StatusBanned):
		return "account banned"
	case string(auth.StatusPending):
		return "account pending"
	}
	if user.GetBool("email_undeliverable") {
		return "address undeliverable"
	}
	if !announcementsEnabled(user) {
		return "announcements opted out"
	}
	return ""
}

// mailingAllowance is how many campaign letters may go out in this
// batch: the batch remainder, bounded by the hourly and daily caps
// minus what already went out in each window.
func mailingAllowance(hourlyCap, dailyCap, sentLastHour, sentToday, batchRemaining int) int {
	allowance := batchRemaining
	if left := hourlyCap - sentLastHour; left < allowance {
		allowance = left
	}
	if left := dailyCap - sentToday; left < allowance {
		allowance = left
	}
	if allowance < 0 {
		return 0
	}
	return allowance
}

// campaignSentSince counts actually-sent campaign letters in a window
// (skipped rows are sent-with-reason and never reached the provider).
func campaignSentSince(app core.App, since time.Time) int {
	events, err := app.FindAllRecords(outboxEventsCollectionName,
		dbx.HashExp{"event_type": mailCampaignEventType, "status": "sent"})
	if err != nil {
		return 0
	}
	count := 0
	for _, event := range events {
		if strings.HasPrefix(event.GetString("last_error"), "skipped:") {
			continue
		}
		sentAt, err := time.Parse(time.RFC3339, event.GetString("sent_at"))
		if err == nil && !sentAt.Before(since) {
			count++
		}
	}
	return count
}

// --- Admin handlers -----------------------------------------------------------

type mailingPreviewForm struct {
	Audience mailingAudience `json:"audience"`
	Page     int             `json:"page"`
	PerPage  int             `json:"per_page"`
	Search   string          `json:"search"`
}

// mailingAudiencePreviewHandler resolves the audience and returns
// counts plus one page of people (nick, role, status, badges — never
// email addresses).
func mailingAudiencePreviewHandler(e *core.RequestEvent) error {
	var form mailingPreviewForm
	if err := e.BindBody(&form); err != nil {
		return validationError("invalid request body")
	}
	res, err := resolveMailingAudience(e.App, form.Audience, time.Now())
	if err != nil {
		return err
	}

	search := strings.ToLower(strings.TrimSpace(form.Search))
	people := res.People
	if search != "" {
		filtered := make([]mailingPerson, 0, len(people))
		for _, person := range people {
			if strings.Contains(strings.ToLower(person.Record.GetString("nickname")), search) {
				filtered = append(filtered, person)
			}
		}
		people = filtered
	}
	perPage := form.PerPage
	if perPage < 5 || perPage > 50 {
		perPage = 20
	}
	page := form.Page
	if page < 1 {
		page = 1
	}
	total := len(people)
	start := (page - 1) * perPage
	if start > total {
		start = total
	}
	end := start + perPage
	if end > total {
		end = total
	}
	items := make([]map[string]any, 0, end-start)
	for _, person := range people[start:end] {
		user := person.Record
		items = append(items, map[string]any{
			"id":              user.Id,
			"nickname":        user.GetString("nickname"),
			"role":            user.GetString("role"),
			"status":          user.GetString("status"),
			"in_rules":        person.InRules,
			"manual_include":  person.ManualInclude,
			"manual_exclude":  person.ManualExclude,
			"hard_exclusions": person.HardExclusions,
			"selected":        person.Selected,
		})
	}

	roles, _ := e.App.FindAllRecords(rolesCollectionName)
	roleItems := make([]map[string]any, 0, len(roles))
	for _, role := range roles {
		roleID := role.GetString("role_id")
		roleItems = append(roleItems, map[string]any{
			"id":    roleID,
			"name":  role.GetString("name"),
			"count": res.RoleCounts[roleID],
		})
	}
	sort.Slice(roleItems, func(i, j int) bool {
		return roleItems[i]["id"].(string) < roleItems[j]["id"].(string)
	})

	return e.JSON(http.StatusOK, map[string]any{
		"counts": map[string]any{
			"rules":           res.RulesCount,
			"manual_included": res.ManualIncluded,
			"manual_excluded": res.ManualExcluded,
			"hard_excluded":   res.HardExcluded,
			"recipients":      len(res.Recipients),
		},
		"roles":      roleItems,
		"items":      items,
		"page":       page,
		"per_page":   perPage,
		"total":      total,
		"request_id": requestIDFrom(e),
	})
}

type mailingCampaignForm struct {
	Subject  string          `json:"subject"`
	Body     string          `json:"body"`
	Audience mailingAudience `json:"audience"`
}

func (f mailingCampaignForm) validate() error {
	if strings.TrimSpace(f.Subject) == "" || len(f.Subject) > 256 {
		return validationError("subject is required and must not exceed 256 characters")
	}
	if strings.TrimSpace(f.Body) == "" || len(f.Body) > 65536 {
		return validationError("body is required")
	}
	return f.Audience.validate()
}

func listMailCampaignsHandler(e *core.RequestEvent) error {
	campaigns, err := e.App.FindRecordsByFilter(mailCampaignsCollectionName, "", "-created", 100, 0)
	if err != nil {
		return internalError("failed to list campaigns", err)
	}
	items := make([]map[string]any, 0, len(campaigns))
	for _, campaign := range campaigns {
		if err := refreshCampaignStatus(e.App, campaign.Id); err != nil {
			return err
		}
		fresh, err := e.App.FindRecordById(mailCampaignsCollectionName, campaign.Id)
		if err == nil && fresh != nil {
			campaign = fresh
		}
		items = append(items, campaignPayload(e.App, campaign))
	}
	return e.JSON(http.StatusOK, map[string]any{"items": items, "request_id": requestIDFrom(e)})
}

func createMailCampaignHandler(e *core.RequestEvent) error {
	var form mailingCampaignForm
	if err := e.BindBody(&form); err != nil {
		return validationError("invalid request body")
	}
	if err := form.validate(); err != nil {
		return err
	}
	col, err := e.App.FindCollectionByNameOrId(mailCampaignsCollectionName)
	if err != nil {
		return internalError("mail_campaigns collection unavailable", err)
	}
	audienceRaw, _ := json.Marshal(form.Audience)
	campaign := core.NewRecord(col)
	campaign.Set("subject", strings.TrimSpace(form.Subject))
	campaign.Set("body", form.Body)
	campaign.Set("audience", types.JSONRaw(audienceRaw))
	campaign.Set("status", "draft")
	campaign.Set("created_by", e.Auth.Id)
	if err := e.App.Save(campaign); err != nil {
		return internalError("failed to create campaign", err)
	}
	return e.JSON(http.StatusCreated, map[string]any{
		"campaign":   campaignPayload(e.App, campaign),
		"request_id": requestIDFrom(e),
	})
}

func updateMailCampaignHandler(e *core.RequestEvent) error {
	campaign, err := e.App.FindRecordById(mailCampaignsCollectionName, e.Request.PathValue("id"))
	if err != nil || campaign == nil {
		return notFoundError("campaign not found")
	}
	if campaign.GetString("status") != "draft" {
		return conflictError("only a draft campaign can be edited")
	}
	var form mailingCampaignForm
	if err := e.BindBody(&form); err != nil {
		return validationError("invalid request body")
	}
	if err := form.validate(); err != nil {
		return err
	}
	audienceRaw, _ := json.Marshal(form.Audience)
	campaign.Set("subject", strings.TrimSpace(form.Subject))
	campaign.Set("body", form.Body)
	campaign.Set("audience", types.JSONRaw(audienceRaw))
	if err := e.App.Save(campaign); err != nil {
		return internalError("failed to update campaign", err)
	}
	return e.JSON(http.StatusOK, map[string]any{
		"campaign":   campaignPayload(e.App, campaign),
		"request_id": requestIDFrom(e),
	})
}

// launchMailCampaignHandler re-resolves the audience with the same
// code as preview, snapshots recipient ids, and queues one outbox
// event per recipient in one transaction.
func launchMailCampaignHandler(e *core.RequestEvent) error {
	campaign, err := e.App.FindRecordById(mailCampaignsCollectionName, e.Request.PathValue("id"))
	if err != nil || campaign == nil {
		return notFoundError("campaign not found")
	}
	if campaign.GetString("status") != "draft" {
		return conflictError("only a draft campaign can be launched")
	}
	var aud mailingAudience
	if raw := campaign.Get("audience"); raw != nil {
		switch v := raw.(type) {
		case types.JSONRaw:
			_ = json.Unmarshal([]byte(v), &aud)
		case string:
			_ = json.Unmarshal([]byte(v), &aud)
		default:
			data, _ := json.Marshal(v)
			_ = json.Unmarshal(data, &aud)
		}
	}
	res, err := resolveMailingAudience(e.App, aud, time.Now())
	if err != nil {
		return err
	}
	if len(res.Recipients) == 0 {
		return validationError("the audience resolves to zero recipients")
	}
	secret, err := mailingUnsubscribeSecret(e.App)
	if err != nil {
		return err
	}

	recipientIDs := make([]string, 0, len(res.Recipients))
	for _, recipient := range res.Recipients {
		recipientIDs = append(recipientIDs, recipient.Id)
	}
	idsRaw, _ := json.Marshal(recipientIDs)

	err = e.App.RunInTransaction(func(txApp core.App) error {
		fresh, err := txApp.FindRecordById(mailCampaignsCollectionName, campaign.Id)
		if err != nil || fresh == nil {
			return notFoundError("campaign not found")
		}
		if fresh.GetString("status") != "draft" {
			return conflictError("only a draft campaign can be launched")
		}
		for _, recipient := range res.Recipients {
			payload := renderCampaignLetter(txApp, fresh.GetString("subject"), fresh.GetString("body"), recipient, secret)
			dedupe := fmt.Sprintf("campaign:%s:%s", fresh.Id, recipient.Id)
			if err := enqueueCampaignEvent(txApp, dedupe, fresh.Id, payload); err != nil {
				return err
			}
		}
		fresh.Set("recipient_ids", types.JSONRaw(idsRaw))
		fresh.Set("status", "queued")
		fresh.Set("started_at", time.Now().UTC().Format(time.RFC3339))
		if err := txApp.Save(fresh); err != nil {
			return internalError("failed to launch campaign", err)
		}
		_ = recordAuditLog(txApp, "mailing_campaign_launched", e.Auth.Id, map[string]any{
			"campaign_id": fresh.Id,
			"subject":     fresh.GetString("subject"),
			"recipients":  len(recipientIDs),
		})
		return nil
	})
	if err != nil {
		return err
	}
	fresh, _ := e.App.FindRecordById(mailCampaignsCollectionName, campaign.Id)
	return e.JSON(http.StatusOK, map[string]any{
		"campaign":   campaignPayload(e.App, fresh),
		"request_id": requestIDFrom(e),
	})
}

// setCampaignPendingStatus flips every pending event of a campaign to
// the given status (cancelled on pause/cancel, back to pending on
// resume) and returns how many rows moved.
func setCampaignPendingStatus(txApp core.App, campaignID, from, to string) (int, error) {
	events, err := txApp.FindAllRecords(outboxEventsCollectionName,
		dbx.HashExp{"campaign_id": campaignID, "status": from})
	if err != nil {
		return 0, internalError("failed to load campaign events", err)
	}
	for _, event := range events {
		event.Set("status", to)
		if to == "pending" {
			event.Set("next_attempt_at", "")
		}
		if err := txApp.Save(event); err != nil {
			return 0, internalError("failed to update campaign event", err)
		}
	}
	return len(events), nil
}

func pauseMailCampaignHandler(e *core.RequestEvent) error {
	return transitionMailCampaign(e, "pause")
}

func resumeMailCampaignHandler(e *core.RequestEvent) error {
	return transitionMailCampaign(e, "resume")
}

func cancelMailCampaignHandler(e *core.RequestEvent) error {
	return transitionMailCampaign(e, "cancel")
}

func transitionMailCampaign(e *core.RequestEvent, action string) error {
	campaign, err := e.App.FindRecordById(mailCampaignsCollectionName, e.Request.PathValue("id"))
	if err != nil || campaign == nil {
		return notFoundError("campaign not found")
	}
	status := campaign.GetString("status")
	var next string
	switch action {
	case "pause":
		if status != "queued" && status != "sending" {
			return conflictError("only a queued or sending campaign can be paused")
		}
		next = "paused"
	case "resume":
		if status != "paused" {
			return conflictError("only a paused campaign can be resumed")
		}
		next = "queued"
	case "cancel":
		if status == "done" || status == "cancelled" {
			return conflictError("a finished campaign cannot be cancelled")
		}
		next = "cancelled"
	}

	err = e.App.RunInTransaction(func(txApp core.App) error {
		fresh, err := txApp.FindRecordById(mailCampaignsCollectionName, campaign.Id)
		if err != nil || fresh == nil {
			return notFoundError("campaign not found")
		}
		moved := 0
		if action == "resume" {
			moved, err = setCampaignPendingStatus(txApp, fresh.Id, "cancelled", "pending")
		} else {
			moved, err = setCampaignPendingStatus(txApp, fresh.Id, "pending", "cancelled")
		}
		if err != nil {
			return err
		}
		fresh.Set("status", next)
		if action == "cancel" {
			fresh.Set("finished_at", time.Now().UTC().Format(time.RFC3339))
		}
		if err := txApp.Save(fresh); err != nil {
			return internalError("failed to update campaign", err)
		}
		auditDetails := map[string]any{
			"campaign_id": fresh.Id,
			"subject":     fresh.GetString("subject"),
			"moved":       moved,
		}
		switch action {
		case "pause":
			_ = recordAuditLog(txApp, "mailing_campaign_paused", e.Auth.Id, auditDetails)
		case "resume":
			_ = recordAuditLog(txApp, "mailing_campaign_resumed", e.Auth.Id, auditDetails)
		case "cancel":
			_ = recordAuditLog(txApp, "mailing_campaign_cancelled", e.Auth.Id, auditDetails)
		}
		return nil
	})
	if err != nil {
		return err
	}
	fresh, _ := e.App.FindRecordById(mailCampaignsCollectionName, campaign.Id)
	return e.JSON(http.StatusOK, map[string]any{
		"campaign":   campaignPayload(e.App, fresh),
		"request_id": requestIDFrom(e),
	})
}

// mailingPreviewEmailHandler renders the letter in the shared wrapper
// for the caller (dry-run): no queue, no send.
func mailingPreviewEmailHandler(e *core.RequestEvent) error {
	var form mailingCampaignForm
	if err := e.BindBody(&form); err != nil {
		return validationError("invalid request body")
	}
	if strings.TrimSpace(form.Subject) == "" || strings.TrimSpace(form.Body) == "" {
		return validationError("subject and body are required")
	}
	secret, err := mailingUnsubscribeSecret(e.App)
	if err != nil {
		return err
	}
	letter := renderCampaignLetter(e.App, form.Subject, form.Body, e.Auth, secret)
	return e.JSON(http.StatusOK, map[string]any{
		"subject":    letter.Subject,
		"html":       letter.BodyHTML,
		"text":       letter.BodyText,
		"request_id": requestIDFrom(e),
	})
}

// mailingTestSendHandler queues one test letter to the caller only.
func mailingTestSendHandler(e *core.RequestEvent) error {
	var form mailingCampaignForm
	if err := e.BindBody(&form); err != nil {
		return validationError("invalid request body")
	}
	if strings.TrimSpace(form.Subject) == "" || strings.TrimSpace(form.Body) == "" {
		return validationError("subject and body are required")
	}
	if e.Auth.Email() == "" {
		return validationError("your account has no email address")
	}
	secret, err := mailingUnsubscribeSecret(e.App)
	if err != nil {
		return err
	}
	letter := renderCampaignLetter(e.App, "[Test] "+form.Subject, form.Body, e.Auth, secret)
	dedupe := fmt.Sprintf("campaign-test:%s:%d", e.Auth.Id, time.Now().UnixNano())
	if err := enqueueOutboxEvent(e.App, dedupe, mailCampaignTestEventType, letter); err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"queued": true, "request_id": requestIDFrom(e)})
}

type mailingSettingsForm struct {
	HourlyCap   *int   `json:"hourly_cap"`
	DailyCap    *int   `json:"daily_cap"`
	FromAddress string `json:"from_address"`
	ReplyTo     string `json:"reply_to"`
}

func mailingSettingsPayload(app core.App) map[string]any {
	settings := loadForumSettings(app)
	return map[string]any{
		"hourly_cap":   settings.MailingHourlyCap,
		"daily_cap":    settings.MailingDailyCap,
		"from_address": settings.MailingFromAddress,
		"reply_to":     settings.MailingReplyTo,
	}
}

func getMailingSettingsHandler(e *core.RequestEvent) error {
	return e.JSON(http.StatusOK, map[string]any{
		"settings":   mailingSettingsPayload(e.App),
		"request_id": requestIDFrom(e),
	})
}

func updateMailingSettingsHandler(e *core.RequestEvent) error {
	var form mailingSettingsForm
	if err := e.BindBody(&form); err != nil {
		return validationError("invalid request body")
	}
	for _, addr := range []string{form.FromAddress, form.ReplyTo} {
		if strings.TrimSpace(addr) != "" {
			if _, err := mail.ParseAddress(strings.TrimSpace(addr)); err != nil {
				return validationError("from_address and reply_to must be valid email addresses or empty")
			}
		}
	}
	record, err := e.App.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		return internalError("forum settings row is missing", err)
	}
	if form.HourlyCap != nil {
		record.Set("mailing_hourly_cap", clampMailingCap(*form.HourlyCap))
	}
	if form.DailyCap != nil {
		record.Set("mailing_daily_cap", clampMailingCap(*form.DailyCap))
	}
	record.Set("mailing_from_address", strings.TrimSpace(form.FromAddress))
	record.Set("mailing_reply_to", strings.TrimSpace(form.ReplyTo))
	if err := e.App.Save(record); err != nil {
		return internalError("failed to save mailing settings", err)
	}
	return e.JSON(http.StatusOK, map[string]any{
		"settings":   mailingSettingsPayload(e.App),
		"request_id": requestIDFrom(e),
	})
}
