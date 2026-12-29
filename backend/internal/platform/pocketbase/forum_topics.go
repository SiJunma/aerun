package pocketbase

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/SiJunma/aerun/backend/internal/auth"
	"github.com/SiJunma/aerun/backend/internal/forum"
)

const (
	categoriesCollectionName = "categories"
	topicsCollectionName     = "topics"
	postsCollectionName      = "posts"
	maxTopicBodyBytes        = 256 * 1024 // 65536-rune content, Cyrillic-safe; see maxPostContentBodyBytes
)

type createTopicForm struct {
	CategoryID string `json:"category_id"`
	Title      string `json:"title"`
	Content    string `json:"content"`
	// CharacterID is the mask the author picked. Empty means "use the one stored
	// on my profile" — resolveAuthorCharacter decides what is actually written.
	CharacterID string `json:"character_id"`
	// PinFirstPost is the "Pin first post on all pages" checkbox. It applies to
	// the OPENING post only; there is no other post in this transaction that
	// could carry it.
	PinFirstPost bool `json:"pin_first_post"`
	// Rolls is ignored on create (SEC-08): the server generates them
	// from the RAW `[dice=N]` tags in the content.
	Rolls map[string]any `json:"rolls,omitempty"`
	// GuestNickname is the display name a guest picks when posting without an
	// account. Empty for authenticated users.
	GuestNickname string `json:"guest_nickname"`
	// Description is the topic's optional short subtitle ("Краткое описание").
	// Dropped by every version before 1780000000: the create form held it and
	// sent it, but no column received it, so created topics lost it on reload.
	Description string `json:"description"`
	// RequirePostApproval is the "posts need approval" option in the topic
	// form (premoderation §1): the author asks for the queue on replies.
	// It is a SPECIAL-group setting (the toggle lives in the Special
	// spoiler), so at creation it is a *bool like the other special keys:
	// ABSENT means "not sent" (default false, no special right needed),
	// a present key — even false — requires the special right exactly as
	// in PATCH. The topic's own flag can never switch OFF a category
	// requirement (there is no previous value to switch off at birth).
	RequirePostApproval *bool `json:"require_post_approval"`
	// Extended settings accepted at creation. Pointers keep an ABSENT key
	// distinct from an explicit false, exactly like updateTopicForm: the
	// handler can then tell "the form did not send it" (use the create
	// default) from "the author deliberately set it", and gate only the
	// keys that were actually present. IsGameTopic is a pointer for the
	// same reason (category default vs explicit author choice).
	ShowCharCountChips    *bool       `json:"show_char_count_chips"`
	ShowEditedNote        *bool       `json:"show_edited_note"`
	ShowProfileFields     *[]string   `json:"show_profile_fields"`
	ForbidMaskPosts       *bool       `json:"forbid_mask_posts"`
	ForbidDice            *bool       `json:"forbid_dice"`
	AllowedPostersEnabled *bool       `json:"allowed_posters_enabled"`
	AllowedPosters        *[]string   `json:"allowed_posters"`
	AllowedRoles          *[]string   `json:"allowed_roles"`
	IsGameTopic           *bool       `json:"is_game_topic"`
	ReplyMinChars         optionalInt `json:"reply_min_chars"`
	ReplyMaxChars         optionalInt `json:"reply_max_chars"`
	ForbidDeletePosts     *bool       `json:"forbid_delete_posts"`
}

type optionalInt struct {
	set   bool
	value int
}

func (o *optionalInt) UnmarshalJSON(data []byte) error {
	o.set = true
	trimmed := strings.TrimSpace(string(data))
	if trimmed == "" || trimmed == "null" {
		o.value = 0
		return nil
	}
	var v int
	if err := json.Unmarshal(data, &v); err != nil {
		return err
	}
	o.value = v
	return nil
}

type updateTopicForm struct {
	Title  *string `json:"title"`
	Locked *bool   `json:"locked"`
	Pinned *bool   `json:"pinned"`
	// FirstPostPinned re-files the OPENING post's in-topic pin (the banner
	// gate). POINTER: an absent key means "the edit did not touch it" — the
	// edit form sends it only when the author actually flipped the checkbox.
	FirstPostPinned *bool `json:"first_post_pinned"`
	// Description re-files the topic's short subtitle (the "Краткое описание"
	// input of the first-post editor). POINTER: an absent key means "the edit
	// did not touch it" — same shape as Title.
	Description *string `json:"description"`
	// Extended display settings
	ShowCharCountChips *bool     `json:"show_char_count_chips"`
	ShowEditedNote     *bool     `json:"show_edited_note"`
	ShowProfileFields  *[]string `json:"show_profile_fields"`
	ForbidMaskPosts    *bool     `json:"forbid_mask_posts"`
	ForbidDice         *bool     `json:"forbid_dice"`
	// Extended special settings
	// RequirePostApproval switches the topic's own premoderation trigger
	// (POINTER: absent = untouched). It is a SPECIAL-group setting: gated
	// in updateTopicHandler by canEditTopicSpecialSettings like the other
	// special keys, and refused when it would turn OFF a category
	// requirement (the category is stronger, §1).
	RequirePostApproval   *bool       `json:"require_post_approval"`
	AllowedPostersEnabled *bool       `json:"allowed_posters_enabled"`
	AllowedPosters        *[]string   `json:"allowed_posters"`
	AllowedRoles          *[]string   `json:"allowed_roles"`
	IsGameTopic           *bool       `json:"is_game_topic"`
	ReplyMinChars         optionalInt `json:"reply_min_chars"`
	ReplyMaxChars         optionalInt `json:"reply_max_chars"`
	ForbidDeletePosts     *bool       `json:"forbid_delete_posts"`
}

type moveTopicForm struct {
	CategoryID string `json:"category_id"`
}

// topicPayload is the topic read model WITHOUT author display fields.
//
// Author decoration is a separate pass (decorateTopicAuthors) because it costs
// a users lookup, and several callers — the create/update/move responses —
// already have the transaction's app and want it, while the pure record shape
// is what the fixtures and tests assert on.
func topicPayload(record *core.Record) map[string]any {
	payload := map[string]any{
		"id":                record.Id,
		"category_id":       record.GetString("category_id"),
		"title":             record.GetString("title"),
		"description":       record.GetString("description"),
		"posts_count":       record.GetInt("posts_count"),
		"locked":            record.GetBool("locked"),
		"pinned":            record.GetBool("pinned"),
		"last_post_id":      record.GetString("last_post_id"),
		"last_post_created": record.GetDateTime("last_post_created").String(),
		"created":           record.GetDateTime("created").String(),
		"updated":           record.GetDateTime("updated").String(),
	}
	// Nested AuthorRef DTOs (ADR contract) are the single source of truth for
	// topic authors. New readers must use payload["author"] and
	// payload["last_post_author_ref"].
	payload["author"] = authorDTOFromRecord(record)
	payload["last_post_author_ref"] = lastPostDTOFromRecord(record)
	// A guest last poster's name travels under last_post_author_name, the
	// same key the category index uses, so decorateLastPostAuthor resolves
	// topic lists and index through one branch.
	if ref := lastPostRefFromRecord(record); ref.Kind == authorKindGuest && ref.DisplayName != "" {
		payload["last_post_author_name"] = ref.DisplayName
	}
	// The last-post mask reference is emitted RAW; decorateTopicAuthor
	// resolves and ownership-checks it. It is omitted when empty so a topic
	// written without a mask is indistinguishable from one that never had
	// the option. (The opener's own mask id lives only in the nested author
	// DTO — no top-level `author_character_id` any more, F-21.)
	if characterID := record.GetString("last_post_author_character_id"); characterID != "" {
		payload["last_post_author_character_id"] = characterID
	}
	// TopicPage gates its pinned-post banner on `topic.first_post_pinned &&
	// currentPage > 1`. The flag is derived from the OPENING post's own row rather
	// than stored on the topic, because a second copy would be free to disagree
	// with the post it describes.
	// TopicPage gates its pinned-post banner on `topic.first_post_pinned &&
	// currentPage > 1`, and the topic editor round-trips the same field, so the
	// flag is a first-class part of the topic read model — not something the
	// client should have to infer from whichever posts it happens to have loaded.
	payload["first_post_pinned"] = record.GetBool("first_post_pinned")
	payload["show_char_count_chips"] = record.GetBool("show_char_count_chips")
	payload["show_edited_note"] = topicShowEditedNote(record)
	payload["show_profile_fields"] = decodeStringList(record.Get("show_profile_fields"))
	payload["forbid_mask_posts"] = record.GetBool("forbid_mask_posts")
	payload["forbid_dice"] = record.GetBool("forbid_dice")
	payload["allowed_posters_enabled"] = record.GetBool("allowed_posters_enabled")
	// Premoderation trigger (§1): the topic's OWN flag. The effective
	// requirement (category OR topic, master toggle on) is computed
	// per-reader by decorateTopicViewerFields as `requires_approval`.
	payload["require_post_approval"] = record.GetBool("require_post_approval")
	payload["is_game_topic"] = record.GetBool("is_game_topic")
	payload["reply_min_chars"] = record.GetInt("reply_min_chars")
	payload["reply_max_chars"] = record.GetInt("reply_max_chars")
	payload["forbid_delete_posts"] = record.GetBool("forbid_delete_posts")
	return payload
}

func topicShowEditedNote(record *core.Record) bool {
	if record == nil {
		return true
	}
	if record.Collection() != nil && record.Collection().Fields.GetByName("show_edited_note") == nil {
		return true
	}
	return record.GetBool("show_edited_note")
}

func decodeStringList(raw any) []string {
	list := decodeRoleIDList(raw)
	if list == nil {
		return []string{}
	}
	return list
}

func isTopicStaff(acc AccessContext) bool {
	return isStaff(acc) ||
		auth.Has(acc.Permissions, auth.PermEditOthersTopics) ||
		auth.Has(acc.Permissions, auth.PermModerateContent)
}

func canEditTopicSpecialSettings(app core.App, acc AccessContext, topic *core.Record, viewerID string) bool {
	if topic == nil {
		return false
	}
	if isTopicStaff(acc) {
		return true
	}
	if viewerID == "" || topic.GetString("author_id") != viewerID {
		return false
	}
	if !auth.Has(acc.Permissions, auth.PermEditSelfTopic) {
		return false
	}
	cat, err := app.FindRecordById(categoriesCollectionName, topic.GetString("category_id"))
	if err != nil || cat == nil {
		return false
	}
	return cat.GetBool("show_special_settings")
}

func effectiveAllowedPosters(topic *core.Record) []string {
	if topic == nil {
		return []string{}
	}
	rawList := decodeStringList(topic.Get("allowed_posters"))
	out := make([]string, 0, len(rawList)+1)
	seen := make(map[string]bool, len(rawList)+1)
	if authorID := topic.GetString("author_id"); authorID != "" {
		seen[authorID] = true
		out = append(out, authorID)
	}
	for _, uid := range rawList {
		uid = strings.TrimSpace(uid)
		if uid == "" || seen[uid] {
			continue
		}
		seen[uid] = true
		out = append(out, uid)
	}
	return out
}

