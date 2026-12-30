package pocketbase

// Server-side forum limits (migration 1767800000).
//
// The admin panel is supposed to control the post limit and the page size, but
// until this existed those values lived only in the browser's localStorage.
// Two consequences made that untenable: an admin's change applied to their own
// browser only, and the server enforced a different number entirely
// (forum.MaxPostsPerTopic) from the one every reader was shown.
//
// So the limits are read from a single-row collection and clamped to the
// ceilings in internal/auth. A missing or unreadable row yields the defaults,
// which is deliberate: a forum whose settings row was lost must still accept
// replies. Failing closed here would turn a data problem into an outage.

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/SherClockHolmes/webpush-go"
	"github.com/SiJunma/aerun/backend/internal/auth"
)

const forumSettingsCollectionName = "forum_settings"

// forumSettingsID is the fixed id of the single settings row, mirroring the
// migration. A literal, so the read is a primary-key lookup.
const forumSettingsID = "forumsettings01"

// defaultMaxCharsPerPost matches the admin panel's initial maxCharsPerPost and
// the seed value the migration writes. Declared here rather than imported from
// internal/migrations so the platform adapter keeps no dependency on the
// migration package (which would invert the layering migrations themselves
// already point at).
const defaultMaxCharsPerPost = 15000

// forumSettings holds the effective, clamped limits.
type forumSettings struct {
	MaxPostsPerTopic int
	PostsPerPage     int
	// TopicsPerPage governs every LIST OF TOPICS. Separate from PostsPerPage
	// because a topic row and a post row are not the same height, and one shared
	// number would have to be wrong for one of them.
	TopicsPerPage int

	// MaxCharactersPerUser caps how many masks (characters) ONE account may
	// hold. It arrives with 1770000013 and replaces the compiled constant
	// that used to sit in characters.go, so the admin panel owns the number
	// the forum enforces.
	MaxCharactersPerUser int

	// The fields below arrive with 1768800000, which moved the admin panel's
	// global settings out of each browser's localStorage. They live here rather
	// than in a second struct so there is exactly one read of the settings row:
	// the access guards, the API snapshot and the mail templates all take their
	// answer from this one function.
	RegistrationEnabled      bool
	RequireApproval          bool
	WhitelistMode            bool
	MaintenanceMode          bool
	MaxCharsPerPost          int
	EnableReputation         bool
	ReputationStyle          string
	EnableCharacters         bool
	EnableDice               bool
	EnableReactions          bool
	EnableGameTopics         bool
	ShowGamePostCountInPosts bool
	// EnableEconomy is the economy master toggle (migration 1799300000).
	// The currency CONFIG lives in economy_settings; this one bit owns
	// "feature on/off" and is written through the generic admin settings
	// write (Настройки → Возможности, §2). Default false: the feature is
	// never on by upgrade.
	EnableEconomy bool
	// EnableRewards is the rewards master toggle (migration 1800800000):
	// AWARDS only since the inventory split (migration 1801800000), a
	// system separate from the economy and from the inventory — each
	// works with the others off. Seeded by 1800800000 from the old
	// enable_awards / enable_inventory sub-toggles under a live economy
	// master. Default false on a pre-migration row, exactly like
	// EnableEconomy.
	EnableRewards bool
	// EnableInventory is the inventory master toggle (migration
	// 1801800000): item definitions, member inventories, gifts,
	// equipment and the equipped showcase. The migration seeds it from
	// EnableRewards on first creation, so a forum that had rewards on
	// keeps its inventory; a row predating the column reads the same
	// fallback (see loadForumSettings). After that the two toggles are
	// independent in both directions.
	EnableInventory bool
	// EnableAchievements is the achievements master toggle (migration
	// 1800900000): badges with optional payload legs, a system separate
	// from both the economy and rewards — it works with both off.
	// Seeded OFF (opt-in); a pre-migration row reads false.
	EnableAchievements bool
	// EnablePostPremoderation is the master premoderation toggle
	// (migration 1799300000, PLAN_Post_Premoderation.md §0). Off by default:
	// while off no post is born pending, the queue is not shown, and any
	// rows already pending stay exactly as they are. The field is absent
	// from the defaults literal above on purpose — the zero value IS the
	// off default, and a pre-migration row reads false here too.
	EnablePostPremoderation bool
	// EnableBlacklist is the blacklist & content-filters master toggle
	// (migration 1800600000, CONCEPT_Blacklist.md + 2026-12-17 toggle
	// decision). Default ON (seeded by the migration): a personal
	// comfort feature changes no public surface until a member blocks
	// someone. Off hides every surface and stops enforcement; stored
	// rows survive, so re-enabling restores lists as they were.
	EnableBlacklist bool
	// EnableTopPage is the public Top page switch (migration
	// 1801000000, PLAN_TOP_PAGE.md). Seeded OFF: the page publishes
	// aggregates, money included, so enabling it is a deliberate
	// admin act. TopPageConfig is the raw JSON of the narrowing
	// configurator ({order, disabled}); tops.go decodes and
	// normalizes it, a malformed value reads as the full catalog.
	EnableTopPage bool
	TopPageConfig string
	// ForumTimezone is the ONE general forum timezone (migration
	// 1801000000): every date range and timer is tied to it, and it
	// affects only ranges/timers — displayed timestamps stay in the
	// reader's timezone and stored instants stay UTC. It used to
	// live in economy_settings while only economy day boundaries
	// consumed it; backups keep their own timezone on purpose.
	ForumTimezone string
	// ShowEditedNote is the global gate for the "(edited …)" mark on posts:
	// when it is off, the mark is hidden everywhere, even in topics whose
	// own show_edited_note allows it.
	ShowEditedNote        bool
	AllowGifAvatars       bool
	AllowGifInPosts       bool
	AllowUserCustomDesign bool
	DefaultDesignID       string
	FaviconURL            string
	SpinnerURL            string
	// NavbarLogoURL is the host-agnostic /api/files reference to the
	// admin-uploaded navbar logo (migration 1798300000), shown in the top
	// bar in place of the home icon. Empty means "no custom logo" and the
	// frontend renders the icon instead. Settings-row only: unlike the
	// favicon/spinner there is no per-design overwrite.
	NavbarLogoURL string

	// DesignForceEnabled / DesignForceVersion are the force marker
	// (migration 1796077205): the forced design is the current
	// DefaultDesignID, and these two fields only say whether a force is
	// active and which enable it was. Only the force endpoint writes
	// them; the generic admin settings write has no allowlist entry.
	DesignForceEnabled bool
	DesignForceVersion int

	// NoAvatarAvatarURL and GuestAvatarURL are the host-agnostic /api/files
	// references to the admin-uploaded placeholder images (migration
	// 1769400000, renamed from deleted_avatar by 1781000013): the avatar
	// shown for an account without an avatar and the one shown for a guest.
	// Empty means "no custom image uploaded", and the frontend falls
	// back to its neutral default (identity.js). They live here rather than in a
	// second struct so the public settings snapshot and the admin panel read the
	// same row the rest of the settings come from.
	NoAvatarAvatarURL string
	GuestAvatarURL    string

	// EmailTemplates is the raw JSON of forum_settings.email_templates
	// (migration 1769300000): a map of mail type -> {subject, body}. The
	// resolver loadEmailTemplates reads it from here rather than issuing a
	// second query, so every mail path sees the same snapshot of the row as
	// the access guards. Read-only by construction: nothing in this package
	// writes it back, which is what makes an admin's edit survive restarts
	// the same way SMTP settings do.
	EmailTemplates string

	// VAPID keys for Web Push (migration 1780100000)
	VAPIDPublicKey  string
	VAPIDPrivateKey string
	PushEnabled     bool

	// PWA manifest values (migration 1780100001). The manifest is served
	// dynamically from these columns instead of a hardcoded file in public/,
	// so the admin panel owns the name, the description and the icons.
	// Empty means "use the built-in default below", so a forum that
	// upgraded before anyone opened the panel keeps the manifest it had.
	PWAName              string
	PWAShortName         string
	PWADescription       string
	PWAIcon192URL        string
	PWAIcon512URL        string
	PWAIconMaskableURL   string
	PWAIconAppleTouchURL string
	PWAIconBadgeURL      string

	// SEO / social meta (migration 1802100000), injected into the SPA
	// shell by getIndexHTMLHandler. Empty = built-in defaults.
	MetaDescriptionRu string
	MetaDescriptionEn string
	MetaOgImageURL    string
	// Discoverability (migration 1802200000). SeoAllowIndexing false
	// (the default, incl. pre-migration rows) keeps the forum noindex
	// and robots.txt fully disallowed — the historical behaviour.
	// LlmsTxt is the admin-owned /llms.txt body; empty = generated stub.
	SeoAllowIndexing bool
	LlmsTxt          string

	// GatePages is the gate-page customisation config (migration
	// 1797500000, Sprint 4): page-keyed JSON, decoded defensively — a
	// malformed stored value reads as {} (defaults), never as garbage
	// the renderer would have to guess at.
	GatePages map[string]any

	// Maintenance fallback (migration 1797500000): the white-wall note
	// the panel has carried all along. ShowMaintenanceMessage is the
	// switch; MaintenanceMessage is the bilingual {en, ru} leaf map the
	// panel writes (decoded like every other bilingual settings leaf).
	ShowMaintenanceMessage bool
	MaintenanceMessage     map[string]any

	// Backup configuration and run state (migration 1799000000,
	// PLAN_Admin_Backups.md phases 1-2). InstanceID is the stable
	// per-install identifier the backup manifest carries as forum_id.
	// The LastRun*/LastSuccessAt fields are DISPLAY state written by the
	// scheduler after each attempt -- never configuration, and the
	// generic settings write has no allowlist entry for them.
	InstanceID             string
	BackupRetentionCount   int
	AutoBackupEnabled      bool
	AutoBackupFrequency    string
	AutoBackupIntervalDays int
	AutoBackupTime         string
	AutoBackupWeekday      int
	AutoBackupTimezone     string
	// Mass mailing (migration 1800500000, CONCEPT_MASS_MAILING.md):
	// campaign throttle caps, an optional separate From / Reply-To for
	// campaigns, and the server-only unsubscribe HMAC secret. The
	// secret is read here and nowhere else; it is never part of any
	// settings snapshot served to the client.
	MailingHourlyCap         int
	MailingDailyCap          int
	MailingFromAddress       string
	MailingReplyTo           string
	MailingUnsubscribeSecret string

	BackupLastRunAt     string
	BackupLastRunStatus string
	BackupLastRunError  string
	BackupLastSuccessAt string
}

