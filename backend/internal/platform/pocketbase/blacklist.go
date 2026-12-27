package pocketbase

// Blacklist & content filters (CONCEPT_Blacklist.md, all four phases,
// plus the 2026-12-17 feature-toggle decision).
//
// One table, user_blocks, carries every personal filter: target_type
// "user" (blacklist), "topic" (hidden topic), "category" (hidden
// category). The master toggle forum_settings.enable_blacklist gates
// EVERYTHING here: while off, the endpoints refuse, DM/notification
// enforcement does not apply, and list filtering does not happen.
// Rows are never deleted by the toggle — re-enabling restores each
// member's lists exactly as they were.
//
// Staff immunity: administrators and moderators cannot be blacklisted
// (checked at add time against the target's current role), and a
// staff sender is never DM-blocked even by a row created before they
// joined staff. Blocking is by ACCOUNT: masks (characters) resolve to
// their owner everywhere, so changing mask cannot dodge a block.

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

const userBlocksCollectionName = "user_blocks"

const (
	blockTargetUser     = "user"
	blockTargetTopic    = "topic"
	blockTargetCategory = "category"
)

// blacklistEnabled is the one toggle read every surface shares.
func blacklistEnabled(app core.App) bool {
	return loadForumSettings(app).EnableBlacklist
}

// blacklistPrefs are the member's own switches from the management
// page Settings tab (users.settings.blacklist). Defaults are the
// concept §7 column: DM blocking and notification muting on, hidden
// topics collapse to a stub inside their category, the hidden-
// categories footer line shows on the index.
type blacklistPrefs struct {
	BlockDMs               bool   `json:"block_dms"`
	MuteNotifications      bool   `json:"mute_notifications"`
	HiddenTopicsInCategory string `json:"hidden_topics_in_category"` // "stub" | "exclude"
	HiddenCategoriesFooter bool   `json:"hidden_categories_footer"`
}

func defaultBlacklistPrefs() blacklistPrefs {
	return blacklistPrefs{
		BlockDMs:               true,
		MuteNotifications:      true,
		HiddenTopicsInCategory: "stub",
		HiddenCategoriesFooter: true,
	}
}

func blacklistPrefsOf(user *core.Record) blacklistPrefs {
	prefs := defaultBlacklistPrefs()
	if user == nil {
		return prefs
	}
	raw := user.Get("settings")
	if raw == nil {
		return prefs
	}
	var settings map[string]any
	switch v := raw.(type) {
	case string:
		_ = json.Unmarshal([]byte(v), &settings)
	case []byte:
		_ = json.Unmarshal(v, &settings)
	default:
		if b, err := json.Marshal(v); err == nil {
			_ = json.Unmarshal(b, &settings)
		}
	}
	group, _ := settings["blacklist"].(map[string]any)
	if group == nil {
		return prefs
	}
	if v, ok := group["block_dms"].(bool); ok {
		prefs.BlockDMs = v
	}
	if v, ok := group["mute_notifications"].(bool); ok {
		prefs.MuteNotifications = v
	}
	if v, ok := group["hidden_topics_in_category"].(string); ok && (v == "stub" || v == "exclude") {
		prefs.HiddenTopicsInCategory = v
	}
	if v, ok := group["hidden_categories_footer"].(bool); ok {
		prefs.HiddenCategoriesFooter = v
	}
	return prefs
}

// userFilterSets is one member's three filter sets, loaded once per
// request that needs them.
type userFilterSets struct {
	BlockedUsers     map[string]bool
	HiddenTopics     map[string]bool
	HiddenCategories map[string]bool
}

func loadUserFilters(app core.App, userID string) userFilterSets {
	sets := userFilterSets{
		BlockedUsers:     map[string]bool{},
		HiddenTopics:     map[string]bool{},
		HiddenCategories: map[string]bool{},
	}
	if userID == "" || !blacklistEnabled(app) {
		return sets
	}
	records, err := app.FindRecordsByFilter(
		userBlocksCollectionName,
		"user_id = {:user}",
		"",
		0, 0,
		dbx.Params{"user": userID},
	)
	if err != nil {
		return sets
	}
	for _, r := range records {
		switch r.GetString("target_type") {
		case blockTargetUser:
			sets.BlockedUsers[r.GetString("target_id")] = true
		case blockTargetTopic:
			sets.HiddenTopics[r.GetString("target_id")] = true
		case blockTargetCategory:
			sets.HiddenCategories[r.GetString("target_id")] = true
		}
	}
	return sets
}

