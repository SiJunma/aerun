package pocketbase

// Global forum settings: the server-side home for everything the admin panel used
// to keep in each visitor's localStorage.
//
// The migration that created the columns documents the damage in full; this file
// is the read and write path that makes them real. Three properties matter:
//
//   - Public read. Branding, the feature switches and the access flags are read
//     by guests (the title bar, the welcome banner, the registration form), so
//     the read route carries no permission. Nothing here is secret: it is the
//     forum's own name and its own toggles.
//   - Admin write, whitelisted. The handler maps a fixed set of client keys onto
//     fields. A client cannot write `key` (the singleton marker), an id, or any
//     column this file does not name — the map is the allowlist, so adding a
//     field later cannot accidentally expose it.
//   - One read path. loadGlobalSettings is the only function that touches these
//     columns, so the admin panel, the API response, the mail templates and the
//     access guards cannot disagree about what the forum is currently set to.

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/router"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/SiJunma/aerun/backend/internal/auth"
	"github.com/SiJunma/aerun/backend/internal/config"
)

// readPlainString decodes a plain-string settings field, tolerating the
// pre-surfaces shape: a JSONField that still holds a {en, ru} object (an
// un-migrated row) reads as its ru leaf, and a JSON string reads as itself.
//
// PocketBase surfaces a saved JSONField as types.JSONRaw, not as a string —
// so a row written through the admin panel and then read back arrives as
// raw JSON bytes. Without that case every stored name reads back empty,
// which is exactly how a rename that saved fine produced an empty forumName
// in the response snapshot.
func readPlainString(app core.App, field string) string {
	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		return ""
	}
	raw := record.Get(field)
	switch v := raw.(type) {
	case nil:
		return ""
	case string:
		trimmed := strings.TrimSpace(v)
		if trimmed == "" {
			return ""
		}
		if trimmed[0] == '{' {
			return bilingualLeafString(trimmed)
		}
		if trimmed[0] == '"' {
			var decoded string
			if err := json.Unmarshal([]byte(trimmed), &decoded); err == nil {
				return strings.TrimSpace(decoded)
			}
		}
		return trimmed
	case types.JSONRaw:
		return decodePlainStringBytes(v)
	case []byte:
		return decodePlainStringBytes(v)
	case map[string]any:
		return bilingualLeafStringMap(v)
	default:
		return ""
	}
}

// decodePlainStringBytes parses a stored JSON value into a plain string: a
// JSON string reads as itself, a {en, ru} object reads as its ru leaf.
func decodePlainStringBytes(payload []byte) string {
	if len(payload) == 0 {
		return ""
	}
	var decoded string
	if err := json.Unmarshal(payload, &decoded); err == nil {
		return strings.TrimSpace(decoded)
	}
	var obj map[string]any
	if err := json.Unmarshal(payload, &obj); err == nil {
		return bilingualLeafStringMap(obj)
	}
	return ""
}

// bilingualLeafStringMap picks the ru leaf of a bilingual map, then en.
func bilingualLeafStringMap(decoded map[string]any) string {
	for _, key := range []string{"ru", "en"} {
		if s, ok := decoded[key].(string); ok && strings.TrimSpace(s) != "" {
			return strings.TrimSpace(s)
		}
	}
	return ""
}

// bilingualLeafString is bilingualLeafStringMap for a raw JSON object string.
func bilingualLeafString(raw string) string {
	var decoded map[string]any
	if err := json.Unmarshal([]byte(raw), &decoded); err != nil {
		return ""
	}
	return bilingualLeafStringMap(decoded)
}

// forumName returns the forum's name: the plain single-variant string the
// surfaces rework stores (migration 1781000011 converted the old {en, ru}
// map by taking ru). The lang parameter is kept for the existing call sites
// and ignored — there is no per-language name any more.
//
// A blank name is never returned: it would render as an empty title bar and an
// empty mail signature, and both look like a broken deploy rather than an
// unconfigured forum.
func forumName(app core.App, lang string) string {
	_ = lang
	if name := strings.TrimSpace(readPlainString(app, "forum_name")); name != "" {
		return name
	}
	return "Aerun"
}