// Default PWA manifest values: what the hardcoded public/manifest.webmanifest
// served before 1780100001, so an unconfigured forum keeps its old manifest.
const (
	defaultPWAName        = "Aerun — Текстовая ролевая игра"
	defaultPWAShortName   = "Aerun"
	defaultPWADescription = "Форум текстовых ролевых игр, авторского творчества и общения"
)

// pwaManifestSettings resolves the effective PWA values: the stored column
// when set, the built-in default otherwise.
func (s forumSettings) pwaName() string {
	if s.PWAName != "" {
		return s.PWAName
	}
	return defaultPWAName
}

func (s forumSettings) pwaShortName() string {
	if s.PWAShortName != "" {
		return s.PWAShortName
	}
	return defaultPWAShortName
}

func (s forumSettings) pwaDescription() string {
	if s.PWADescription != "" {
		return s.PWADescription
	}
	return defaultPWADescription
}

// ensureVAPIDKeys generates and saves VAPID keys if they don't exist.
// Called at startup to ensure the forum has valid push keys.
func ensureVAPIDKeys(app core.App) error {
	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		// No settings row yet - will be created on first admin settings save
		return nil
	}

	publicKey := record.GetString("vapid_public_key")
	privateKey := record.GetString("vapid_private_key")

	if publicKey != "" && privateKey != "" {
		return nil // Already configured
	}

	// Generate new VAPID keys. webpush.GenerateVAPIDKeys returns (privateKey, publicKey, err).
	var genErr error
	privateKey, publicKey, genErr = webpush.GenerateVAPIDKeys()
	if genErr != nil {
		return genErr
	}

	record.Set("vapid_public_key", publicKey)
	record.Set("vapid_private_key", privateKey)
	// Push enabled by default
	if !record.GetBool("push_enabled") {
		record.Set("push_enabled", true)
	}

	return app.Save(record)
}