func canPostInTopic(acc AccessContext, topic *core.Record, viewerID string) bool {
	if topic == nil || !topic.GetBool("allowed_posters_enabled") {
		return true
	}
	if isTopicStaff(acc) {
		return true
	}
	if viewerID == "" {
		return false
	}
	if topic.GetString("author_id") == viewerID {
		return true
	}
	// Role half of the restriction: a holder of one of the topic's allowed
	// roles passes without being listed by UID. The role is resolved per
	// request into acc.Role, so granting the role later admits the member
	// with no topic change.
	if slices.Contains(decodeRoleIDList(topic.Get("allowed_roles")), string(acc.Role)) {
		return true
	}
	return slices.Contains(effectiveAllowedPosters(topic), viewerID)
}

func validateTopicReplyBounds(app core.App, acc AccessContext, topic *core.Record, content string) error {
	if topic == nil || isTopicStaff(acc) {
		return nil
	}
	charCount := utf8.RuneCountInString(content)
	if minChars := topic.GetInt("reply_min_chars"); minChars > 0 && charCount < minChars {
		return validationError(fmt.Sprintf("post content must be at least %d characters", minChars))
	}
	maxChars := topic.GetInt("reply_max_chars")
	if maxChars == 0 {
		maxChars = loadForumSettings(app).MaxCharsPerPost
	}
	if maxChars > 0 && charCount > maxChars {
		return validationError(fmt.Sprintf("post content must not exceed %d characters", maxChars))
	}
	return nil
}

func decorateTopicViewerFields(app core.App, acc AccessContext, payload map[string]any, topic *core.Record, viewerID string) {
	canSpecial := canEditTopicSpecialSettings(app, acc, topic, viewerID)
	payload["can_edit_special_settings"] = canSpecial
	payload["viewer_can_post"] = canPostInTopic(acc, topic, viewerID)
	// Effective premoderation for THIS reader (§1/§4): `requires_approval`
	// is what a new post by this viewer would face (master toggle on,
	// category/topic trigger, staff exempt); `moderated` is the same fact
	// WITHOUT the exemption — the topic is premoderated for ordinary
	// authors, which is what the reply form tells staff ("you are exempt,
	// your reply publishes immediately") while `requires_approval` stays
	// false for them. `pending_approval` marks a topic hidden from public
	// lists because its opener is unapproved — the indicator the lists
	// and the topic header render.
	payload["requires_approval"] = requiresApproval(app, topic) && !premodexempt(acc)
	payload["moderated"] = requiresApproval(app, topic)
	payload["pending_approval"] = !topicPubliclyVisible(app, topic)
	// The author and staff always see their hidden topic (§3) — `viewer_can_view`
	// lets the client distinguish "hidden from me" from "hidden, pending".
	payload["viewer_can_view_pending"] = topicVisibleToReader(app, acc, viewerID, topic)
	if canSpecial {
		uids := effectiveAllowedPosters(topic)
		payload["allowed_posters"] = uids
		payload["allowed_roles"] = decodeRoleIDList(topic.Get("allowed_roles"))
		displays := loadAuthorDisplays(app, uids)
		users := make([]map[string]any, 0, len(uids))
		for _, uid := range uids {
			entry := map[string]any{
				"id":       uid,
				"nickname": uid,
			}
			if d, ok := displays[uid]; ok {
				entry["nickname"] = d.Nickname
				entry["avatar_url"] = d.AvatarURL
				entry["role"] = d.Role
			}
			users = append(users, entry)
		}
		payload["allowed_posters_users"] = users
	}
}