// isUserBlockedBy reports whether ownerID blacklisted targetID.
// Toggle-aware: while the feature is off nothing is blocked.
func isUserBlockedBy(app core.App, ownerID, targetID string) bool {
	if ownerID == "" || targetID == "" || ownerID == targetID {
		return false
	}
	if !blacklistEnabled(app) {
		return false
	}
	rec, err := app.FindFirstRecordByFilter(
		userBlocksCollectionName,
		"user_id = {:owner} && target_type = {:type} && target_id = {:target}",
		dbx.Params{"owner": ownerID, "type": blockTargetUser, "target": targetID},
	)
	return err == nil && rec != nil
}

// dmBlockedByBlacklist decides one DM send: recipient blacklisted the
// sender, the feature is on, the recipient kept DM blocking on, and
// the sender is not staff (staff immunity, concept §7).
func dmBlockedByBlacklist(app core.App, recipient, sender *core.Record) bool {
	if recipient == nil || sender == nil {
		return false
	}
	if isStaff(accessForUser(app, sender)) {
		return false
	}
	if !blacklistPrefsOf(recipient).BlockDMs {
		return false
	}
	return isUserBlockedBy(app, recipient.Id, sender.Id)
}

// notificationMutedByBlacklist decides one post notification
// (reply/quote/mention): recipient blacklisted the actor and kept
// notification muting on. Staff actors are never muted.
func notificationMutedByBlacklist(app core.App, recipientID, actorID string) bool {
	if recipientID == "" || actorID == "" || recipientID == actorID {
		return false
	}
	if !isUserBlockedBy(app, recipientID, actorID) {
		return false
	}
	recipient, err := app.FindRecordById(usersCollectionName, recipientID)
	if err != nil || recipient == nil {
		return false
	}
	if actor, err := app.FindRecordById(usersCollectionName, actorID); err == nil && actor != nil {
		if isStaff(accessForUser(app, actor)) {
			return false
		}
	}
	return blacklistPrefsOf(recipient).MuteNotifications
}

func requireBlacklistAuth(e *core.RequestEvent) (*core.Record, error) {
	if e.Auth == nil || e.Auth.Collection().Name != usersCollectionName {
		return nil, forbiddenError("authentication required")
	}
	if !blacklistEnabled(e.App) {
		return nil, forbiddenError("blacklist and content filters are disabled on this forum")
	}
	return e.Auth, nil
}

// blockPayload is one filter row as the profile Display sections and
// the client state consume it. A category carries its label in
// name/name_i18n (there is no title column) — reading "title" here
// shipped empty labels and the UI fell back to raw record ids. For users it carries the nickname, avatar,
// role and every name the account posts under (nickname + mask names)
// so quote collapsing can match the author name baked into BBCode.
func blockPayload(app core.App, rec *core.Record) map[string]any {
	payload := map[string]any{
		"id":          rec.Id,
		"target_type": rec.GetString("target_type"),
		"target_id":   rec.GetString("target_id"),
		"reason":      rec.GetString("reason"),
		"created":     rec.GetDateTime("created").String(),
	}
	switch rec.GetString("target_type") {
	case blockTargetUser:
		if user, err := app.FindRecordById(usersCollectionName, rec.GetString("target_id")); err == nil && user != nil {
			payload["nickname"] = user.GetString("nickname")
			payload["avatar_url"] = user.GetString("avatar_url")
			payload["role"] = user.GetString("role")
			payload["deleted"] = isUserDeleted(user)
			names := []string{}
			if nick := strings.TrimSpace(user.GetString("nickname")); nick != "" {
				names = append(names, nick)
			}
			if chars, err := app.FindRecordsByFilter(
				charactersCollectionName, "owner_id = {:owner}", "", 0, 0,
				dbx.Params{"owner": user.Id},
			); err == nil {
				for _, c := range chars {
					if name := strings.TrimSpace(c.GetString("name")); name != "" {
						names = append(names, name)
					}
				}
			}
			payload["names"] = names
		}
	case blockTargetTopic:
		if topic, err := app.FindRecordById(topicsCollectionName, rec.GetString("target_id")); err == nil && topic != nil {
			payload["title"] = topic.GetString("title")
			payload["category_id"] = topic.GetString("category_id")
			if cat, err := app.FindRecordById(categoriesCollectionName, topic.GetString("category_id")); err == nil && cat != nil {
				payload["category_title"] = labelFromRecord(cat, "name_i18n", "name")
			}
			if author, err := app.FindRecordById(usersCollectionName, topic.GetString("author_id")); err == nil && author != nil {
				payload["author_nickname"] = author.GetString("nickname")
			}
		}
	case blockTargetCategory:
		if cat, err := app.FindRecordById(categoriesCollectionName, rec.GetString("target_id")); err == nil && cat != nil {
			payload["title"] = labelFromRecord(cat, "name_i18n", "name")
		}
	}
	return payload
}