// loadForumSettings reads the singleton row and clamps it.
//
// Both reads are tolerant by design: an absent collection (a database created
// before this migration ran, or a unit test with a partial schema) and an
// absent row are the same condition here — "no configuration" — and both
// produce the defaults. The clamp then guarantees a configured value can never
// escape the build's ceilings, so this is the single place the ceiling is
// enforced on the read path.
func loadForumSettings(app core.App) forumSettings {
	settings := forumSettings{
		MaxPostsPerTopic:     auth.DefaultMaxPostsPerTopic,
		PostsPerPage:         auth.DefaultPostsPerPage,
		TopicsPerPage:        auth.DefaultTopicsPerPage,
		MaxCharactersPerUser: auth.DefaultMaxCharactersPerUser,
		// The defaults below are what the admin panel displayed as its initial
		// state before 1768800000, so an untouched forum behaves identically
		// after the move. Registration and every feature stay ON: defaulting a
		// feature OFF would silently delete it from every deployment that
		// upgraded without anyone opening the panel.
		RegistrationEnabled: true,
		RequireApproval:     true,
		MaxCharsPerPost:     defaultMaxCharsPerPost,
		EnableReputation:    true,
		ReputationStyle:     "both",
		EnableCharacters:    true,
		EnableDice:          true,
		EnableReactions:     true,
		// The "(edited …)" mark shows by default, as it always did; the
		// admin turns it off explicitly, it is never off by upgrade.
		ShowEditedNote:        true,
		EnableBlacklist:       true,
		AllowGifAvatars:       true,
		AllowGifInPosts:       true,
		AllowUserCustomDesign: true,
		// Backup defaults (migration 1799000000 seeds the same values;
		// they are repeated here because a pre-migration database reads
		// 0/"" for every one of these columns, and 0 retention must never
		// mean "keep nothing" -- the clamp below turns it into the
		// default instead).
		MailingHourlyCap:       defaultMailingHourlyCap,
		MailingDailyCap:        defaultMailingDailyCap,
		BackupRetentionCount:   defaultBackupRetentionCount,
		AutoBackupFrequency:    "daily",
		AutoBackupIntervalDays: 7,
		AutoBackupTime:         "03:00",
		AutoBackupTimezone:     "America/Toronto",
		ForumTimezone:          "UTC",
	}

	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		return settings
	}
	settings.MaxPostsPerTopic = auth.ClampMaxPostsPerTopic(record.GetInt("max_posts_per_topic"))
	settings.PostsPerPage = auth.ClampPostsPerPage(record.GetInt("posts_per_page"))
	// GetInt returns 0 for a row written before this field existed, and
	// ClampTopicsPerPage reads 0 as "unset" — so a pre-migration database picks
	// up the default here rather than clamping to a floor of 1.
	settings.TopicsPerPage = auth.ClampTopicsPerPage(record.GetInt("topics_per_page"))

	// The mask cap. A row written before 1770000013 has no value here, and
	// GetInt reads that as 0 — which ClampMaxCharactersPerUser turns into the
	// default rather than into the floor, so an un-migrated row does not
	// silently cap masks at one.
	settings.MaxCharactersPerUser = auth.ClampMaxCharactersPerUser(record.GetInt("max_characters_per_user"))

	settings.RegistrationEnabled = record.GetBool("registration_enabled")
	settings.RequireApproval = record.GetBool("require_approval")
	settings.WhitelistMode = record.GetBool("whitelist_mode")
	settings.MaintenanceMode = record.GetBool("maintenance_mode")
	settings.EnableReputation = record.GetBool("enable_reputation")
	settings.EnableCharacters = record.GetBool("enable_characters")
	settings.EnableDice = record.GetBool("enable_dice")
	settings.EnableReactions = record.GetBool("enable_reactions")
	settings.EnableGameTopics = record.GetBool("enable_game_topics")
	settings.ShowGamePostCountInPosts = record.GetBool("show_game_post_count_in_posts")
	settings.EnableEconomy = record.GetBool("enable_economy")
	settings.EnableRewards = record.GetBool("enable_rewards")
	// Pre-1801800000 row: no column yet, so the inventory follows
	// rewards — exactly the state the migration will seed. Field
	// presence disambiguates an explicit admin off (the blacklist
	// pattern below).
	if record.Collection().Fields.GetByName("enable_inventory") != nil {
		settings.EnableInventory = record.GetBool("enable_inventory")
	} else {
		settings.EnableInventory = settings.EnableRewards
	}
	settings.EnableAchievements = record.GetBool("enable_achievements")
	settings.EnablePostPremoderation = record.GetBool("enable_post_premoderation")
	// A pre-migration row has no column and reads false; the migration
	// seeds the singleton true, so only an explicit admin off reads off
	// once the column exists. Field presence disambiguates.
	if record.Collection().Fields.GetByName("enable_blacklist") != nil {
		settings.EnableBlacklist = record.GetBool("enable_blacklist")
	}
	settings.EnableTopPage = record.GetBool("enable_top_page")
	if v := strings.TrimSpace(record.GetString("forum_timezone")); v != "" {
		settings.ForumTimezone = v
	}
	switch v := record.Get("top_page_config").(type) {
	case string:
		settings.TopPageConfig = v
	case types.JSONRaw:
		settings.TopPageConfig = string(v)
	case []byte:
		settings.TopPageConfig = string(v)
	default:
		if v != nil {
			if b, err := json.Marshal(v); err == nil {
				settings.TopPageConfig = string(b)
			}
		}
	}
	settings.ShowEditedNote = record.GetBool("show_edited_note")
	settings.AllowGifAvatars = record.GetBool("allow_gif_avatars")
	settings.AllowGifInPosts = record.GetBool("allow_gif_in_posts")
	settings.AllowUserCustomDesign = record.GetBool("allow_user_custom_design")
	settings.DefaultDesignID = record.GetString("default_design_id")
	settings.DesignForceEnabled = record.GetBool("design_force_enabled")
	settings.DesignForceVersion = record.GetInt("design_force_version")
	settings.FaviconURL = record.GetString("favicon_url")
	settings.SpinnerURL = record.GetString("spinner_url")
	settings.NavbarLogoURL = record.GetString("navbar_logo_url")
	settings.NoAvatarAvatarURL = record.GetString("no_avatar_url")
	settings.GuestAvatarURL = record.GetString("guest_avatar_url")
	settings.VAPIDPublicKey = record.GetString("vapid_public_key")
	settings.VAPIDPrivateKey = record.GetString("vapid_private_key")
	settings.PushEnabled = record.GetBool("push_enabled")
	settings.PWAName = record.GetString("pwa_name")
	settings.PWAShortName = record.GetString("pwa_short_name")
	settings.PWADescription = record.GetString("pwa_description")
	settings.PWAIcon192URL = record.GetString("pwa_icon_192_url")
	settings.PWAIcon512URL = record.GetString("pwa_icon_512_url")
	settings.PWAIconMaskableURL = record.GetString("pwa_icon_maskable_url")
	settings.PWAIconAppleTouchURL = record.GetString("pwa_icon_apple_touch_url")
	settings.PWAIconBadgeURL = record.GetString("pwa_icon_badge_url")
	settings.MetaDescriptionRu = record.GetString("meta_description_ru")
	settings.MetaDescriptionEn = record.GetString("meta_description_en")
	settings.MetaOgImageURL = record.GetString("meta_og_image_url")
	settings.SeoAllowIndexing = record.GetBool("seo_allow_indexing")
	settings.LlmsTxt = record.GetString("llms_txt")
	if v := record.GetString("reputation_style"); v != "" {
		settings.ReputationStyle = v
	}
	// 0 is a deliberate admin choice meaning "unlimited" — the label the admin
	// panel has always shown ("0 = unlimited") and the value the Firestore
	// legacy export carried. It must survive the read: only an ABSENT column
	// (a schema older than 1768800000) falls back to the default. GetInt reads
	// 0 for both shapes, so the field's presence is what disambiguates them.
	if n := record.GetInt("max_chars_per_post"); n > 0 || unlimitedCharsPerPost(record) {
		settings.MaxCharsPerPost = n
	}
	settings.GatePages = decodeGatePages(record)
	settings.ShowMaintenanceMessage = record.GetBool("show_maintenance_message")
	settings.MaintenanceMessage = decodeBilingualMap(record.Get("maintenance_message"))
	// Backup configuration (migration 1799000000). Every read is clamped
	// or defaulted: a pre-migration row reads 0/"" everywhere, and 0
	// retention would mean "keep nothing" -- the clamp turns it into the
	// plan default instead. The run-state strings travel as stored.
	if n := record.GetInt("mailing_hourly_cap"); n > 0 {
		settings.MailingHourlyCap = clampMailingCap(n)
	}
	if n := record.GetInt("mailing_daily_cap"); n > 0 {
		settings.MailingDailyCap = clampMailingCap(n)
	}
	settings.MailingFromAddress = strings.TrimSpace(record.GetString("mailing_from_address"))
	settings.MailingReplyTo = strings.TrimSpace(record.GetString("mailing_reply_to"))
	settings.MailingUnsubscribeSecret = strings.TrimSpace(record.GetString("mailing_unsubscribe_secret"))
	settings.InstanceID = record.GetString("instance_id")
	if n := record.GetInt("backup_retention_count"); n > 0 {
		settings.BackupRetentionCount = clampBackupRetention(n)
	}
	settings.AutoBackupEnabled = record.GetBool("auto_backup_enabled")
	if v := strings.TrimSpace(record.GetString("auto_backup_frequency")); v != "" {
		settings.AutoBackupFrequency = v
	}
	if n := record.GetInt("auto_backup_interval_days"); n > 0 {
		settings.AutoBackupIntervalDays = clampAutoBackupIntervalDays(n)
	}
	if v := strings.TrimSpace(record.GetString("auto_backup_time")); v != "" {
		settings.AutoBackupTime = v
	}
	if v := record.GetInt("auto_backup_weekday"); v >= 0 && v <= 6 {
		settings.AutoBackupWeekday = v
	}
	if v := strings.TrimSpace(record.GetString("auto_backup_timezone")); v != "" {
		settings.AutoBackupTimezone = v
	}
	settings.BackupLastRunAt = record.GetString("backup_last_run_at")
	settings.BackupLastRunStatus = record.GetString("backup_last_run_status")
	settings.BackupLastRunError = record.GetString("backup_last_run_error")
	settings.BackupLastSuccessAt = record.GetString("backup_last_success_at")
	rawTemplates := record.Get("email_templates")
	switch v := rawTemplates.(type) {
	case string:
		settings.EmailTemplates = v
	case types.JSONRaw:
		settings.EmailTemplates = string(v)
	case []byte:
		settings.EmailTemplates = string(v)
	default:
		if v != nil {
			if b, err := json.Marshal(v); err == nil {
				settings.EmailTemplates = string(b)
			}
		}
	}
	return settings
}