// globalSettingsSnapshot is what the public read returns. It is the camelCase
// shape the client already expects from `getGlobalSettings`, so the frontend
// change is a transport swap rather than a reshape.
//
// `activeDesign` is additive: the requesting visitor's resolved active card
// (see resolveActiveDesignCard), embedded so the chrome can apply it the
// moment the settings arrive instead of waiting for the full design lists.
// It is absent only when even the built-in dark card cannot be resolved.
func globalSettingsSnapshot(app core.App, auth *core.Record) map[string]any {
	settings := loadForumSettings(app)
	snapshot := map[string]any{
		"forumName":                forumName(app, ""),
		"headerHtml":               readPlainString(app, "header_html"),
		"customFooterHtml":         readPlainString(app, "custom_footer_html"),
		"registrationEnabled":      !settings.MaintenanceMode && settings.RegistrationEnabled,
		"maintenanceMode":          settings.MaintenanceMode,
		"requireApproval":          settings.RequireApproval,
		"whitelistMode":            settings.WhitelistMode,
		"maxCharsPerPost":          settings.MaxCharsPerPost,
		"postsPerPage":             settings.PostsPerPage,
		"topicsPerPage":            settings.TopicsPerPage,
		"maxPostsPerTopic":         settings.MaxPostsPerTopic,
		"maxCharactersPerUser":     settings.MaxCharactersPerUser,
		"enableReputation":         settings.EnableReputation,
		"reputationStyle":          settings.ReputationStyle,
		"enableCharacters":         settings.EnableCharacters,
		"enableDice":               settings.EnableDice,
		"enableReactions":          settings.EnableReactions,
		"enableGameTopics":         settings.EnableGameTopics,
		"showGamePostCountInPosts": settings.ShowGamePostCountInPosts,
		"enableEconomy":            settings.EnableEconomy,
		"enableRewards":            settings.EnableRewards,
		"enableInventory":          settings.EnableInventory,
		"enableAchievements":       settings.EnableAchievements,
		"enablePostPremoderation":  settings.EnablePostPremoderation,
		"enableBlacklist":          settings.EnableBlacklist,
		// Top page (PLAN_TOP_PAGE.md): the switch drives the footer
		// link, the config drives the admin configurator. Both are
		// presentation, not secrets. forumTimezone is the general
		// range/timer timezone every surface may display as a hint.
		"enableTopPage": settings.EnableTopPage,
		"topPageConfig": normalizeTopPageConfig(settings.TopPageConfig),
		"forumTimezone": settings.ForumTimezone,
		// The currency descriptor every balance surface renders from
		// (names/icons/toggles, economy phase 1). Public on purpose: the
		// names and toggles are the forum's own presentation, and the
		// BALANCES stay server-gated per reader.
		"economyCurrency": currencyPayload(loadEconomySettings(app)),
		// Global gate for the "(edited …)" mark: when false, the mark is
		// hidden everywhere, whatever the topic's own setting says.
		"showEditedNote":        settings.ShowEditedNote,
		"allowGifAvatars":       settings.AllowGifAvatars,
		"allowGifInPosts":       settings.AllowGifInPosts,
		"allowUserCustomDesign": settings.AllowUserCustomDesign,
		"defaultDesignId":       settings.DefaultDesignID,
		"designForceEnabled":    settings.DesignForceEnabled,
		"designForceVersion":    settings.DesignForceVersion,
		"faviconUrl":            settings.FaviconURL,
		"spinnerUrl":            settings.SpinnerURL,
		"navbarLogoUrl":         settings.NavbarLogoURL,
		"noAvatarAvatar":        settings.NoAvatarAvatarURL,
		"guestAvatar":           settings.GuestAvatarURL,
		// Web Push / PWA (migration 1780100001). The stored values, not the
		// effective ones: empty means "use the built-in default", and the
		// admin form must be able to tell the two apart.
		"pushEnabled":       settings.PushEnabled,
		"pwaName":           settings.PWAName,
		"pwaShortName":      settings.PWAShortName,
		"pwaDescription":    settings.PWADescription,
		"metaDescriptionRu": settings.MetaDescriptionRu,
		"metaDescriptionEn": settings.MetaDescriptionEn,
		"metaOgImageUrl":    settings.MetaOgImageURL,
		// Inverted for the panel: the toggle reads "hide from search
		// engines (noindex)" and defaults ON. llms.txt content is NOT
		// in the public snapshot (it can be large); the SEO tab loads
		// it from the admin-only endpoint instead.
		"seoNoindex":           !settings.SeoAllowIndexing,
		"pwaIcon192Url":        settings.PWAIcon192URL,
		"pwaIcon512Url":        settings.PWAIcon512URL,
		"pwaIconMaskableUrl":   settings.PWAIconMaskableURL,
		"pwaIconAppleTouchUrl": settings.PWAIconAppleTouchURL,
		"pwaIconBadgeUrl":      settings.PWAIconBadgeURL,
		// Gate customisation + maintenance fallback (Sprint 4). gatePages
		// rides the admitted snapshot too (the AuthModal reads it there);
		// the gate bootstrap carries the same map to wall pages.
		"gatePages":              settings.GatePages,
		"showMaintenanceMessage": settings.ShowMaintenanceMessage,
		"maintenanceMessage":     settings.MaintenanceMessage,
	}
	if card := resolveActiveDesignCard(app, auth); card != nil {
		snapshot["activeDesign"] = card
	}
	return snapshot
}