// createTopicHandler creates a new topic along with its initial post in one transaction.
func createTopicHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	raw, err := readBodyLimited(e, maxTopicBodyBytes)
	if err != nil {
		return err
	}

	var form createTopicForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}

	form.CategoryID = strings.TrimSpace(form.CategoryID)
	if form.CategoryID == "" {
		return validationError("category_id is required")
	}

	title, err := forum.ValidateTopicTitle(form.Title)
	if err != nil {
		return validationError(err.Error())
	}

	description, err := forum.ValidateTopicDescription(form.Description)
	if err != nil {
		return validationError(err.Error())
	}

	content, err := forum.ValidatePostContent(form.Content)
	if err != nil {
		return validationError(err.Error())
	}

	acc := AccessFrom(e)
	// The unverified-write-rights architecture (plan PLAN_UNVERIFIED_WRITE_RIGHTS_2026-10-21)
	// delegates the write decision to categoryWriteAllowed, which correctly
	// permits guest-zone posting for pending/unverified accounts and refuses
	// them elsewhere. No requireVerified gate here anymore.
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		// Verify category exists
		category, err := txApp.FindRecordById(categoriesCollectionName, form.CategoryID)
		if err != nil || category == nil {
			return 0, nil, notFoundError("category not found")
		}

		// A category-level override can GRANT `create_topic` to a role that lacks
		// it globally; an explicit role list that excludes the caller denies it.
		allowed, err := categoryWriteAllowed(txApp, acc, form.CategoryID, auth.PermCreateTopic)
		if err != nil {
			return 0, nil, internalError("failed to resolve category permission", err)
		}
		if !allowed {
			return 0, nil, forbiddenError("you cannot create topics in this category")
		}
		// Extended settings at creation: the SAME gates as PATCH
		// /topics/{id} (updateTopicHandler), evaluated against the author
		// the new topic is about to have. The creator is that author by
		// construction, so a display key is honoured only when the caller
		// may edit their own topic (edit_self_topic) or is staff
		// (edit_others_topics / moderate_content); a special key only
		// when canEditTopicSpecialSettings would pass for the author of
		// the topic in this category. A key the caller may not set
		// refuses the whole create — a topic born with different settings
		// than the author picked is worse than no topic.
		//
		// Guests have no account to author the topic, hence no edit right
		// at all: any extended key from a guest is refused, and the create
		// falls back to the defaults below.
		hasDisplaySettings := form.ShowCharCountChips != nil || form.ShowEditedNote != nil ||
			form.ShowProfileFields != nil || form.ForbidMaskPosts != nil || form.ForbidDice != nil
		hasSpecialSettings := form.RequirePostApproval != nil ||
			form.AllowedPostersEnabled != nil || form.AllowedPosters != nil ||
			form.AllowedRoles != nil || form.IsGameTopic != nil || form.ReplyMinChars.set ||
			form.ReplyMaxChars.set || form.ForbidDeletePosts != nil

		canEditDisplay := false
		if e.Auth != nil {
			canEditDisplay = isTopicStaff(acc) || auth.Has(acc.Permissions, auth.PermEditSelfTopic)
		}
		if hasDisplaySettings && !canEditDisplay {
			return 0, nil, forbiddenError("you cannot change display settings for a new topic")
		}
		if hasSpecialSettings {
			if e.Auth == nil {
				return 0, nil, forbiddenError("you cannot change special settings for a new topic")
			}
			// The prospective-topic twin of canEditTopicSpecialSettings:
			// viewer == author (the creator) and the category is the one
			// already loaded above, so no throwaway topic record is
			// needed (a zero-value core.Record would panic on Set).
			canSpecial := isTopicStaff(acc) ||
				auth.Has(acc.Permissions, auth.PermEditSelfTopic) && category.GetBool("show_special_settings")
			if !canSpecial {
				return 0, nil, forbiddenError("you cannot change special settings for a new topic")
			}
		}
		if form.IsGameTopic != nil && !loadForumSettings(txApp).EnableGameTopics {
			return 0, nil, forbiddenError("game topics feature is disabled")
		}
		// A topic born with dice forbidden keeps its [dice=N] tags as
		// literal text — exactly what forbid_dice does to REPLIES today
		// (BBCode renders the raw tag, test
		// TestTopicExtendedSettings_PermissionsAndGates §5). So when the
		// author is setting forbid_dice=true themselves, the dice
		// permission check must not refuse the create for dice that will
		// never be rolled, and the opening post must not mint rolls
		// either (handled below). Without the flag the check runs as
		// before.
		forbidDiceAtCreate := form.ForbidDice != nil && *form.ForbidDice
		if !forbidDiceAtCreate {
			if err := ensureForumDiceAllowed(txApp, acc, form.CategoryID, content); err != nil {
				return 0, nil, err
			}
		}

		topicsCol, err := txApp.FindCollectionByNameOrId(topicsCollectionName)
		if err != nil {
			return 0, nil, internalError("topics collection unavailable", err)
		}
		postsCol, err := txApp.FindCollectionByNameOrId(postsCollectionName)
		if err != nil {
			return 0, nil, internalError("posts collection unavailable", err)
		}

		// Extended settings values, validated BEFORE any row exists (the
		// whole create is one transaction, so a refusal below rolls back
		// cleanly — but validating up front keeps the error a 400 rather
		// than a failed save). Defaults are the create-time defaults the
		// topic has always been born with; a present key overrides.
		showCharCountChips := false
		if form.ShowCharCountChips != nil {
			showCharCountChips = *form.ShowCharCountChips
		}
		showEditedNote := true
		if form.ShowEditedNote != nil {
			showEditedNote = *form.ShowEditedNote
		}
		showProfileFields := []string{}
		if form.ShowProfileFields != nil {
			// Same normalisation as PATCH: trim, dedupe, cap at 50.
			seen := map[string]bool{}
			for _, f := range *form.ShowProfileFields {
				key := strings.TrimSpace(f)
				if key == "" || seen[key] {
					continue
				}
				seen[key] = true
				showProfileFields = append(showProfileFields, key)
				if len(showProfileFields) >= 50 {
					break
				}
			}
		}
		forbidMaskPosts := false
		if form.ForbidMaskPosts != nil {
			forbidMaskPosts = *form.ForbidMaskPosts
		}
		forbidDice := false
		if form.ForbidDice != nil {
			forbidDice = *form.ForbidDice
		}

		allowedPostersEnabled := false
		if form.AllowedPostersEnabled != nil {
			allowedPostersEnabled = *form.AllowedPostersEnabled
		}
		allowedPosters := []string{}
		if e.Auth != nil {
			allowedPosters = []string{e.Auth.Id}
		}
		if form.AllowedPosters != nil {
			// Same rule as PATCH: the author is always in the list.
			nextList := make([]string, 0, len(*form.AllowedPosters)+1)
			seen := map[string]bool{}
			if e.Auth != nil && e.Auth.Id != "" {
				seen[e.Auth.Id] = true
				nextList = append(nextList, e.Auth.Id)
			}
			for _, rawUID := range *form.AllowedPosters {
				uid := strings.TrimSpace(rawUID)
				if uid == "" || seen[uid] {
					continue
				}
				uRec, uErr := txApp.FindRecordById(usersCollectionName, uid)
				if uErr != nil || uRec == nil || isUserDeleted(uRec) {
					return 0, nil, validationError(fmt.Sprintf("unknown user in allowed_posters: %s", uid))
				}
				seen[uid] = true
				nextList = append(nextList, uid)
			}
			allowedPosters = nextList
		}
		allowedRoles := []string{}
		if form.AllowedRoles != nil {
			if slices.Contains(*form.AllowedRoles, auth.CategoryInheritMarker) {
				return 0, nil, validationError("the inherit marker cannot be used as a topic role")
			}
			roles, rErr := validateAllowedRoles(txApp, *form.AllowedRoles)
			if rErr != nil {
				return 0, nil, rErr
			}
			allowedRoles = roles
		}
		isGameTopic := loadForumSettings(txApp).EnableGameTopics && category.GetBool("default_game_topic")
		if form.IsGameTopic != nil {
			isGameTopic = *form.IsGameTopic
		}
		replyMinChars := 0
		if form.ReplyMinChars.set {
			replyMinChars = form.ReplyMinChars.value
		}
		replyMaxChars := 0
		if form.ReplyMaxChars.set {
			replyMaxChars = form.ReplyMaxChars.value
		}
		if replyMinChars < 0 || replyMaxChars < 0 {
			return 0, nil, validationError("character limits cannot be negative")
		}
		if replyMinChars > forum.MaxPostContentLen || replyMaxChars > forum.MaxPostContentLen {
			return 0, nil, validationError(fmt.Sprintf("character limits cannot exceed %d", forum.MaxPostContentLen))
		}
		if replyMaxChars > 0 && replyMinChars > replyMaxChars {
			return 0, nil, validationError("minimum characters cannot exceed maximum characters")
		}
		forbidDeletePosts := false
		if form.ForbidDeletePosts != nil {
			forbidDeletePosts = *form.ForbidDeletePosts
		}

		// 1. Create topic record
		topic := core.NewRecord(topicsCol)
		topic.Set("category_id", form.CategoryID)
		if e.Auth != nil {
			setAccountAuthorRef(topic, e.Auth.Id)
		} else {
			// Guest display name is an immutable content snapshot
			// stored on the AuthorRef columns (guest_display_name).
			guestNickname, err := forum.ValidateGuestNickname(form.GuestNickname)
			if err != nil {
				return 0, nil, validationError(err.Error())
			}
			setGuestAuthorRef(topic, guestNickname)
			topic.Set("guest_principal_id", guestPrincipalIDFromRequest(e))
		}
		topic.Set("title", title)
		topic.Set("description", description)
		topic.Set("posts_count", 1)
		topic.Set("locked", false)
		topic.Set("pinned", false)
		topic.Set("show_char_count_chips", showCharCountChips)
		topic.Set("show_edited_note", showEditedNote)
		topic.Set("show_profile_fields", showProfileFields)
		topic.Set("forbid_mask_posts", forbidMaskPosts)
		topic.Set("forbid_dice", forbidDice)
		topic.Set("allowed_posters_enabled", allowedPostersEnabled)
		topic.Set("allowed_posters", allowedPosters)
		topic.Set("allowed_roles", allowedRoles)
		// The topic's own premoderation trigger (§1, a SPECIAL setting).
		// Stored verbatim even with the master toggle off — toggles stay
		// editable while the feature is off so they can be configured
		// before switching it on. Absent key = the create default (false).
		requirePostApproval := false
		if form.RequirePostApproval != nil {
			requirePostApproval = *form.RequirePostApproval
		}
		topic.Set("require_post_approval", requirePostApproval)
		topic.Set("is_game_topic", isGameTopic)
		topic.Set("reply_min_chars", replyMinChars)
		topic.Set("reply_max_chars", replyMaxChars)
		topic.Set("forbid_delete_posts", forbidDeletePosts)

		// Resolved before the first Save so a forbidden mask aborts the whole
		// command rather than leaving a half-written topic behind. In-topic
		// resolver: a topic born with forbid_mask_posts refuses an explicit
		// mask exactly like a reply in an existing such topic.
		var characterID string
		if e.Auth != nil {
			characterID, err = resolveAuthorCharacterInTopic(txApp, e.Auth.Id, form.CharacterID, forbidMaskPosts)
			if err != nil {
				return 0, nil, err
			}
		}
		topic.Set("author_character_id", characterID)

		if err := txApp.Save(topic); err != nil {
			return 0, nil, internalError(fmt.Sprintf("failed to create topic: %v", err), err)
		}

		// The opening post is a post like any other, so it obeys the same
		// reply bounds as replies do: the topic's own reply_max_chars (0
		// here, a brand-new topic has no per-topic override yet), falling
		// back to the forum setting MaxCharsPerPost (0 = unlimited). Before
		// this check the first post only went through ValidatePostContent's
		// flat 65536 cap, so a forum-wide 15000 limit could be bypassed
		// simply by opening a new topic instead of replying. The check runs
		// inside the transaction, so a refusal rolls the topic back too.
		if err := validateTopicReplyBounds(txApp, acc, topic, content); err != nil {
			return 0, nil, err
		}

		// 2. The opening post. It carries no sequence: ordering is by `created`,
		// and this post is by construction the earliest in the topic.
		post := core.NewRecord(postsCol)
		post.Set("topic_id", topic.Id)
		if e.Auth != nil {
			setAccountAuthorRef(post, e.Auth.Id)
		} else {
			guestNickname := topic.GetString(guestDisplayNameField)
			setGuestAuthorRef(post, guestNickname)
			post.Set("guest_principal_id", guestPrincipalIDFromRequest(e))
		}
		post.Set("content", content)
		// The topic and its opening message are always the same voice, so the
		// mask is resolved ONCE and written to both rows.
		post.Set("author_character_id", characterID)
		// Same for the throws: SEC-08 — server-generated from the RAW
		// `[dice=N]` tags in the body, stored with it, in the same
		// transaction as the post. A topic born with forbid_dice=true
		// never mints: the tags stay literal, exactly as they do in a
		// reply to an existing forbid_dice topic.
		if forbidDice {
			post.Set("rolls", map[string]any{})
		} else {
			serverContent, serverRolls, err := forum.MintDice(content)
			if err != nil {
				return 0, nil, internalError("dice generation failed", err)
			}
			if err := writeRolls(post, serverContent, serverRolls); err != nil {
				return 0, nil, validationError(err.Error())
			}
			post.Set("content", serverContent)
		}

		// PREMODERATION (§1): in a premoderated category the opening post is
		// born pending and the topic stays hidden from public lists until
		// approval (posts_count 0, no last_post, no counters, no
		// notifications — approvePostTx owes all of it). A topic asking for
		// approval in an ordinary category is visible immediately; only its
		// REPLIES queue.
		pending := requiresApprovalForCategory(txApp, category, requirePostApproval) && !premodexempt(acc)
		if pending {
			post.Set("moderation_state", moderationPending)
		} else {
			post.Set("moderation_state", moderationApproved)
		}
		// A pending topic does not count as a topic yet (§2).
		topic.Set("posts_count", 0)

		if err := txApp.Save(post); err != nil {
			return 0, nil, internalError("failed to create initial post", err)
		}

		// SEARCH INDEX (same transaction): an approved opener enters
		// posts_fts now; a pending opener stays out until approval makes
		// the topic public (approvePostTx).
		if err := ftsIndexPost(txApp, post, topic); err != nil {
			return 0, nil, err
		}

		// The topic and its opening message are always the same voice, so the
		// opener AuthorRef is a projection of the post row — never a separately
		// validated nickname. setTopicOpener copies the post's stored variant.
		setTopicOpener(topic, post)
		topic.Set("first_post_pinned", form.PinFirstPost)

		if !pending {
			// 3. Update topic's last_post projection through the single writer, so
			// the id, timestamp, kind, account id, guest name and mask agree.
			setLastPostProjection(topic, post)
			topic.Set("posts_count", 1)
			// A topic born public became public at its own creation: stamp the
			// approval moment (= now) so sortCreatedOf treats it exactly like a
			// long-approved topic. A topic born pending stays NULL until
			// approvePostTx stamps the real approval moment (§3).
			touchTopicSortAfterApproval(topic, types.NowDateTime())

			// The opening post is a post like any other, so it notifies like any
			// other: subscribers of a brand-new topic (only the author, who is
			// skipped), quoted authors, mentions.
			var actorID string
			if e.Auth != nil {
				actorID = e.Auth.Id
			}
			dispatchPostNotifications(txApp, actorID, post, topic.GetString("title"))

			// 4. The author gains one topic AND its opening post. Both counters move
			// here, in the same transaction as the rows that justify them.
			if e.Auth != nil {
				if err := adjustUserPostCount(txApp, e.Auth.Id, 1); err != nil {
					return 0, nil, err
				}
				if err := adjustUserTopicCount(txApp, e.Auth.Id, 1); err != nil {
					return 0, nil, err
				}
			}
		}

		if err := txApp.Save(topic); err != nil {
			return 0, nil, internalError("failed to update topic projection", err)
		}

		if pending {
			publishQueueChange(txApp, topic, post)
		} else {
			publishTopicSignal(txApp, topic)
		}

		// Economy automation (§8): metrics + outbox events (post +
		// topic), applied async by the worker. INSIDE the !pending guard
		// (economy×premoderation seam): a topic born pending enqueues
		// nothing — approvePostTx owes the side effects on approval.
		if !pending && e.Auth != nil {
			if err := enqueuePostCreatedSideEffects(txApp, post, topic, e.Auth.Id, true); err != nil {
				return 0, nil, err
			}
		}

		// The author display fields are resolved BEFORE the transaction commits,
		// so the very first render of a brand-new topic already shows a name
		// instead of a placeholder that only fills in on the next poll. The
		// counters written above are part of the same transaction, so this read
		// cannot observe a half-written author.
		topicOut := topicPayload(topic)
		postOut := postPayload(post)
		decorateTopicAuthors(txApp, []map[string]any{topicOut})
		decorateTopicViewerFields(txApp, acc, topicOut, topic, viewerIDFromEvent(e))
		decoratePostAuthors(txApp, []map[string]any{postOut}, readerFromAccess(AccessFrom(e), e.Auth != nil, viewerIDFromEvent(e)))
		decoratePostReactions(txApp, []map[string]any{postOut}, viewerIDFromEvent(e))
		attachPostWidgets(txApp, []map[string]any{postOut}, viewerIDFromEvent(e), isEconomyAdmin(AccessFrom(e)))
		redactPostRolls([]map[string]any{postOut}, AccessFrom(e))
		redactPostHides(txApp, []map[string]any{postOut}, AccessFrom(e), viewerIDFromEvent(e))
		redactPostModeration([]map[string]any{postOut}, acc, viewerIDFromEvent(e))

		resp := map[string]any{
			"topic":      topicOut,
			"first_post": postOut,
			// `post` mirrors `first_post`. The create response had two names for
			// one object and each caller picked a different one, so the topic
			// form read `topicId` (never sent) and the reply path read `postId`
			// (never sent). One canonical name, mirrored for the callers that
			// already speak it.
			"post":       postOut,
			"topic_id":   topic.Id,
			"request_id": requestIDFrom(e),
		}
		return http.StatusCreated, resp, nil
	})

	return writeCommandResult(e, outcome, err)
}