// forumLocation resolves the general forum timezone, falling back to
// UTC for an unknown name (a broken setting must degrade day
// boundaries, never crash a range computation). The settings write
// validates the IANA name on the way in.
func (s forumSettings) forumLocation() *time.Location {
	if s.ForumTimezone == "" {
		return time.UTC
	}
	if loc, err := time.LoadLocation(s.ForumTimezone); err == nil {
		return loc
	}
	return time.UTC
}

// decodeBilingualMap normalises a stored bilingual leaf ({en, ru}) the
// same way decodeSettings does: JSONRaw / []byte / string / map all land
// as a plain map; anything else is an empty map.
func decodeBilingualMap(value any) map[string]any {
	out := map[string]any{}
	if value == nil {
		return out
	}
	switch v := value.(type) {
	case map[string]any:
		for key, val := range v {
			out[key] = val
		}
		return out
	case types.JSONRaw:
		decoded := map[string]any{}
		if err := json.Unmarshal(v, &decoded); err == nil {
			for key, val := range decoded {
				out[key] = val
			}
		}
		return out
	case []byte:
		decoded := map[string]any{}
		if err := json.Unmarshal(v, &decoded); err == nil {
			for key, val := range decoded {
				out[key] = val
			}
		}
		return out
	case string:
		decoded := map[string]any{}
		if err := json.Unmarshal([]byte(v), &decoded); err == nil {
			for key, val := range decoded {
				out[key] = val
			}
		}
		return out
	default:
		return out
	}
}