func listMyBlacklistHandler(e *core.RequestEvent) error {
	user, err := requireBlacklistAuth(e)
	if err != nil {
		return err
	}
	records, err := e.App.FindRecordsByFilter(
		userBlocksCollectionName,
		"user_id = {:user}",
		"created,id",
		0, 0,
		dbx.Params{"user": user.Id},
	)
	if err != nil {
		return internalError("failed to query blacklist", err)
	}
	items := make([]map[string]any, 0, len(records))
	for _, rec := range records {
		items = append(items, blockPayload(e.App, rec))
	}
	return e.JSON(http.StatusOK, map[string]any{
		"items":      items,
		"prefs":      blacklistPrefsOf(user),
		"request_id": requestIDFrom(e),
	})
}

type addBlockForm struct {
	TargetType string `json:"target_type"`
	TargetID   string `json:"target_id"`
	Reason     string `json:"reason"`
}

func addToBlacklistHandler(e *core.RequestEvent) error {
	user, err := requireBlacklistAuth(e)
	if err != nil {
		return err
	}
	raw, err := readBodyLimited(e, 8192)
	if err != nil {
		return err
	}
	var form addBlockForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	form.TargetType = strings.TrimSpace(form.TargetType)
	form.TargetID = strings.TrimSpace(form.TargetID)
	form.Reason = strings.TrimSpace(form.Reason)
	if len([]rune(form.Reason)) > 255 {
		return validationError("reason is too long")
	}

	// Validate the target exists and the concept §7 rules hold.
	switch form.TargetType {
	case blockTargetUser:
		if form.TargetID == user.Id {
			return validationError("cannot blacklist yourself")
		}
		target, err := e.App.FindRecordById(usersCollectionName, form.TargetID)
		if err != nil || target == nil {
			return notFoundError("user not found")
		}
		if isStaff(accessForUser(e.App, target)) {
			return forbiddenError("administrators and moderators cannot be blacklisted")
		}
	case blockTargetTopic:
		topic, err := e.App.FindRecordById(topicsCollectionName, form.TargetID)
		if err != nil || topic == nil {
			return notFoundError("topic not found")
		}
		acc := AccessFrom(e)
		if allowed, err := canViewCategory(e.App, acc, topic.GetString("category_id")); err != nil || !allowed {
			return notFoundError("topic not found")
		}
	case blockTargetCategory:
		cat, err := e.App.FindRecordById(categoriesCollectionName, form.TargetID)
		if err != nil || cat == nil {
			return notFoundError("category not found")
		}
	default:
		return validationError("target_type must be user, topic or category")
	}

	// Idempotent add: an existing row is the answer, not an error.
	if existing, err := e.App.FindFirstRecordByFilter(
		userBlocksCollectionName,
		"user_id = {:user} && target_type = {:type} && target_id = {:target}",
		dbx.Params{"user": user.Id, "type": form.TargetType, "target": form.TargetID},
	); err == nil && existing != nil {
		return e.JSON(http.StatusOK, map[string]any{
			"item":       blockPayload(e.App, existing),
			"request_id": requestIDFrom(e),
		})
	}

	col, err := e.App.FindCollectionByNameOrId(userBlocksCollectionName)
	if err != nil {
		return internalError("user_blocks collection unavailable", err)
	}
	rec := core.NewRecord(col)
	rec.Set("user_id", user.Id)
	rec.Set("target_type", form.TargetType)
	rec.Set("target_id", form.TargetID)
	rec.Set("reason", form.Reason)
	if err := e.App.Save(rec); err != nil {
		return internalError("failed to save blacklist entry", err)
	}
	return e.JSON(http.StatusCreated, map[string]any{
		"item":       blockPayload(e.App, rec),
		"request_id": requestIDFrom(e),
	})
}