// listTopicsHandler lists topics with keyset pagination.
//
// It filters nothing: since 1767700000 a deleted topic is a GONE row, so
// there is no flag left to filter on and no "non-deleted" qualifier to apply.
func listTopicsHandler(e *core.RequestEvent) error {
	settings := loadForumSettings(e.App)
	limit := forum.ClampLimit(parseIntParam(e.Request.URL.Query().Get("limit"), settings.TopicsPerPage), settings.TopicsPerPage)
	categoryID := strings.TrimSpace(e.Request.URL.Query().Get("category_id"))

	// Pinned-first ranking is a CATEGORY-PAGE guarantee, and it is requested
	// EXPLICITLY, never inferred. The one screen that renders a category's topic
	// table (CategoryPage → fetchSecuredTopics) sends `pinned_first=1`; every
	// other reader of this endpoint wants pure recency — the global /active-topics
	// and /new-replies feeds, AND subscribeToTopics / subscribeToLastTopicInCategory,
	// which read a category's topics for index and last-post cards while still
	// expecting "newest first". Inferring the pin from the mere presence of a
	// category_id handed those callers a pinned block they never asked for; an
	// explicit flag keeps the guarantee exactly where it belongs.
	pinPriority := parseIntParam(e.Request.URL.Query().Get("pinned_first"), 0) == 1

	// sort_by=replies ranks the whole list by posts_count DESC (most discussed
	// first), with id DESC as tiebreak. Mutually exclusive with pinned_first.
	sortBy := strings.TrimSpace(e.Request.URL.Query().Get("sort_by"))
	sortByReplies := sortBy == "replies"

	cursor := strings.TrimSpace(e.Request.URL.Query().Get("cursor"))
	page := parseIntParam(e.Request.URL.Query().Get("page"), 1)
	if page < 1 {
		page = 1
	}
	// `unread=1` narrows the list to the caller's topics with replies they have
	// not seen. It is a FILTER, not a different endpoint: the same ordering, the
	// same paging and the same `total` apply, which is why the client can page an
	// unread feed without a second code path.
	unreadOnly := parseIntParam(e.Request.URL.Query().Get("unread"), 0) == 1

	// No `deleted` filter here.
	//
	// Migration 1767700000 dropped that column when deletion became HARD: a
	// deleted topic is removed, not flagged. The filter outlived the column, so
	// SQLite rejected the whole statement ("no such column: deleted") and the
	// handler answered 500 — for EVERY category, whether or not it had topics,
	// because the query never got far enough to look at the data.
	//
	// Nothing caught it because no test exercised this route: the topic suite
	// only ever POSTed. See TestListTopicsRunsAgainstLiveSchema.
	query := e.App.RecordQuery(topicsCollectionName)

	var where []dbx.Expression
	if categoryID != "" {
		where = append(where, dbx.HashExp{"category_id": categoryID})
		query = query.AndWhere(dbx.HashExp{"category_id": categoryID})
	}

	// Resolve the caller's access context once — guests resolve to the guest
	// baseline (view_forum), so a signed-out visitor sees exactly the topics
	// in categories the guest role may view.
	acc := AccessFrom(e)

	// Allowed category IDs for this caller. When a specific category was
	// requested, the list collapses to that single category — and if the
	// caller may not view it, the answer is empty (the topic's existence in
	// a hidden section never leaks).
	var allowedCategoryIDs []string
	if categoryID != "" {
		allowed, err := canViewCategory(e.App, acc, categoryID)
		if err != nil || !allowed {
			// Category exists but the caller's role is not in the category's
			// allowed_roles — answer 200 with restricted flag so the client
			// renders "access denied" without an HTTP error in Network tab.
			return e.JSON(http.StatusOK, map[string]any{
				"items":       []map[string]any{},
				"total":       0,
				"page":        page,
				"per_page":    limit,
				"next_cursor": "",
				"restricted":  true,
				"message":     "topic is in a restricted category",
				"request_id":  requestIDFrom(e),
			})
		}
		allowedCategoryIDs = []string{categoryID}
	} else {
		// Global feed: list every category and keep only the ones this caller
		// may view. A category the caller cannot see contributes no topics.
		allCats, err := e.App.FindAllRecords(categoriesCollectionName, nil)
		if err != nil {
			return internalError("failed to list categories", err)
		}
		for _, c := range allCats {
			allowed, err := canViewCategory(e.App, acc, c.Id)
			if err != nil || !allowed {
				continue
			}
			allowedCategoryIDs = append(allowedCategoryIDs, c.Id)
		}
	}

	if len(allowedCategoryIDs) == 0 {
		return e.JSON(http.StatusOK, map[string]any{
			"items":       []map[string]any{},
			"total":       0,
			"page":        page,
			"per_page":    limit,
			"next_cursor": "",
			"request_id":  requestIDFrom(e),
		})
	}

	// Blacklist content filters (CONCEPT_Blacklist.md §3.5-3.6): the
	// GLOBAL feeds (active topics, new replies, latest widget) exclude
	// the caller's hidden topics and every topic in their hidden
	// categories, in the query so total/pagination page over the
	// visible set. A category page (category_id set) is NOT filtered
	// here: hidden topics render there as stubs (or vanish) per the
	// member's own preference, client-side. Toggle off = no filtering.
	var hiddenTopicIDs []string
	if categoryID == "" && e.Auth != nil {
		filters := loadUserFilters(e.App, e.Auth.Id)
		if len(filters.HiddenCategories) > 0 {
			kept := allowedCategoryIDs[:0]
			for _, id := range allowedCategoryIDs {
				if !filters.HiddenCategories[id] {
					kept = append(kept, id)
				}
			}
			allowedCategoryIDs = kept
			if len(allowedCategoryIDs) == 0 {
				return e.JSON(http.StatusOK, map[string]any{
					"items":       []map[string]any{},
					"total":       0,
					"page":        page,
					"per_page":    limit,
					"next_cursor": "",
					"request_id":  requestIDFrom(e),
				})
			}
		}
		for id := range filters.HiddenTopics {
			hiddenTopicIDs = append(hiddenTopicIDs, id)
		}
	}

	inArgs := make([]any, len(allowedCategoryIDs))
	for i, id := range allowedCategoryIDs {
		inArgs[i] = id
	}
	where = append(where, dbx.In("category_id", inArgs...))
	query = query.AndWhere(dbx.In("category_id", inArgs...))
	if len(hiddenTopicIDs) > 0 {
		hiddenArgs := make([]any, len(hiddenTopicIDs))
		for i, id := range hiddenTopicIDs {
			hiddenArgs[i] = id
		}
		where = append(where, dbx.NotIn("id", hiddenArgs...))
		query = query.AndWhere(dbx.NotIn("id", hiddenArgs...))
	}

	// PREMODERATION (§1/§3) pagination seam (new-features остаточный шов 2):
	// for a PUBLIC reader the hidden-topic filter now lives in the query, so
	// LIMIT/OFFSET/cursor and `total` page over the VISIBLE set — a page can
	// no longer come back short because hidden topics occupied its slots.
	// publiclyVisibleTopicsExpr is the SQL twin of publiclyVisibleTopicIDs
	// (its contract: the topics table is aliased `t`; PocketBase's
	// RecordQuery over `topics` selects FROM topics with no alias, hence
	// the table name in the head of the expression). Readers who may see
	// hidden topics (moderate_content holders, the topic author) keep the
	// post-facto branch below, where the "short page" never applies: every
	// row of their page is meant to be shown, pending or not.
	viewerID := viewerIDFromEvent(e)
	if !canModerateContent(acc) {
		// Public reader: page over the visible set only. The author's own
		// hidden topics stay visible (with pending_approval) — the OR arms
		// are exactly topicVisibleToReader's author branches in SQL: an
		// account matches author_id, a guest matches the verified
		// principal stamped at creation (topics.guest_principal_id).
		visExpr := publiclyVisibleTopicsExprOn(topicsCollectionName)
		authorArms := []string{}
		params := dbx.Params{}
		if viewerID != "" {
			params["viewer"] = viewerID
			authorArms = append(authorArms, "author_id = {:viewer}")
		}
		if acc.GuestPrincipalID != "" {
			params["guest"] = acc.GuestPrincipalID
			authorArms = append(authorArms, "guest_principal_id = {:guest}")
		}
		if len(authorArms) > 0 {
			authorExpr := "(" + visExpr + " OR " + strings.Join(authorArms, " OR ") + ")"
			query = query.AndWhere(dbx.NewExp(authorExpr, params))
			where = append(where, dbx.NewExp(authorExpr, params))
		} else {
			query = query.AndWhere(dbx.NewExp(visExpr))
			where = append(where, dbx.NewExp(visExpr))
		}
	}

	// The unread filter resolves the caller's unread topic ids first and pins the
	// main query to them.
	//
	// Pinning by id rather than re-expressing the join is deliberate: the
	// predicate lives in ONE place (`unreadTopicsPredicate`) and is shared with the
	// unread badge counter, so the feed and the number in the tab title cannot drift
	// apart. Two copies of "what counts as unread" is how a member ends up with a
	// badge reading 40 and a feed that can only ever show 20.
	if unreadOnly {
		ids, err := unreadTopicIDs(e)
		if err != nil {
			return internalError("failed to resolve unread topics", err)
		}
		if len(ids) == 0 {
			// Nothing unread. Answered as an empty page rather than as a filter that
			// matched nothing, because `dbx.In` with an empty slice produces invalid
			// SQL — and an unread feed is a legitimate empty state, not a reason to
			// 500 the tab the member just clicked.
			return e.JSON(http.StatusOK, map[string]any{
				"items":       []map[string]any{},
				"total":       0,
				"page":        page,
				"per_page":    limit,
				"next_cursor": "",
				"request_id":  requestIDFrom(e),
			})
		}
		inArgs := make([]any, len(ids))
		for i, id := range ids {
			inArgs[i] = id
		}
		where = append(where, dbx.In("id", inArgs...))
		query = query.AndWhere(dbx.In("id", inArgs...))
	}

	// Keyset pagination cursor. The cursor shape mirrors the ordering, and the
	// ordering is pin-aware ONLY when pinned_first was requested (pinPriority).
	// Encoding the pin for a recency feed — where pinned topics are NOT ranked
	// first — would make the predicate jump to a rank the list never used, so the
	// two cursor shapes stay distinct:
	//
	//   pinned_first=1  → `pinned|last_post_created|id`  (pinned DESC first)
	//   everything else → `last_post_created|id`          (recency only)
	if cursor != "" {
		parts := strings.Split(cursor, "|")
		if pinPriority && len(parts) == 3 {
			pinned := parts[0] == "1"
			lastPostCreated := parts[1]
			lastID := parts[2]

			// Keyset predicate for (pinned DESC, sort_created DESC, id DESC) —
			// the sort axis is MAX(last_post_created, approved_at), the same
			// expression as the ORDER BY above (§3). Legacy cursors carry a
			// plain last_post_created value for this slot: still a valid
			// boundary on the same axis, so mixed cursors degrade gracefully.
			query = query.AndWhere(dbx.NewExp(
				"(pinned < {:pinned}) OR (pinned = {:pinned} AND MAX(last_post_created, approved_at) < {:created}) OR (pinned = {:pinned} AND MAX(last_post_created, approved_at) = {:created} AND id < {:id})",
				dbx.Params{
					"pinned":  pinned,
					"created": lastPostCreated,
					"id":      lastID,
				},
			))
		} else if !pinPriority && len(parts) == 2 {
			lastPostCreated := parts[0]
			lastID := parts[1]

			// Keyset predicate for (sort_created DESC, id DESC)
			query = query.AndWhere(dbx.NewExp(
				"(MAX(last_post_created, approved_at) < {:created}) OR (MAX(last_post_created, approved_at) = {:created} AND id < {:id})",
				dbx.Params{
					"created": lastPostCreated,
					"id":      lastID,
				},
			))
		} else if sortByReplies && len(parts) == 2 {
			lastPostsCount := parts[0]
			lastID := parts[1]

			// Keyset predicate for (posts_count DESC, id DESC)
			query = query.AndWhere(dbx.NewExp(
				"(posts_count < {:count}) OR (posts_count = {:count} AND id < {:id})",
				dbx.Params{
					"count": lastPostsCount,
					"id":    lastID,
				},
			))
		}
	}

	// Pinned-first ranking is a CATEGORY-PAGE guarantee, requested via
	// pinned_first=1. Everywhere else — the global /active-topics and /new-replies
	// feeds, and the category reads that back the index cards (subscribeToTopics,
	// subscribeToLastTopicInCategory) — a pinned topic must NOT outrank a fresher
	// one: a member scanning "latest activity" expects pure recency, with the pin
	// acting only as a row icon. Ordering those lists by pin would strand an old
	// pinned announcement above every recent reply.
	// PREMODERATION (§3): recency is sortCreatedOf — MAX(last_post_created,
	// approved_at) — so a topic approved out of the queue sorts by its
	// APPROVAL date, not by when its opener was written. For topics born
	// public approved_at sits at creation (≤ last_post_created), so the
	// ordering is unchanged; the column is indexed by the same expression
	// the cursor predicate below carries.
	if pinPriority {
		query = query.OrderBy("pinned DESC", "MAX(last_post_created, approved_at) DESC", "id DESC")
	} else if sortByReplies {
		query = query.OrderBy("posts_count DESC", "id DESC")
	} else {
		query = query.OrderBy("MAX(last_post_created, approved_at) DESC", "id DESC")
	}
	query = query.Limit(int64(limit + 1))

	// Page pagination, offset-based, for the CATEGORY VIEW. It applies only when
	// no cursor was supplied: a keyset cursor already encodes the position, and
	// adding an offset on top of it would skip rows the cursor did not name.
	//
	// The category page paginates by number ("page 2 of 5"), which is what the
	// legacy Firestore query did with .startAfter(lastDoc) fed by a running
	// offset — so without this the view could only ever show page 1 no matter
	// which page the member asked for.
	if cursor == "" && page > 1 {
		query = query.Offset(int64((page - 1) * limit))
	}

	var records []*core.Record
	if err := query.All(&records); err != nil {
		return internalError("failed to list topics", err)
	}

	var nextCursor string
	if len(records) > limit {
		lastRec := records[limit-1]
		records = records[:limit]
		// The cursor carries the SORT value (sortCreatedOf), the same axis the
		// ORDER BY and the predicate above use — a plain last_post_created
		// here would resume mid-list for a just-approved topic.
		lastPostCreated := sortCreatedOf(lastRec).String()
		if pinPriority {
			// pinned_first request: encode the pin so the cursor can resume after
			// the pinned-first block (pinned|last_post_created|id).
			pinnedFlag := "0"
			if lastRec.GetBool("pinned") {
				pinnedFlag = "1"
			}
			nextCursor = fmt.Sprintf("%s|%s|%s", pinnedFlag, lastPostCreated, lastRec.Id)
		} else if sortByReplies {
			// Replies feeds: no pin, no timestamp — the cursor is posts_count|id.
			lastPostsCount := lastRec.GetInt("posts_count")
			nextCursor = fmt.Sprintf("%d|%s", lastPostsCount, lastRec.Id)
		} else {
			// Recency feeds: no pin in the ordering, so none in the cursor
			// (last_post_created|id).
			nextCursor = fmt.Sprintf("%s|%s", lastPostCreated, lastRec.Id)
		}
	}

	// PREMODERATION (§1/§3): a hidden topic (unapproved opener) is dropped
	// from public lists. The author and moderate_content holders keep it —
	// with `pending_approval` set — so they can act on it from the list.
	items := make([]map[string]any, 0, len(records))
	visibleIDs := make([]string, 0, len(records))
	for _, r := range records {
		visibleIDs = append(visibleIDs, r.Id)
	}
	publicVisible := publiclyVisibleTopicIDs(e.App, visibleIDs)
	for _, r := range records {
		if !publicVisible[r.Id] && !topicVisibleToReader(e.App, acc, viewerID, r) {
			continue
		}
		payload := topicPayload(r)
		if !publicVisible[r.Id] {
			payload["pending_approval"] = true
		}
		items = append(items, payload)
	}
	decorateTopicAuthors(e.App, items)

	// Per-row unread flag, resolved SERVER-side against the SAME predicate the
	// badge and the /new-replies feed use (unreadTopicIDs → unreadTopicsPredicate).
	//
	// The row indicators on the category page and the main index still derive
	// "unread" from a per-device localStorage readMap, which the PocketBase
	// migration left behind from the Firestore era. That map can disagree with the
	// server's read state — a topic read server-side but stale locally keeps its
	// dot forever, and "mark all read" cannot reach it because it is absent from
	// the server's own unread list. Emitting the authoritative flag here gives
	// every row renderer one source of truth; a guest (no e.Auth) keeps the
	// existing behaviour with the field simply absent.
	//
	// TODO(sprint): reuse the ids already resolved above when unreadOnly, and add
	// the same flag to the main-index last-post projection (category_access.go).
	if e.Auth != nil {
		if ids, err := unreadTopicIDs(e); err == nil {
			unreadSet := make(map[string]bool, len(ids))
			for _, id := range ids {
				unreadSet[id] = true
			}
			// Keyed by topic_id, NOT by the records index: the premoderation
			// filter above drops hidden topics from `items`, so positional
			// indexing paired the flag with the WRONG row (and could panic
			// past the end of the shorter slice).
			for _, item := range items {
				if tid, ok := item["id"].(string); ok && tid != "" {
					item["unread"] = unreadSet[tid]
				}
			}
		}
	}

	// `total` is what the client paginates against. It is counted over the same
	// filter as the page, so a category with 45 topics reports 45 on every page
	// rather than the 20 that happen to be in this response.
	total, err := e.App.CountRecords(topicsCollectionName, where...)
	if err != nil {
		return internalError("failed to count topics", err)
	}

	return e.JSON(http.StatusOK, map[string]any{
		"items":       items,
		"total":       int(total),
		"page":        page,
		"per_page":    limit,
		"next_cursor": nextCursor,
		"request_id":  requestIDFrom(e),
	})
}