// decodeGatePages reads the gate_pages JSON column into a plain map.
// PocketBase surfaces JSON fields as types.JSONRaw, exactly like
// users.settings in access_routes.go — the same normalisation applies.
// Any surprise (missing column, bad JSON, non-object) reads as {}: the
// gate pages fall back to the dictionary defaults rather than failing.
func decodeGatePages(record *core.Record) map[string]any {
	out := map[string]any{}
	if record.Collection().Fields.GetByName("gate_pages") == nil {
		return out
	}
	var raw []byte
	switch v := record.Get("gate_pages").(type) {
	case nil:
		return out
	case types.JSONRaw:
		raw = v
	case []byte:
		raw = v
	case string:
		raw = []byte(v)
	case map[string]any:
		for key, val := range v {
			out[key] = val
		}
		return out
	default:
		return out
	}
	if len(raw) == 0 {
		return out
	}
	decoded := map[string]any{}
	if err := json.Unmarshal(raw, &decoded); err != nil {
		return out
	}
	for key, val := range decoded {
		out[key] = val
	}
	return out
}

// unlimitedCharsPerPost reports whether the row's max_chars_per_post column
// exists and the admin's stored 0 must be honored as "unlimited" rather than
// collapsed into the default. A schema without the column (a pre-1768800000
// database) keeps the default: its 0 means "unset", not a choice.
func unlimitedCharsPerPost(record *core.Record) bool {
	return record.Collection().Fields.GetByName("max_chars_per_post") != nil
}