// getGlobalSettingsHandler serves the snapshot to every visitor.
//
// It carries no permission and must stay that way: the title bar and the
// welcome banner read it before anyone is signed in, and hiding it would only
// push the client back to a localStorage copy that no admin edit can reach.
func getGlobalSettingsHandler(e *core.RequestEvent) error {
	return e.JSON(http.StatusOK, map[string]any{
		"settings":   globalSettingsSnapshot(e.App, e.Auth),
		"request_id": requestIDFrom(e),
	})
}

// writeGlobalSettingsHandler applies an admin's edit.
//
// The client key allowlist below IS the write surface. Anything not named is
// ignored, so a client cannot reach `key`, the fixed singleton id, or a column
// added by a later migration that nobody has thought about exposing. Replace-
// per-key (rather than merge) matches settings_update.go's reasoning: a partial
// body leaves the untouched keys exactly as they were, and the returned snapshot
// is what the server actually stored, so the form cannot drift from the row.
//
// The handler is a factory because a rename has a second effect outside the
// settings row: the mail brand. Every auth template carries {APP_NAME},
// PocketBase resolves it from settings.Meta.AppName at send time, and
// configureSMTP seeds that from forum_name only at startup. Syncing Meta here —
// in the same request as the rename, no restart — is what keeps "rename the
// forum" and "the next verification mail" the same act. cfg is needed only for
// the AERUN_MAIL_SENDER_NAME override: an explicit env value wins over the
// forum name, exactly as in mailSenderName at boot.
// requireGlobalSettingsWritePermission gates PATCH|PUT /admin/settings.
// The general write needs manage_forum, with ONE narrow exception: the
// gamification master toggles live in their admin section headers, and
// the manage key (manage_economy) is the configuration right for the
// whole gamification group, toggles included. A body carrying ONLY
// enableEconomy, enableRewards, enableInventory and/or
// enableAchievements is accepted from a
// manage_economy holder; any other field — alone or mixed in — still
// needs manage_forum. The body is buffered and restored for the
// idempotency middleware and the handler behind this gate.
func requireGlobalSettingsWritePermission(e *core.RequestEvent) error {
	acc := AccessFrom(e)
	if auth.Has(acc.Permissions, auth.PermManageForum) {
		return e.Next()
	}
	if auth.Has(acc.Permissions, auth.PermManageEconomy) {
		raw, err := readBodyLimited(e, idempotencyMaxBodyByte)
		if err != nil {
			return err
		}
		e.Request.Body = io.NopCloser(bytes.NewReader(raw))
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(raw, &fields); err == nil && len(fields) > 0 {
			togglesOnly := true
			for key := range fields {
				if key != "enableEconomy" && key != "enableRewards" && key != "enableInventory" && key != "enableAchievements" {
					togglesOnly = false
					break
				}
			}
			if togglesOnly {
				return e.Next()
			}
		}
	}
	if acc.Role == auth.RoleGuest {
		return router.NewUnauthorizedError("authentication is required for this action", nil)
	}
	return router.NewForbiddenError("you are not allowed to perform this action", nil)
}