// getTopicStatsHandler answers GET /api/aerun/topics/{id}/stats — the topic
// page's 15-second freshness read ("did this topic change while I was
// reading it").
//
// WHY A SEPARATE ROUTE. The poll compares posts_count, last_post_id and
// last_post_at against prevTopicStatsRef and calls loadPosts() when one
// moved — that is its whole job. Answering it with GET /topics/{id} carries
// ~1.2 KB of author decoration TopicPage never reads (the same class as the
// row-list-for-a-number defect check-forum-read-contract pins). This route
// answers only what the loop reads, plus `locked`: the is_locked gate is
// refreshed by the same poll, and removing the poll without carrying locked
// leaves readers looking at a live reply form after a moderator closes the
// topic.
//
// NO RequirePermission: a read of a publicly visible topic, same as
// GET /topics/{id}. Visibility is enforced by canViewTopic — a topic in a
// category the caller may not see answers 404, byte-identical to a missing
// topic, so the existence of a hidden thread never leaks. That check was
// MISSING from getTopicHandler (it answered any topic by id); it is added
// there in the same change, because a stats route that checks visibility
// while the full read next to it does not would be the wrong way round.
//
// Guest-safe: the four facts are not caller-scoped, so a signed-out visitor
// gets the same shape.
//
// Field contract (pinned by TestTopicStats*): topic_id, title, category_id,
// author_id, posts_count, last_post_id, last_post_at, posts_revision, locked,
// pinned, first_post_pinned, created, request_id (+ author DTO).
//
// posts_revision is the newest `updated` among the topic's approved,
// non-draft posts. An edit moves neither posts_count nor last_post_id, so
// without it the client's freshness key never moves on an edit and a passive
// reader keeps the old text until reload — the edit's topic.post signal
// re-reads these stats and finds nothing changed. Drafts and pending posts
// are excluded (approvedPostsExpr): a draft autosave must not wake every
// reader of the topic.
// Carries essential metadata so topic open does not require the heavy ~1.2 KB full
// topic read, while shedding heavy author/last_post decoration.
func getTopicStatsHandler(e *core.RequestEvent) error {
	id := e.Request.PathValue("id")
	acc := AccessFrom(e)
	allowed, topic, err := canViewTopic(e.App, acc, id)
	if topic == nil {
		// Deleted / missing topic answers 200 with a deleted flag instead of
		// a cascade of 404s: the client gets one successful response and can
		// render the "topic not found" card without round-tripping every
		// endpoint.
		return e.JSON(http.StatusOK, map[string]any{
			"deleted":    true,
			"topic_id":   id,
			"request_id": requestIDFrom(e),
		})
	}
	if err != nil {
		return internalError("failed to read topic", err)
	}
	if !allowed {
		// Topic exists but the caller's role is not in the category's
		// allowed_roles — answer 200 with deleted + restricted so the
		// client renders "access denied" without an HTTP error in the
		// network tab.
		return e.JSON(http.StatusOK, map[string]any{
			"deleted":    true,
			"restricted": true,

			"message":    "topic is in a restricted category",
			"topic_id":   id,
			"request_id": requestIDFrom(e),
		})
	}

	// PREMODERATION (§1/§6): a hidden topic answers the deleted shape here
	// too — this freshness read carries title/description/author, so without
	// the gate it was a direct link around getTopicHandler's check.
	if !hiddenTopicGate(e.App, acc, viewerIDFromEvent(e), topic) {
		return e.JSON(http.StatusOK, map[string]any{
			"deleted":    true,
			"topic_id":   id,
			"request_id": requestIDFrom(e),
		})
	}

	var latestPosts []*core.Record
	postsRevision := ""
	if err := e.App.RecordQuery(postsCollectionName).
		AndWhere(dbx.NewExp("topic_id = {:topic}", dbx.Params{"topic": topic.Id})).
		AndWhere(approvedPostsExpr()).
		OrderBy("updated DESC", "id DESC").
		Limit(1).
		All(&latestPosts); err == nil && len(latestPosts) > 0 {
		postsRevision = latestPosts[0].GetDateTime("updated").String()
	}

	payload := map[string]any{
		"topic_id": topic.Id,
		"title":    topic.GetString("title"),
		// The first-post editor prefills its description input from the topic
		// state, and the topic state is hydrated from THIS read — without it
		// the editor opened empty even on a topic that plainly had one.
		"description":       topic.GetString("description"),
		"category_id":       topic.GetString("category_id"),
		"author_id":         topic.GetString("author_id"),
		"posts_count":       topic.GetInt("posts_count"),
		"last_post_id":      topic.GetString("last_post_id"),
		"last_post_at":      topic.GetDateTime("last_post_created").String(),
		"posts_revision":    postsRevision,
		"locked":            topic.GetBool("locked"),
		"pinned":            topic.GetBool("pinned"),
		"first_post_pinned": topic.GetBool("first_post_pinned"),
		"created":           topic.GetDateTime("created").String(),
		"request_id":        requestIDFrom(e),
	}
	// The NESTED AuthorRef DTO is what the header's ForumAuthorName reads
	// FIRST (author?.display_name ?? fallbackName). The stats merge on the
	// client spreads stats over the previous topic state, so without this key
	// a stale opener DTO survived every merge — moving the opening post
	// re-filed the opener on the server, but the live header kept naming the
	// author of the post that had LEFT until the page was remounted.
	payload["author"] = authorDTOFromRecord(topic)

	authorID := topic.GetString("author_id")
	if authorID != "" {
		displays := loadAuthorDisplays(e.App, []string{authorID})
		if d, ok := displays[authorID]; ok {
			if dto, ok := payload["author"].(map[string]any); ok && dto != nil {
				dto["display_name"] = d.Nickname
				dto["avatar_url"] = d.AvatarURL
			}
			if d.IsDeleted {
				// A deleted opener keeps the baked account name: no mask may
				// rename it (see decoratePostAuthor — same rule, same reason).
				if dto, ok := payload["author"].(map[string]any); ok && dto != nil {
					dto["deleted"] = true
				}
			}
		}
		if charID := topic.GetString("author_character_id"); charID != "" {
			masks := loadCharacterDisplays(e.App, []string{charID})
			if mask, ok := masks[charID]; ok && mask.OwnerID == authorID {
				// The mask is baked, so a deleted opener still renders under
				// it (see decoratePostAuthor — same rule, same reason).
				if dto, ok := payload["author"].(map[string]any); ok && dto != nil {
					dto["display_name"] = mask.Name
					dto["avatar_url"] = mask.AvatarURL
					dto["is_character"] = true
				}
			}
		}
	} else {
		// Guest topic: the chosen display name travels in guest_display_name
		// (AuthorRef columns, migration 1770000000) and already lives in the
		// nested DTO (authorDTOFromRecord) — no flat key needed.
	}

	return e.JSON(http.StatusOK, payload)
}