// isTopicOpeningPost reports whether postID is the earliest published post in
// its topic.
//
// The comparison is delegated to SQL with the SAME `ORDER BY` the feed uses —
// `created ASC, id ASC` — rather than being reimplemented in Go. That is the
// whole point: a first-post check that disagreed with the feed's ordering is
// exactly how the 2026-09-30 incident deleted a whole topic, because the client
// and the server each decided "is this the first post?" independently.
//
// Comparing the timestamps in Go instead (as formatted strings) looks
// equivalent and is not: when two posts land in the same millisecond the whole
// decision rests on the id tie-breaker, and a string comparison of timestamps
// that ties or truncates differently from SQL silently promotes a reply to
// "first post" — refusing a legitimate delete with 409, or worse, permitting
// the deletion of a real opening post. One ordering, evaluated once, by the
// database.
//
// Drafts are excluded by the same predicate the feed uses: a draft is not in
// the feed, so it can neither be nor displace the opening post.
//
// PREMODERATION adds a second question with the same ordering over a wider
// set: "is this the earliest NON-DRAFT row, whatever its state?" —
// isEarliestPost below. The two are NOT interchangeable. This helper counts
// approved rows only, which is what the edit/delete paths need (the first
// VISIBLE post is the topic). Approval needs the raw order: asked after a
// post turns approved, this helper would call that very post the opener —
// see approvePostTx.
func isTopicOpeningPost(app core.App, topicID, postID string) (bool, error) {
	var opening struct {
		ID string `db:"id"`
	}
	err := app.DB().NewQuery(
		"SELECT id FROM " + postsCollectionName +
			" WHERE topic_id = {:topic} AND (is_draft = false OR is_draft IS NULL)" +
			" AND (moderation_state = 'approved' OR moderation_state IS NULL OR moderation_state = '')" +
			" ORDER BY created ASC, id ASC LIMIT 1",
	).Bind(dbx.Params{"topic": topicID}).One(&opening)
	if err != nil {
		// No published post at all: the caller is looking at a draft, which is
		// not a first post by definition.
		return false, nil
	}
	return opening.ID == postID, nil
}