func removeFromBlacklistHandler(e *core.RequestEvent) error {
	user, err := requireBlacklistAuth(e)
	if err != nil {
		return err
	}
	rec, err := e.App.FindRecordById(userBlocksCollectionName, e.Request.PathValue("id"))
	if err != nil || rec == nil || rec.GetString("user_id") != user.Id {
		return notFoundError("blacklist entry not found")
	}
	if err := e.App.Delete(rec); err != nil {
		return internalError("failed to remove blacklist entry", err)
	}
	return e.JSON(http.StatusOK, map[string]any{
		"removed":    true,
		"request_id": requestIDFrom(e),
	})
}

func removeTargetFromBlacklistHandler(e *core.RequestEvent) error {
	user, err := requireBlacklistAuth(e)
	if err != nil {
		return err
	}
	rec, err := e.App.FindFirstRecordByFilter(
		userBlocksCollectionName,
		"user_id = {:user} && target_type = {:type} && target_id = {:target}",
		dbx.Params{
			"user":   user.Id,
			"type":   e.Request.PathValue("target_type"),
			"target": e.Request.PathValue("target_id"),
		},
	)
	if err != nil || rec == nil {
		return notFoundError("blacklist entry not found")
	}
	if err := e.App.Delete(rec); err != nil {
		return internalError("failed to remove blacklist entry", err)
	}
	return e.JSON(http.StatusOK, map[string]any{
		"removed":    true,
		"request_id": requestIDFrom(e),
	})
}

// updateBlacklistPrefsHandler writes users.settings.blacklist, merging
// over the stored settings object so no other preference is touched.
func updateBlacklistPrefsHandler(e *core.RequestEvent) error {
	user, err := requireBlacklistAuth(e)
	if err != nil {
		return err
	}
	raw, err := readBodyLimited(e, 8192)
	if err != nil {
		return err
	}
	var form blacklistPrefs
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	if form.HiddenTopicsInCategory != "stub" && form.HiddenTopicsInCategory != "exclude" {
		return validationError("hidden_topics_in_category must be stub or exclude")
	}

	settings := map[string]any{}
	if rawSettings := user.Get("settings"); rawSettings != nil {
		switch v := rawSettings.(type) {
		case string:
			_ = json.Unmarshal([]byte(v), &settings)
		case []byte:
			_ = json.Unmarshal(v, &settings)
		default:
			if b, err := json.Marshal(v); err == nil {
				_ = json.Unmarshal(b, &settings)
			}
		}
	}
	settings["blacklist"] = map[string]any{
		"block_dms":                 form.BlockDMs,
		"mute_notifications":        form.MuteNotifications,
		"hidden_topics_in_category": form.HiddenTopicsInCategory,
		"hidden_categories_footer":  form.HiddenCategoriesFooter,
	}
	serialized, err := json.Marshal(settings)
	if err != nil {
		return internalError("failed to serialize settings", err)
	}
	user.Set("settings", types.JSONRaw(serialized))
	if err := e.App.Save(user); err != nil {
		return internalError("failed to save blacklist settings", err)
	}
	return e.JSON(http.StatusOK, map[string]any{
		"prefs":      blacklistPrefsOf(user),
		"request_id": requestIDFrom(e),
	})
}

// staffRoleOf is the role half of staff immunity for payloads that
// only carry a role id (profile header menu state on the client uses
// the same three ids).
func isStaffRoleID(role string) bool {
	return role == string(auth.RoleRoot) || role == string(auth.RoleAdmin) || role == string(auth.RoleModerator)
}