// getTopicHandler returns a single topic by ID.
func getTopicHandler(e *core.RequestEvent) error {
	id := e.Request.PathValue("id")
	acc := AccessFrom(e)
	allowed, topic, err := canViewTopic(e.App, acc, id)
	if topic == nil {
		return e.JSON(http.StatusOK, map[string]any{
			"deleted":    true,
			"topic_id":   id,
			"request_id": requestIDFrom(e),
		})
	}
	if err != nil {
		return internalError("failed to read topic", err)
	}
	if !allowed {
		// Topic exists but the caller's role is not in the category's
		// allowed_roles — answer 200 with deleted + restricted so the
		// client renders "access denied" without an HTTP error in the
		// network tab.
		return e.JSON(http.StatusOK, map[string]any{
			"deleted":    true,
			"restricted": true,
			"message":    "topic is in a restricted category",
			"topic_id":   id,
			"request_id": requestIDFrom(e),
		})
	}

	// PREMODERATION (§1): a hidden topic answers the deleted shape to
	// anyone but its author and staff — direct links must not leak it.
	if !topicVisibleToReader(e.App, acc, viewerIDFromEvent(e), topic) {
		return e.JSON(http.StatusOK, map[string]any{
			"deleted":    true,
			"topic_id":   id,
			"request_id": requestIDFrom(e),
		})
	}
	payload := topicPayload(topic)
	decorateTopicAuthors(e.App, []map[string]any{payload})
	decorateTopicViewerFields(e.App, acc, payload, topic, viewerIDFromEvent(e))

	return e.JSON(http.StatusOK, map[string]any{
		"topic":      payload,
		"request_id": requestIDFrom(e),
	})
}

// updateTopicHandler updates topic title, locked, or pinned state.
func updateTopicHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	id := e.Request.PathValue("id")
	raw, err := readBodyLimited(e, maxTopicBodyBytes)
	if err != nil {
		return err
	}

	var form updateTopicForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}

	acc := AccessFrom(e)
	if err := requireNotBanned(acc, "edit a topic"); err != nil {
		return err
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		topic, err := txApp.FindRecordById(topicsCollectionName, id)
		if err != nil || topic == nil {
			return 0, nil, notFoundError("topic not found")
		}

		isAuthor := e.Auth != nil && topic.GetString("author_id") == e.Auth.Id
		// Editing and deleting a stranger's topic are separately assignable, and
		// the delete key deliberately does not imply the edit key. `hasMod` is
		// kept for the three unrelated settings below (lock/pin/move) that are
		// gated by their own dedicated keys OR the legacy umbrella.
		//
		// `edit_self_topic` is enforced here for the first time — authorship alone
		// used to be sufficient, so the key was granted by the matrix, shown in
		// the admin panel, and read by nothing.
		canEditOthers := !isAuthor && auth.Has(acc.Permissions, auth.PermEditOthersTopics)
		canEdit := canEditOthers ||
			(isAuthor && auth.Has(acc.Permissions, auth.PermEditSelfTopic))
		hasMod := canEdit || auth.Has(acc.Permissions, auth.PermDeleteOthersTopics)

		if form.Title != nil {
			if !canEdit {
				return 0, nil, forbiddenError("you cannot change this topic's title")
			}
			newTitle, err := forum.ValidateTopicTitle(*form.Title)
			if err != nil {
				return 0, nil, validationError(err.Error())
			}
			oldTitle := topic.GetString("title")
			topic.Set("title", newTitle)
			if !isAuthor {
				if err := recordAuditLog(txApp, "topic_title_edit", e.Auth.Id, map[string]any{
					"topic_id":  id,
					"old_title": oldTitle,
					"new_title": newTitle,
				}); err != nil {
					return 0, nil, err
				}
			}
		}

		if form.Locked != nil {
			if !auth.Has(acc.Permissions, auth.PermCloseTopics) && !hasMod {
				return 0, nil, forbiddenError("you cannot lock/unlock topics")
			}
			topic.Set("locked", *form.Locked)
			if err := recordAuditLog(txApp, "topic_lock", e.Auth.Id, map[string]any{
				"topic_id": id,
				"locked":   *form.Locked,
			}); err != nil {
				return 0, nil, err
			}
		}

		if form.Pinned != nil {
			if !auth.Has(acc.Permissions, auth.PermPinTopics) && !hasMod {
				return 0, nil, forbiddenError("you cannot pin/unpin topics")
			}
			topic.Set("pinned", *form.Pinned)
			if err := recordAuditLog(txApp, "topic_pin", e.Auth.Id, map[string]any{
				"topic_id": id,
				"pinned":   *form.Pinned,
			}); err != nil {
				return 0, nil, err
			}
		}

		// The description is topic CONTENT, same edit class as the title:
		// the author or a holder of edit_others_topics, and a stranger's edit
		// is audited.
		if form.Description != nil {
			if !canEdit {
				return 0, nil, forbiddenError("you cannot change this topic's description")
			}
			newDescription, err := forum.ValidateTopicDescription(*form.Description)
			if err != nil {
				return 0, nil, validationError(err.Error())
			}
			oldDescription := topic.GetString("description")
			topic.Set("description", newDescription)
			if !isAuthor {
				if err := recordAuditLog(txApp, "topic_description_edit", e.Auth.Id, map[string]any{
					"topic_id":        id,
					"old_description": oldDescription,
					"new_description": newDescription,
				}); err != nil {
					return 0, nil, err
				}
			}
		}

		// Display settings: available to any topic editor (author or staff).
		if form.FirstPostPinned != nil {
			if !canEdit {
				return 0, nil, forbiddenError("you cannot change first post pin for this topic")
			}
			topic.Set("first_post_pinned", *form.FirstPostPinned)
		}
		if form.ShowCharCountChips != nil {
			if !canEdit {
				return 0, nil, forbiddenError("you cannot change display settings for this topic")
			}
			topic.Set("show_char_count_chips", *form.ShowCharCountChips)
		}
		if form.ShowEditedNote != nil {
			if !canEdit {
				return 0, nil, forbiddenError("you cannot change display settings for this topic")
			}
			topic.Set("show_edited_note", *form.ShowEditedNote)
		}
		if form.ShowProfileFields != nil {
			if !canEdit {
				return 0, nil, forbiddenError("you cannot change display settings for this topic")
			}
			fields := make([]string, 0, len(*form.ShowProfileFields))
			seen := map[string]bool{}
			for _, f := range *form.ShowProfileFields {
				key := strings.TrimSpace(f)
				if key == "" || seen[key] {
					continue
				}
				seen[key] = true
				fields = append(fields, key)
				if len(fields) >= 50 {
					break
				}
			}
			topic.Set("show_profile_fields", fields)
		}
		if form.ForbidMaskPosts != nil {
			if !canEdit {
				return 0, nil, forbiddenError("you cannot change display settings for this topic")
			}
			topic.Set("forbid_mask_posts", *form.ForbidMaskPosts)
		}
		if form.ForbidDice != nil {
			if !canEdit {
				return 0, nil, forbiddenError("you cannot change display settings for this topic")
			}
			topic.Set("forbid_dice", *form.ForbidDice)
		}
		// Special settings: staff always, or topic author when category allows `show_special_settings`.
		// RequirePostApproval belongs HERE (special), not in the display
		// group above: the toggle lives in the Special spoiler and is
		// collected with the special payload, so it is gated by the same
		// canEditTopicSpecialSettings as every other special key.
		hasSpecialUpdate := form.RequirePostApproval != nil ||
			form.AllowedPostersEnabled != nil ||
			form.AllowedPosters != nil ||
			form.AllowedRoles != nil ||
			form.IsGameTopic != nil ||
			form.ReplyMinChars.set ||
			form.ReplyMaxChars.set ||
			form.ForbidDeletePosts != nil

		var gameTopicAuthorsToRecompute []string
		if hasSpecialUpdate {
			viewerID := viewerIDFromEvent(e)
			if !canEditTopicSpecialSettings(txApp, acc, topic, viewerID) {
				return 0, nil, forbiddenError("you cannot change special settings for this topic")
			}
			// PREMODERATION (§1): the topic's own approval trigger is a
			// SPECIAL setting (it lives in the Special spoiler). Stored
			// verbatim for anyone except one case: switching it OFF
			// inside a category that requires approval. That refusal keys
			// on the TRANSITION — an unchanged false (the common shape:
			// the category requirement is stronger than any topic, so the
			// stored topic flag is false while its posts still queue) is
			// not an attempt to switch anything off and passes for every
			// editor. Immunity follows publication (OWNER, 2026-12-15):
			// a moderate_content holder is exempt from premoderation as
			// an author (premodexempt) and from this edit guard as an
			// editor — their posts never queue anyway, so the flag has
			// no effect on their own authorship, and an explicit off from
			// them is a deliberate staff setting, stored as sent.
			if form.RequirePostApproval != nil {
				if !*form.RequirePostApproval && topic.GetBool("require_post_approval") && !premodexempt(acc) {
					if cat, cerr := txApp.FindRecordById(categoriesCollectionName, topic.GetString("category_id")); cerr == nil && cat != nil && cat.GetBool("require_post_approval") {
						return 0, nil, validationError("this category requires post approval; the topic cannot turn it off")
					}
				}
				topic.Set("require_post_approval", *form.RequirePostApproval)
			}
			if form.AllowedPostersEnabled != nil {
				topic.Set("allowed_posters_enabled", *form.AllowedPostersEnabled)
				if *form.AllowedPostersEnabled && len(decodeStringList(topic.Get("allowed_posters"))) == 0 && form.AllowedPosters == nil {
					if authorID := topic.GetString("author_id"); authorID != "" {
						topic.Set("allowed_posters", []string{authorID})
					}
				}
			}
			if form.AllowedPosters != nil {
				authorID := topic.GetString("author_id")
				nextList := make([]string, 0, len(*form.AllowedPosters)+1)
				seen := map[string]bool{}
				if authorID != "" {
					seen[authorID] = true
					nextList = append(nextList, authorID)
				}
				for _, rawUID := range *form.AllowedPosters {
					uid := strings.TrimSpace(rawUID)
					if uid == "" || seen[uid] {
						continue
					}
					uRec, uErr := txApp.FindRecordById(usersCollectionName, uid)
					if uErr != nil || uRec == nil || isUserDeleted(uRec) {
						return 0, nil, validationError(fmt.Sprintf("unknown user in allowed_posters: %s", uid))
					}
					seen[uid] = true
					nextList = append(nextList, uid)
				}
				topic.Set("allowed_posters", nextList)
			}
			if form.AllowedRoles != nil {
				// The category inherit marker means "follow the global role
				// settings" for category visibility; it has no meaning on a
				// topic, where the list is only a grant, so it is rejected
				// rather than stored as a role that can never match.
				if slices.Contains(*form.AllowedRoles, auth.CategoryInheritMarker) {
					return 0, nil, validationError("the inherit marker cannot be used as a topic role")
				}
				roles, err := validateAllowedRoles(txApp, *form.AllowedRoles)
				if err != nil {
					return 0, nil, err
				}
				topic.Set("allowed_roles", roles)
			}
			if form.ReplyMinChars.set || form.ReplyMaxChars.set {
				nextMin := topic.GetInt("reply_min_chars")
				nextMax := topic.GetInt("reply_max_chars")
				if form.ReplyMinChars.set {
					nextMin = form.ReplyMinChars.value
				}
				if form.ReplyMaxChars.set {
					nextMax = form.ReplyMaxChars.value
				}
				if nextMin < 0 || nextMax < 0 {
					return 0, nil, validationError("character limits cannot be negative")
				}
				if nextMin > forum.MaxPostContentLen || nextMax > forum.MaxPostContentLen {
					return 0, nil, validationError(fmt.Sprintf("character limits cannot exceed %d", forum.MaxPostContentLen))
				}
				if nextMax > 0 && nextMin > nextMax {
					return 0, nil, validationError("minimum characters cannot exceed maximum characters")
				}
				topic.Set("reply_min_chars", nextMin)
				topic.Set("reply_max_chars", nextMax)
			}
			if form.ForbidDeletePosts != nil {
				topic.Set("forbid_delete_posts", *form.ForbidDeletePosts)
			}
			if form.IsGameTopic != nil {
				if !loadForumSettings(txApp).EnableGameTopics {
					return 0, nil, forbiddenError("game topics feature is disabled")
				}
				prevGame := topic.GetBool("is_game_topic")
				nextGame := *form.IsGameTopic
				topic.Set("is_game_topic", nextGame)
				if prevGame != nextGame {
					authors, aErr := topicPublishedAuthorIDs(txApp, topic.Id)
					if aErr != nil {
						return 0, nil, internalError("failed to collect topic authors", aErr)
					}
					gameTopicAuthorsToRecompute = authors
				}
			}
		}

		if err := txApp.Save(topic); err != nil {
			return 0, nil, internalError("failed to update topic", err)
		}

		// SEARCH INDEX (same transaction): a title change rewrites the
		// denormalized title on every indexed post of the topic. A
		// description-only edit rewrites the same value — harmless, and
		// cheaper than branching on which fields changed.
		if err := ftsRetitleTopic(txApp, id, topic.GetString("title")); err != nil {
			return 0, nil, err
		}

		if len(gameTopicAuthorsToRecompute) > 0 {
			if err := recomputeGamePostCountsForUsers(txApp, gameTopicAuthorsToRecompute); err != nil {
				return 0, nil, err
			}
		}

		// PREMODERATION RECOUNT (§2): a topic edit that re-files nothing
		// still must not leave an unapproved post in posts_count/last_post.
		// The approved-only rebuild keeps the public projection exact.
		if err := rebuildApprovedLastPost(txApp, topic); err != nil {
			return 0, nil, internalError("failed to rebuild topic approval projection", err)
		}
		if err := txApp.Save(topic); err != nil {
			return 0, nil, internalError("failed to save rebuilt topic", err)
		}
		publishTopicSignal(txApp, topic)

		topicOut := topicPayload(topic)
		decorateTopicAuthors(txApp, []map[string]any{topicOut})
		decorateTopicViewerFields(txApp, acc, topicOut, topic, viewerIDFromEvent(e))

		return http.StatusOK, map[string]any{
			"topic":      topicOut,
			"request_id": requestIDFrom(e),
		}, nil
	})

	return writeCommandResult(e, outcome, err)
}