func updateGlobalSettingsHandler(cfg config.Config) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		if e.Auth == nil {
			return forbiddenError("authentication required")
		}

		body := struct {
			ForumName                *string         `json:"forumName"`
			HeaderHtml               *string         `json:"headerHtml"`
			CustomFooterHtml         *string         `json:"customFooterHtml"`
			RegistrationEnabled      *bool           `json:"registrationEnabled"`
			RequireApproval          *bool           `json:"requireApproval"`
			WhitelistMode            *bool           `json:"whitelistMode"`
			MaintenanceMode          *bool           `json:"maintenanceMode"`
			MaxCharsPerPost          *int            `json:"maxCharsPerPost"`
			PostsPerPage             *int            `json:"postsPerPage"`
			TopicsPerPage            *int            `json:"topicsPerPage"`
			MaxPostsPerTopic         *int            `json:"maxPostsPerTopic"`
			MaxCharactersPerUser     *int            `json:"maxCharactersPerUser"`
			EnableReputation         *bool           `json:"enableReputation"`
			ReputationStyle          *string         `json:"reputationStyle"`
			EnableCharacters         *bool           `json:"enableCharacters"`
			EnableDice               *bool           `json:"enableDice"`
			EnableReactions          *bool           `json:"enableReactions"`
			EnableGameTopics         *bool           `json:"enableGameTopics"`
			ShowGamePostCountInPosts *bool           `json:"showGamePostCountInPosts"`
			EnableEconomy            *bool           `json:"enableEconomy"`
			EnableRewards            *bool           `json:"enableRewards"`
			EnableInventory          *bool           `json:"enableInventory"`
			EnableAchievements       *bool           `json:"enableAchievements"`
			EnablePostPremoderation  *bool           `json:"enablePostPremoderation"`
			EnableBlacklist          *bool           `json:"enableBlacklist"`
			EnableTopPage            *bool           `json:"enableTopPage"`
			TopPageConfig            *topPageConfig  `json:"topPageConfig"`
			ForumTimezone            *string         `json:"forumTimezone"`
			ShowEditedNote           *bool           `json:"showEditedNote"`
			AllowGifAvatars          *bool           `json:"allowGifAvatars"`
			AllowGifInPosts          *bool           `json:"allowGifInPosts"`
			AllowUserCustomDesign    *bool           `json:"allowUserCustomDesign"`
			DefaultDesignID          *string         `json:"defaultDesignId"`
			FaviconURL               *string         `json:"faviconUrl"`
			SpinnerURL               *string         `json:"spinnerUrl"`
			NavbarLogoURL            *string         `json:"navbarLogoUrl"`
			NoAvatarAvatarURL        *string         `json:"noAvatarAvatar"`
			GuestAvatarURL           *string         `json:"guestAvatar"`
			PushEnabled              *bool           `json:"pushEnabled"`
			PWAName                  *string         `json:"pwaName"`
			PWAShortName             *string         `json:"pwaShortName"`
			PWADescription           *string         `json:"pwaDescription"`
			MetaDescriptionRu        *string         `json:"metaDescriptionRu"`
			MetaDescriptionEn        *string         `json:"metaDescriptionEn"`
			MetaOgImageURL           *string         `json:"metaOgImageUrl"`
			SeoNoindex               *bool           `json:"seoNoindex"`
			LlmsTxt                  *string         `json:"llmsTxt"`
			PWAIcon192URL            *string         `json:"pwaIcon192Url"`
			PWAIcon512URL            *string         `json:"pwaIcon512Url"`
			PWAIconMaskableURL       *string         `json:"pwaIconMaskableUrl"`
			PWAIconAppleTouchURL     *string         `json:"pwaIconAppleTouchUrl"`
			PWAIconBadgeURL          *string         `json:"pwaIconBadgeUrl"`
			ShowMaintenanceMessage   *bool           `json:"showMaintenanceMessage"`
			MaintenanceMessage       map[string]any  `json:"maintenanceMessage"`
			GatePages                json.RawMessage `json:"gatePages"`
		}{}
		if err := e.BindBody(&body); err != nil {
			return validationError("invalid settings payload")
		}

		if body.TopPageConfig != nil {
			if err := validateTopPageConfig(*body.TopPageConfig); err != nil {
				return err
			}
		}
		if tz := body.ForumTimezone; tz != nil && !validIANATimezone(strings.TrimSpace(*tz)) {
			return validationError("forumTimezone must be a valid IANA timezone")
		}
		if style := body.ReputationStyle; style != nil && *style != "both" && *style != "positive_only" {
			return validationError("reputationStyle must be \"both\" or \"positive_only\"")
		}
		if n := body.MaxCharsPerPost; n != nil && (*n < 0 || *n > 1_000_000) {
			return validationError("maxCharsPerPost must be between 0 and 1000000 (0 = unlimited)")
		}
		// The three pagination keys are rejected out of range here rather than
		// left to the field-level Min/Max: a validation error surfaced by Save
		// would come back as a 500 and read as a server fault instead of the
		// form being told which number is impossible. The bounds are the same
		// auth ceilings the read path clamps to, so the panel can never store a
		// value the forum would then refuse to serve.
		if n := body.PostsPerPage; n != nil && (*n < auth.MinPostsPerPage || *n > auth.HardMaxPostsPerPage) {
			return validationError("postsPerPage must be between 1 and 100")
		}
		if n := body.TopicsPerPage; n != nil && (*n < auth.MinTopicsPerPage || *n > auth.HardMaxTopicsPerPage) {
			return validationError("topicsPerPage must be between 1 and 50")
		}
		if n := body.MaxPostsPerTopic; n != nil && (*n < auth.MinMaxPostsPerTopic || *n > auth.HardMaxPostsPerTopic) {
			return validationError("maxPostsPerTopic must be between 2 and 5000")
		}
		// The mask cap is bounded by the same ceiling the read path clamps to,
		// so a value the panel can never store is also a value the forum can
		// never apply.
		if n := body.MaxCharactersPerUser; n != nil && (*n < auth.MinMaxCharactersPerUser || *n > auth.HardMaxCharactersPerUser) {
			return validationError("maxCharactersPerUser must be between 1 and 100")
		}
		// PWA manifest text (migration 1780100001): the column Max values
		// are the bounds, checked here so an overlong value is a 400 naming
		// the field rather than a 500 from Save.
		if s := body.PWAName; s != nil && len(*s) > 128 {
			return validationError("pwaName must be at most 128 characters")
		}
		if s := body.PWAShortName; s != nil && len(*s) > 64 {
			return validationError("pwaShortName must be at most 64 characters")
		}
		if s := body.PWADescription; s != nil && len(*s) > 512 {
			return validationError("pwaDescription must be at most 512 characters")
		}
		for _, f := range []struct {
			name string
			v    *string
			max  int
		}{{"metaDescriptionRu", body.MetaDescriptionRu, 512}, {"metaDescriptionEn", body.MetaDescriptionEn, 512}, {"metaOgImageUrl", body.MetaOgImageURL, 1024}, {"llmsTxt", body.LlmsTxt, 65536}} {
			if f.v != nil && len(*f.v) > f.max {
				return validationError(f.name + " is too long")
			}
		}

		// Gate pages + maintenance fallback (Sprint 4). gatePages is
		// validated as a whole (see gate_pages.go) BEFORE the transaction:
		// a refused payload must name the field, not partially apply.
		var validatedGatePages map[string]any
		if body.GatePages != nil {
			validated, err := validateGatePages(body.GatePages)
			if err != nil {
				return err
			}
			validatedGatePages = validated
		}

		// The keys that arrived, for the audit row. Recorded as names only: the
		// values are the settings themselves, already readable from the snapshot,
		// and the trail's job is to say WHAT was touched and BY WHOM.
		changed := make([]string, 0, 24)

		// The gate flags as stored BEFORE this write. A write that turns
		// maintenance on or raises the white wall closes the forum to the
		// members currently in the online map; their clients sign out on
		// the snapshot, but the map entry outlives that by a full TTL
		// unless the write that closed the gate also clears it (see the
		// post-commit eviction below).
		prevMaintenance := false
		prevWhitelist := false

		if err := e.App.RunInTransaction(func(txApp core.App) error {
			record, err := txApp.FindRecordById(forumSettingsCollectionName, forumSettingsID)
			if err != nil || record == nil {
				return internalError("forum settings row is missing", err)
			}
			prevMaintenance = record.GetBool("maintenance_mode")
			prevWhitelist = record.GetBool("whitelist_mode")

			// Each setter reports presence, and presence is what feeds the audit
			// detail: a key the client did not send must neither reset the column
			// nor appear as if it had been edited.
			set := func(key string, write func()) {
				write()
				changed = append(changed, key)
			}

			if body.ForumName != nil {
				v := strings.TrimSpace(*body.ForumName)
				set("forumName", func() { record.Set("forum_name", v) })
			}
			if body.HeaderHtml != nil {
				v := *body.HeaderHtml
				set("headerHtml", func() { record.Set("header_html", v) })
			}
			if body.CustomFooterHtml != nil {
				v := *body.CustomFooterHtml
				set("customFooterHtml", func() { record.Set("custom_footer_html", v) })
			}
			if body.RegistrationEnabled != nil {
				v := *body.RegistrationEnabled
				set("registrationEnabled", func() { record.Set("registration_enabled", v) })
			}
			if body.RequireApproval != nil {
				v := *body.RequireApproval
				set("requireApproval", func() { record.Set("require_approval", v) })
			}
			if body.WhitelistMode != nil {
				v := *body.WhitelistMode
				set("whitelistMode", func() { record.Set("whitelist_mode", v) })
			}
			if body.MaintenanceMode != nil {
				v := *body.MaintenanceMode
				set("maintenanceMode", func() { record.Set("maintenance_mode", v) })
			}
			if body.MaxCharsPerPost != nil {
				v := *body.MaxCharsPerPost
				set("maxCharsPerPost", func() { record.Set("max_chars_per_post", v) })
			}
			if body.PostsPerPage != nil {
				v := *body.PostsPerPage
				set("postsPerPage", func() { record.Set("posts_per_page", v) })
			}
			if body.TopicsPerPage != nil {
				v := *body.TopicsPerPage
				set("topicsPerPage", func() { record.Set("topics_per_page", v) })
			}
			if body.MaxPostsPerTopic != nil {
				v := *body.MaxPostsPerTopic
				set("maxPostsPerTopic", func() { record.Set("max_posts_per_topic", v) })
			}
			if body.MaxCharactersPerUser != nil {
				v := *body.MaxCharactersPerUser
				set("maxCharactersPerUser", func() { record.Set("max_characters_per_user", v) })
			}
			if body.EnableReputation != nil {
				v := *body.EnableReputation
				set("enableReputation", func() { record.Set("enable_reputation", v) })
			}
			if body.ReputationStyle != nil {
				v := strings.TrimSpace(*body.ReputationStyle)
				set("reputationStyle", func() { record.Set("reputation_style", v) })
			}
			if body.EnableCharacters != nil {
				v := *body.EnableCharacters
				set("enableCharacters", func() { record.Set("enable_characters", v) })
			}
			if body.EnableDice != nil {
				v := *body.EnableDice
				set("enableDice", func() { record.Set("enable_dice", v) })
			}
			if body.EnableReactions != nil {
				v := *body.EnableReactions
				set("enableReactions", func() { record.Set("enable_reactions", v) })
			}
			if body.EnableGameTopics != nil {
				v := *body.EnableGameTopics
				set("enableGameTopics", func() { record.Set("enable_game_topics", v) })
			}
			if body.ShowGamePostCountInPosts != nil {
				v := *body.ShowGamePostCountInPosts
				set("showGamePostCountInPosts", func() { record.Set("show_game_post_count_in_posts", v) })
			}
			if body.EnableEconomy != nil {
				v := *body.EnableEconomy
				set("enableEconomy", func() { record.Set("enable_economy", v) })
			}
			if body.EnableRewards != nil {
				v := *body.EnableRewards
				set("enableRewards", func() { record.Set("enable_rewards", v) })
			}
			if body.EnableInventory != nil {
				v := *body.EnableInventory
				set("enableInventory", func() { record.Set("enable_inventory", v) })
			}
			if body.EnableAchievements != nil {
				v := *body.EnableAchievements
				set("enableAchievements", func() { record.Set("enable_achievements", v) })
			}
			if body.EnablePostPremoderation != nil {
				v := *body.EnablePostPremoderation
				set("enablePostPremoderation", func() { record.Set("enable_post_premoderation", v) })
			}
			if body.EnableBlacklist != nil {
				v := *body.EnableBlacklist
				set("enableBlacklist", func() { record.Set("enable_blacklist", v) })
			}
			if body.EnableTopPage != nil {
				v := *body.EnableTopPage
				set("enableTopPage", func() { record.Set("enable_top_page", v) })
			}
			if patch := body.TopPageConfig; patch != nil && (patch.Order != nil || patch.Disabled != nil) {
				// Merge against the current row inside the transaction. An omitted
				// list keeps its value, whereas [] explicitly resets that list.
				current := normalizeTopPageConfig(record.GetString("top_page_config"))
				if patch.Order != nil {
					current.Order = patch.Order
				}
				if patch.Disabled != nil {
					current.Disabled = patch.Disabled
				}
				raw, _ := json.Marshal(current)
				v := normalizeTopPageConfig(string(raw))
				set("topPageConfig", func() {
					record.Set("top_page_config", map[string]any{"order": v.Order, "disabled": v.Disabled})
				})
			}
			if body.ForumTimezone != nil {
				v := strings.TrimSpace(*body.ForumTimezone)
				set("forumTimezone", func() { record.Set("forum_timezone", v) })
			}
			if body.ShowEditedNote != nil {
				v := *body.ShowEditedNote
				set("showEditedNote", func() { record.Set("show_edited_note", v) })
			}
			if body.AllowGifAvatars != nil {
				v := *body.AllowGifAvatars
				set("allowGifAvatars", func() { record.Set("allow_gif_avatars", v) })
			}
			if body.AllowGifInPosts != nil {
				v := *body.AllowGifInPosts
				set("allowGifInPosts", func() { record.Set("allow_gif_in_posts", v) })
			}
			if body.AllowUserCustomDesign != nil {
				v := *body.AllowUserCustomDesign
				set("allowUserCustomDesign", func() { record.Set("allow_user_custom_design", v) })
			}
			if body.DefaultDesignID != nil {
				v := strings.TrimSpace(*body.DefaultDesignID)
				// A default change clears an active force (brief §4): the
				// forced design IS the default, so a new default under an
				// old force would silently re-force a design nobody
				// chose to force. The version is left untouched — it is
				// the guests' ordering marker, and a cleared force must
				// not look like a newer force to them. The force fields
				// themselves are deliberately NOT in this handler's
				// allowlist: only the force endpoint may change them, so
				// an admin write can never switch a force on in bypass
				// of the bulk rewrite.
				if v != record.GetString("default_design_id") && record.GetBool("design_force_enabled") {
					set("designForceEnabled", func() { record.Set("design_force_enabled", false) })
				}
				set("defaultDesignId", func() { record.Set("default_design_id", v) })
			}
			if body.FaviconURL != nil {
				v := strings.TrimSpace(*body.FaviconURL)
				set("faviconUrl", func() { record.Set("favicon_url", v) })
			}
			if body.SpinnerURL != nil {
				v := strings.TrimSpace(*body.SpinnerURL)
				set("spinnerUrl", func() { record.Set("spinner_url", v) })
			}
			// The navbar logo reference is normally written by the dedicated
			// upload endpoint (PUT /admin/settings/navbar-logo), which owns
			// the FileField; accepting the URL here lets an admin CLEAR the
			// logo (empty) or point it at an external image the same way they
			// set the favicon, without the panel needing a second write path.
			if body.NavbarLogoURL != nil {
				v := strings.TrimSpace(*body.NavbarLogoURL)
				set("navbarLogoUrl", func() { record.Set("navbar_logo_url", v) })
			}
			// The identity placeholder references are normally written by the
			// dedicated upload endpoint (PUT /admin/settings/placeholder/{kind}),
			// which owns the FileField; accepting the URL here lets an admin set
			// or CLEAR a placeholder the same way they set the favicon, without the
			// panel needing a second write path. Empty clears it (fall back to
			// the default); a non-empty string is trusted as an admin-supplied
			// reference, exactly like faviconUrl.
			if body.NoAvatarAvatarURL != nil {
				v := strings.TrimSpace(*body.NoAvatarAvatarURL)
				set("noAvatarAvatar", func() { record.Set("no_avatar_url", v) })
			}
			if body.GuestAvatarURL != nil {
				v := strings.TrimSpace(*body.GuestAvatarURL)
				set("guestAvatar", func() { record.Set("guest_avatar_url", v) })
			}
			// Web Push master switch and PWA manifest text (migration
			// 1780100001). The icon URLs are normally written by the
			// dedicated upload endpoint (PUT /admin/settings/pwa-icon/{kind}),
			// which owns the FileField; accepting the URL here lets an admin
			// set or CLEAR an icon the same way they set the favicon, without
			// the panel needing a second write path. Empty clears it.
			if body.PushEnabled != nil {
				v := *body.PushEnabled
				set("pushEnabled", func() { record.Set("push_enabled", v) })
			}
			if body.PWAName != nil {
				v := strings.TrimSpace(*body.PWAName)
				set("pwaName", func() { record.Set("pwa_name", v) })
			}
			if body.PWAShortName != nil {
				v := strings.TrimSpace(*body.PWAShortName)
				set("pwaShortName", func() { record.Set("pwa_short_name", v) })
			}
			if body.PWADescription != nil {
				v := strings.TrimSpace(*body.PWADescription)
				set("pwaDescription", func() { record.Set("pwa_description", v) })
			}
			if body.MetaDescriptionRu != nil {
				v := strings.TrimSpace(*body.MetaDescriptionRu)
				set("metaDescriptionRu", func() { record.Set("meta_description_ru", v) })
			}
			if body.MetaDescriptionEn != nil {
				v := strings.TrimSpace(*body.MetaDescriptionEn)
				set("metaDescriptionEn", func() { record.Set("meta_description_en", v) })
			}
			if body.MetaOgImageURL != nil {
				v := strings.TrimSpace(*body.MetaOgImageURL)
				set("metaOgImageUrl", func() { record.Set("meta_og_image_url", v) })
			}
			if body.SeoNoindex != nil {
				v := !*body.SeoNoindex
				set("seoNoindex", func() { record.Set("seo_allow_indexing", v) })
			}
			if body.LlmsTxt != nil {
				v := strings.TrimSpace(*body.LlmsTxt)
				set("llmsTxt", func() { record.Set("llms_txt", v) })
			}
			if body.PWAIcon192URL != nil {
				v := strings.TrimSpace(*body.PWAIcon192URL)
				set("pwaIcon192Url", func() { record.Set("pwa_icon_192_url", v) })
			}
			if body.PWAIcon512URL != nil {
				v := strings.TrimSpace(*body.PWAIcon512URL)
				set("pwaIcon512Url", func() { record.Set("pwa_icon_512_url", v) })
			}
			if body.PWAIconMaskableURL != nil {
				v := strings.TrimSpace(*body.PWAIconMaskableURL)
				set("pwaIconMaskableUrl", func() { record.Set("pwa_icon_maskable_url", v) })
			}
			if body.PWAIconAppleTouchURL != nil {
				v := strings.TrimSpace(*body.PWAIconAppleTouchURL)
				set("pwaIconAppleTouchUrl", func() { record.Set("pwa_icon_apple_touch_url", v) })
			}
			if body.PWAIconBadgeURL != nil {
				v := strings.TrimSpace(*body.PWAIconBadgeURL)
				set("pwaIconBadgeUrl", func() { record.Set("pwa_icon_badge_url", v) })
			}

			if body.ShowMaintenanceMessage != nil {
				v := *body.ShowMaintenanceMessage
				set("showMaintenanceMessage", func() { record.Set("show_maintenance_message", v) })
			}
			if body.MaintenanceMessage != nil {
				v := body.MaintenanceMessage
				set("maintenanceMessage", func() { record.Set("maintenance_message", v) })
			}
			if body.GatePages != nil {
				v := validatedGatePages
				set("gatePages", func() { record.Set("gate_pages", v) })
			}

			// The trail records the command, not its values: every key that
			// reached the row is named, so "who turned what off" is one query
			// away, while a wholesale settings dump stays out of the log.
			if len(changed) > 0 {
				_ = recordAuditLog(txApp, "settings_updated", e.Auth.Id, map[string]any{
					"keys": changed,
				})
			}

			return txApp.Save(record)
		}); err != nil {
			return internalError("failed to save forum settings", err)
		}

		// The gate just closed further (maintenance on, or the wall up):
		// members the new flags no longer admit must leave the online map
		// NOW, in the same act that closed the gate — otherwise an evicted
		// member is still listed under "online now" for a full presenceTTL
		// after the emergency sign-out (the reported screenshot). Admins
		// stay admitted and stay listed; the helper publishes the signal.
		nowClosed := loadForumSettings(e.App)
		if (nowClosed.MaintenanceMode && !prevMaintenance) || (nowClosed.WhitelistMode && !prevWhitelist) {
			evictOnlineMembersNotAdmitted(e.App)
		}

		// The mail brand follows the rename in the same request. Meta lives
		// outside the transaction deliberately: a failed settings write would
		// roll back the row but not an in-memory Meta edit, leaving the two
		// disagreeing — whereas a failed Meta write still leaves the new name
		// durable in the row, and the next rename or boot converges it.
		if body.ForumName != nil {
			brand := forumName(e.App, "en")
			settings := e.App.Settings()
			settings.Meta.AppName = brand
			settings.Meta.SenderName = mailSenderName(cfg, brand)
			if err := e.App.Save(settings); err != nil {
				return internalError("forum renamed but the mail brand could not be updated", err)
			}
		}

		// Returns the STORED snapshot, not the request body: an admin form that
		// renders its own optimistic value is how a clamp or a rejected field turns
		// into a panel that lies about what the forum is set to.
		return e.JSON(http.StatusOK, map[string]any{
			"settings":   globalSettingsSnapshot(e.App, e.Auth),
			"request_id": requestIDFrom(e),
		})
	}
}