// isEarliestPost reports whether postID is the earliest non-draft row of the
// topic in the feed's (created ASC, id ASC) order, whatever its moderation
// state. approvePostTx settles the opener question with THIS helper and
// BEFORE flipping the post to approved: the question "did approving this
// post make the topic public?" is about the raw order of rows, and the
// approved-only form (isTopicOpeningPost) asked afterwards would answer
// itself — a reply approved ahead of a still-pending opener would be crowned
// the opener and the topic counter would move for it, then move again when
// the real opener is approved.
//
// Drafts stay excluded for the same reason as everywhere: a draft is not in
// the feed and can neither be nor displace the opening post.
func isEarliestPost(app core.App, topicID, postID string) (bool, error) {
	var opening struct {
		ID string `db:"id"`
	}
	err := app.DB().NewQuery(
		"SELECT id FROM " + postsCollectionName +
			" WHERE topic_id = {:topic} AND (is_draft = false OR is_draft IS NULL)" +
			" ORDER BY created ASC, id ASC LIMIT 1",
	).Bind(dbx.Params{"topic": topicID}).One(&opening)
	if err != nil {
		// No non-draft post at all: nothing is the opener.
		return false, nil
	}
	return opening.ID == postID, nil
}

// countOtherAuthorsInTopic reports how many distinct accounts other than
// `excludeAuthorID` have a PUBLISHED post in the topic.
//
// Drafts are excluded on purpose: an unsent draft is private to its author and
// never renders in the feed, so it must not make a topic look like it has
// participants. A draft is not another member's content. Premoderation
// extends the same rule: a pending/rejected post is not published content
// either, so it does not make its author a "participant" for the
// topic-delete cascade check — the right being guarded protects other
// members' VISIBLE replies.
func countOtherAuthorsInTopic(app core.App, topicID, excludeAuthorID string) (int, error) {
	type row struct {
		Cnt int `db:"cnt"`
	}
	var res row
	err := app.DB().NewQuery(
		"SELECT COUNT(DISTINCT author_id) AS cnt FROM " + postsCollectionName +
			" WHERE topic_id = {:topic_id} AND author_id != {:excluded}" +
			" AND (is_draft = false OR is_draft IS NULL)" +
			" AND (moderation_state = 'approved' OR moderation_state IS NULL OR moderation_state = '')",
	).Bind(dbx.Params{"topic_id": topicID, "excluded": excludeAuthorID}).One(&res)
	return res.Cnt, err
}