// moveTopicHandler moves a topic to a different category.
func moveTopicHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	id := e.Request.PathValue("id")
	raw, err := readBodyLimited(e, maxTopicBodyBytes)
	if err != nil {
		return err
	}

	var form moveTopicForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}

	form.CategoryID = strings.TrimSpace(form.CategoryID)
	if form.CategoryID == "" {
		return validationError("category_id is required")
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		topic, err := txApp.FindRecordById(topicsCollectionName, id)
		if err != nil || topic == nil {
			return 0, nil, notFoundError("topic not found")
		}

		category, err := txApp.FindRecordById(categoriesCollectionName, form.CategoryID)
		if err != nil || category == nil {
			return 0, nil, notFoundError("target category not found")
		}

		oldCategoryID := topic.GetString("category_id")
		if oldCategoryID != form.CategoryID {
			publishTopicChange(txApp, topic, topicChange{list: true})
		}
		topic.Set("category_id", form.CategoryID)
		if err := txApp.Save(topic); err != nil {
			return 0, nil, internalError("failed to move topic", err)
		}

		publishTopicSignal(txApp, topic)

		// SEARCH INDEX (same transaction): the topic's posts follow it
		// into the new category's filing — and out of the old one's scope.
		if err := ftsRecategorizeTopic(txApp, id, form.CategoryID); err != nil {
			return 0, nil, err
		}

		if err := recordAuditLog(txApp, "topic_move", e.Auth.Id, map[string]any{
			"topic_id":        id,
			"old_category_id": oldCategoryID,
			"new_category_id": form.CategoryID,
		}); err != nil {
			return 0, nil, err
		}

		return http.StatusOK, map[string]any{
			"topic":      topicPayload(topic),
			"request_id": requestIDFrom(e),
		}, nil
	})

	return writeCommandResult(e, outcome, err)
}

// deleteTopicHandler HARD-deletes a topic together with every post under it.
//
// This is the operation that destroyed the "Нортбейский мыслефлуд #2" thread on
// 2026-09-30, when deletion cascaded over 21 posts with no backup. That history
// is the reason the delete path is the most heavily guarded code on this branch:
// DELETE /posts/{id} refuses the first post with a 409 so no client path can
// reach this one by accident, and the client judges "first post" by the
// ABSOLUTE post number (isTopicFirstPost), not by index within a page.
//
// Deletion is irreversible here, exactly as it was in the Firestore era and as
// it is in the reference engine (MyBB). The owner's decision: a deleted topic
// is not listed, not counted and not recoverable — the audit log is the only
// surviving record. See 1767700000_drop_deleted_flag.go.
//
// Because the rows are GONE afterwards, the residue question changes shape. Under
// a soft delete the danger was "a counter still points at a row nobody can
// read"; under a hard delete the danger is an ORPHAN: a vote or subscription
// pointing at an id that will never resolve again, which nothing can ever
// reconcile. So every denormalized copy is settled here, inside this
// transaction, and the posts go with the topic.
func deleteTopicHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	id := e.Request.PathValue("id")
	acc := AccessFrom(e)
	if err := requireNotBanned(acc, "delete a topic"); err != nil {
		return err
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		topic, err := txApp.FindRecordById(topicsCollectionName, id)
		if err != nil || topic == nil {
			return 0, nil, notFoundError("topic not found")
		}

		isAuthor := e.Auth != nil && topic.GetString("author_id") == e.Auth.Id
		// `delete_others_topics` is the only way to remove a topic belonging to
		// another account. It is granted to admins and root, and deliberately
		// NOT to moderators.
		if !isAuthor && !auth.Has(acc.Permissions, auth.PermDeleteOthersTopics) {
			return 0, nil, forbiddenError("you cannot delete this topic")
		}

		// Deleting your OWN topic has two cases, and the difference is whether
		// anybody else's words are in it:
		//
		//  1. Nothing but your own opening post. Allowed with NO permission.
		//     There is no other member's content to destroy, so the delete costs
		//     nobody anything — and the author must always have a way to remove
		//     a thread that did not take off.
		//  2. Replies from other members present. Refused unless the account
		//     holds `delete_own_topic_with_replies`, the MyBB-shaped cascade
		//     right. It is granted to no built-in role on purpose, so this power
		//     is handed out per custom role instead of being inherited from
		//     "can create a topic".
		//
		// A player, moderator and root are all subject to case 2 equally. The
		// asymmetry that would otherwise exist (staff can, members cannot) is
		// deliberate and was checked: the staff escape hatch is
		// `delete_others_topics`, which admins and root hold.
		needsCascadeRight := false
		if isAuthor && !auth.Has(acc.Permissions, auth.PermDeleteOthersTopics) {
			others, err := countOtherAuthorsInTopic(txApp, topic.Id, e.Auth.Id)
			if err != nil {
				return 0, nil, internalError("failed to check topic participants", err)
			}
			needsCascadeRight = others > 0
		}
		if needsCascadeRight && !auth.Has(acc.Permissions, auth.PermDeleteOwnTopicWithReplies) {
			return 0, nil, conflictError(
				"this topic has replies from other members; removing it would delete their posts too",
			)
		}

		// Everything that must be READ is read here, before a single row is
		// removed. Rule 3 of the incident doc: aggregate before you mutate, and
		// never let a loop early-return out of a decrement because its parent has
		// already gone — that per-post loop is exactly how the original bug left
		// every author's counter untouched.
		if err := purgeTopicResidue(txApp, topic); err != nil {
			return 0, nil, err
		}

		// The topic leaves its author's topic count. Its POSTS go below, and each
		// author's post count moves with them.
		if err := adjustUserTopicCount(txApp, topic.GetString("author_id"), -1); err != nil {
			return 0, nil, err
		}

		// Every delete is logged, not only staff ones: an ordinary player
		// deleting their own topic used to leave no trace, which is precisely the
		// traffic worth being able to review afterwards.
		if err := recordAuditLog(txApp, "topic_delete", e.Auth.Id, map[string]any{
			"topic_id":    topic.Id,
			"topic_title": topic.GetString("title"),
			"category_id": topic.GetString("category_id"),
			"author_id":   topic.GetString("author_id"),
			"by_author":   isAuthor,
		}); err != nil {
			return 0, nil, err
		}

		var gameAuthors []string
		if topic.GetBool("is_game_topic") {
			gameAuthors, err = topicPublishedAuthorIDs(txApp, topic.Id)
			if err != nil {
				return 0, nil, internalError("failed to collect game topic authors", err)
			}
		}

		// SEARCH INDEX (same transaction): every indexed post of the doomed
		// topic leaves the index with it.
		if err := ftsRemoveTopic(txApp, topic.Id); err != nil {
			return 0, nil, err
		}

		if err := deleteTopicPosts(txApp, topic, e.Auth.Id); err != nil {
			return 0, nil, err
		}
		if err := txApp.Delete(topic); err != nil {
			return 0, nil, internalError("failed to delete topic", err)
		}
		if len(gameAuthors) > 0 {
			if err := recomputeGamePostCountsForUsers(txApp, gameAuthors); err != nil {
				return 0, nil, err
			}
		}

		return http.StatusOK, map[string]any{
			"deleted":    true,
			"topic_id":   topic.Id,
			"request_id": requestIDFrom(e),
		}, nil
	})

	return writeCommandResult(e, outcome, err)
}