// effectiveMaxPostsPerTopic is the limit a write path must enforce.
func effectiveMaxPostsPerTopic(app core.App) int {
	return loadForumSettings(app).MaxPostsPerTopic
}

// CountPublishedPosts returns how many real (non-draft) posts a topic holds.
//
// It replaces the old `MAX(sequence)` read. With sequence removed, the count IS
// the limit input, so the post-limit check and the posts_count projection are
// guaranteed to be derived from the same predicate — a check against one number
// while the UI shows another is precisely the class of bug the 2026-09-30
// incident was about.
//
// PREMODERATION NOTE: this count deliberately includes pending/rejected rows.
// It is the LIMIT input (max posts per topic), and a pending post occupies a
// future slot exactly like an approved one — the cap is about topic size, not
// visibility. The posts_count PROJECTION is the approved-only number; the two
// differing is correct here and must not be "unified".
func countPublishedPosts(app core.App, topicID string) (int, error) {
	type countResult struct {
		Cnt int `db:"cnt"`
	}
	var res countResult
	err := app.DB().NewQuery(
		"SELECT COUNT(*) AS cnt FROM " + postsCollectionName +
			" WHERE topic_id = {:topic_id} AND (is_draft = false OR is_draft IS NULL)",
	).Bind(dbx.Params{"topic_id": topicID}).One(&res)
	return res.Cnt, err
}