// deleteTopicPosts removes every post under a topic being hard-deleted, and
// moves each author's post count by however many posts they lose there.
//
// The decrement is AGGREGATED PER AUTHOR first and applied once per author.
// A per-post loop that decremented and could bail out mid-way is the exact
// defect the 2026-09-30 incident turned into data loss, and it is also simply
// wrong here: one reply from an author must cost them one post, and a thread
// with twelve of their posts must cost twelve — computed before any row is
// touched, so nothing can read a half-deleted state.
//
// DRAFTS SURVIVE, and they were never counted anyway — an unsent draft moves no
// counter, so the per-author aggregation above (which counts only published
// posts) is unaffected by leaving them behind.
func deleteTopicPosts(txApp core.App, topic *core.Record, initiatorID string) error {
	// Resolve the original audience before the opener disappears.
	// Both the list rows and the reader messages depend on commit.
	waiting, countErr := txApp.CountRecords(postsCollectionName, dbx.HashExp{"topic_id": topic.Id, "moderation_state": moderationPending, "is_draft": false})
	if countErr != nil {
		txApp.Logger().Warn("failed to check deleted topic queue", "error", countErr)
	}
	publishTopicChange(txApp, topic, topicChange{content: realtimeSignalTopicPost, list: true, moderation: waiting > 0})

	type authorCount struct {
		AuthorID string `db:"author_id"`
		Cnt      int    `db:"cnt"`
	}
	var perAuthor []authorCount
	if err := txApp.DB().NewQuery(
		"SELECT author_id, COUNT(*) AS cnt FROM " + postsCollectionName +
			// Approved only: a pending/rejected post never incremented the
			// counter (approval owes it), so deleting the topic must not
			// decrement for a post that never counted (§2).
			" WHERE topic_id = {:topic} AND (is_draft = false OR is_draft IS NULL)" +
			" AND (moderation_state = 'approved' OR moderation_state IS NULL OR moderation_state = '')" +
			" GROUP BY author_id",
	).Bind(dbx.Params{"topic": topic.Id}).All(&perAuthor); err != nil {
		return internalError("failed to count a deleted topic's posts", err)
	}

	for _, row := range perAuthor {
		if row.AuthorID == "" {
			continue
		}
		if err := adjustUserPostCount(txApp, row.AuthorID, -row.Cnt); err != nil {
			return err
		}
	}

	// The votes on those posts go with them: purgeTopicResidue has already paid
	// their value back, and a vote whose post row no longer exists is an orphan
	// that sumVotes cannot see and nothing can clean up later.
	if _, err := txApp.DB().NewQuery(
		"DELETE FROM " + reputationVotesCollectionName + " WHERE topic_id = {:topic}",
	).Bind(dbx.Params{"topic": topic.Id}).Execute(); err != nil {
		return internalError("failed to delete votes for a deleted topic", err)
	}
	if err := cleanupReactionsForTopic(txApp, topic.Id); err != nil {
		return err
	}

	// Only PUBLISHED posts are removed. Drafts SURVIVE the deletion of their
	// topic, and that is the point of the `orphan` flag the drafts feed already
	// carries: an author must not lose unsent text because somebody removed the
	// thread. The previous code deleted every row in the topic, which made the
	// orphan branch of listMyDraftsHandler unreachable in practice — the state
	// it exists to present could only arise from a corrupted database.
	//
	// A surviving draft cannot be published: publishDraftHandler resolves the
	// topic first and answers 409 when it is gone, and the drafts feed shows it
	// under "orphans" with copy-forward and delete as the only actions.
	posts, err := txApp.FindAllRecords(
		postsCollectionName,
		dbx.NewExp("topic_id = {:topic}", dbx.Params{"topic": topic.Id}),
	)
	if err != nil {
		return internalError("failed to read the posts of a deleted topic", err)
	}
	for _, post := range posts {
		// A draft is the author's unsent work, not forum content. Deleting the
		// topic is not consent to delete it.
		if post.GetBool("is_draft") {
			continue
		}
		if err := clawbackPostGrants(txApp, post.Id, initiatorID); err != nil {
			return err
		}
		if err := txApp.Delete(post); err != nil {
			return internalError("failed to delete a post of a deleted topic", err)
		}
	}
	return nil
}

// purgeTopicResidue settles everything DENORMALIZED around a topic before the
// topic's own rows are removed: the subscriptions, the votes cast on its posts,
// and the reputation those votes paid out.
//
// Under a soft delete this existed to stop a counter from outliving the content
// it described. Under the hard delete it settles a different hazard, an ORPHAN:
// a subscription or vote pointing at an id that will never resolve again. Both
// are the same discipline — rule 1 of markdowns/POST_DELETE_WIPED_TOPIC_INCIDENT.md
// is "a delete is not done when the row is flagged, it is done when nothing
// denormalized still points at the row" — and both demand the same transaction.
//
// The three lessons from the 2026-09-30 incident (main: abed3e8 + be6ca82) are
// each enforced here:
//
//  1. Per-author aggregate, never a per-post loop with early returns. On
//     Firestore the cascade deleted the posts first, so the trigger that owned
//     the per-author decrement returned early ("the topic document is already
//     gone") and nobody decremented anything. Here every figure is summed from
//     the surviving rows before they are touched, so each decrement always has
//     an owner.
//
//  2. Reputation is reverted by removing the votes, not by re-deriving a number.
//     The votes ARE the authority for reputation (the rule RecomputeUserCounters
//     follows too), so removing them and paying back their summed value is the
//     only way the two can agree. Payment is aggregated per target and applied
//     once, which also makes it exactly-once by construction: the votes are gone
//     by the end of this function, so a second pass finds nothing to pay.
//     be6ca82 needed a separate reputation_reverts/{logId} claim on Firestore
//     because Cloud Functions are at-least-once; inside this transaction the
//     deletion itself is the claim.
//
//  3. Cleanup happens in the SAME transaction as the delete. The Firestore
//     version applied them as separate batches, so a failure between them is
//     exactly the half-deleted state be6ca82 had to repair by hand across 2081
//     documents.
func purgeTopicResidue(txApp core.App, topic *core.Record) error {
	// 1. Reputation: sum the topic's votes per target and pay each back.
	//    Summing means a target with many votes is written once instead of once
	//    per vote, and it is the same aggregate be6ca82 had to add on the
	//    Firestore branch after the cascade left every per-author decrement
	//    without an owner.
	//
	//    The vote ROWS are removed by deleteTopicPosts, immediately after this
	//    function returns. Under the old soft delete they were kept so an
	//    un-delete could restore the score; there is no un-delete any more, and a
	//    vote whose post row is gone is an orphan that sumVotes can no longer
	//    attribute to anybody.
	//
	//    The payout is what makes the CACHED column agree with the votes right
	//    now, without waiting for a recompute run. Because it is derived from the
	//    surviving rows and applied inside this transaction, and because the rows
	//    are deleted in the same transaction, a redelivery cannot apply it twice:
	//    there is no separate trigger to replay, and the delete itself is the
	//    claim.
	type voteTotal struct {
		TargetID string `db:"target_id"`
		Total    int    `db:"total"`
	}
	var totals []voteTotal
	if err := txApp.DB().NewQuery(
		"SELECT target_id, SUM(value) AS total FROM " + reputationVotesCollectionName +
			" WHERE topic_id = {:topic} GROUP BY target_id",
	).Bind(dbx.Params{"topic": topic.Id}).All(&totals); err != nil {
		return internalError("failed to sum reputation votes for topic cleanup", err)
	}
	for _, row := range totals {
		if row.TargetID == "" || row.Total == 0 {
			continue
		}
		if err := adjustUserReputation(txApp, row.TargetID, -row.Total); err != nil {
			return err
		}
	}

	// 2. Subscriptions. A subscription is not content and not recoverable state:
	//    it is a pointer that keeps a topic id alive in a member's list, and once
	//    the topic row is gone the member cannot unsubscribe from it. be6ca82
	//    leaked these on the Firestore branch for the same reason.
	subs, err := txApp.FindAllRecords(
		topicSubscriptionsCollectionName,
		dbx.NewExp("topic_id = {:topic}", dbx.Params{"topic": topic.Id}),
	)
	if err != nil {
		return internalError("failed to read subscriptions for topic cleanup", err)
	}
	for _, sub := range subs {
		if err := txApp.Delete(sub); err != nil {
			return internalError("failed to delete topic subscription", err)
		}
	}

	return nil
}

func parseIntParam(val string, defaultVal int) int {
	if val == "" {
		return defaultVal
	}
	n, err := strconv.Atoi(val)
	if err != nil {
		return defaultVal
	}
	return n
}
