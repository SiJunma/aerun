package pocketbase

// Awards (CONCEPT_ECONOMY.md §9, phase 6; REWARDS system since the
// gamification split): definitions with
// categories, exclusive award modes (one-time / repeatable counter /
// leveled rungs), secret awards visible only to admins and the member
// who received them, manual grant/revoke (profile + post menu),
// automatic grants through the phase-5 rule engine and shop goods
// (both already call grantAwardToUser). Levels/progress/pinned are
// future (§13 п.8) — the metrics model lays the groundwork.

import (
	"encoding/json"
	"net/http"
	"sort"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/SiJunma/aerun/backend/internal/economy"
)

const (
	economyAwardCategoriesCollection = "economy_award_categories"
	economyAwardDefsCollection       = "economy_award_defs"
	economyAwardsCollection          = "economy_awards"

	economyAwardSourceManual = "manual"
	economyAwardSourceRule   = "rule"
	economyAwardSourceShop   = "shop"
	economyAwardSourceAdmin  = "admin"
)

// awardLevel is one presentation rung of a leveled award: its own
// title, description, emoji icon and image. Awards have no thresholds
// or payloads — the level counter on the grant row IS the progress, and
// a level entry only says how that rung looks. Empty fields fall back
// to the definition's own at render time.
type awardLevel struct {
	Level       int               `json:"level"`
	Title       map[string]string `json:"title,omitempty"`
	Description map[string]string `json:"description,omitempty"`
	ShortText   map[string]string `json:"short_text,omitempty"`
	Icon        string            `json:"icon,omitempty"`
	ImageURL    string            `json:"image_url,omitempty"`
}

// decodeAwardLevels reads the levels JSON column defensively, mirroring
// decodeAchievementLevels: a malformed stored value reads as no levels.
func decodeAwardLevels(raw any) []awardLevel {
	var data []byte
	switch v := raw.(type) {
	case types.JSONRaw:
		data = []byte(v)
	case []byte:
		data = v
	case string:
		data = []byte(v)
	default:
		b, err := json.Marshal(raw)
		if err != nil {
			return nil
		}
		data = b
	}
	if len(data) == 0 {
		return nil
	}
	var levels []awardLevel
	if err := json.Unmarshal(data, &levels); err != nil {
		return nil
	}
	sort.Slice(levels, func(i, j int) bool { return levels[i].Level < levels[j].Level })
	return levels
}

func awardLevelsPayload(row *core.Record) []map[string]any {
	levels := decodeAwardLevels(row.Get("levels"))
	out := make([]map[string]any, 0, len(levels))
	for _, lv := range levels {
		out = append(out, map[string]any{
			"level":       lv.Level,
			"title":       map[string]string{"ru": lv.Title["ru"], "en": lv.Title["en"]},
			"description": map[string]string{"ru": lv.Description["ru"], "en": lv.Description["en"]},
			"short_text":  map[string]string{"ru": lv.ShortText["ru"], "en": lv.ShortText["en"]},
			"icon":        lv.Icon,
			"image_url":   lv.ImageURL,
		})
	}
	return out
}

// awardLookForLevel resolves the image and emoji icon an award shows at
// one level, mirroring the client's resolveAwardPresentation: the
// highest defined rung at or below the level overrides per field, and
// anything it leaves empty falls back to the definition's own.
func awardLookForLevel(def *core.Record, level int) (imageURL, icon string) {
	imageURL = def.GetString("image_url")
	icon = def.GetString("icon")
	if !def.GetBool("leveled") {
		return imageURL, icon
	}
	var rung *awardLevel
	for _, candidate := range decodeAwardLevels(def.Get("levels")) {
		if candidate.Level <= level {
			found := candidate
			rung = &found
		}
	}
	if rung == nil {
		return imageURL, icon
	}
	if rung.ImageURL != "" {
		imageURL = rung.ImageURL
	}
	if rung.Icon != "" {
		icon = rung.Icon
	}
	return imageURL, icon
}

func awardDefPayload(row *core.Record) map[string]any {
	return map[string]any{
		"id":          row.Id,
		"title":       decodeBilingual(row.Get("title")),
		"description": decodeBilingual(row.Get("description")),
		"short_text":  decodeBilingual(row.Get("short_text")),
		"icon":        row.GetString("icon"),
		"image_url":   row.GetString("image_url"),
		"color":       row.GetString("color"),
		"rarity_tier": row.GetString("rarity_tier"),
		"category_id": row.GetString("category_id"),
		// Mode is exclusive (owner, 2026-12-29): a legacy row with both
		// flags reads as leveled, repeatable only when not leveled.
		"repeatable": row.GetBool("repeatable") && !row.GetBool("leveled"),
		"secret":     row.GetBool("secret"),
		"leveled":    row.GetBool("leveled"),
		"levels":     awardLevelsPayload(row),
		"grant_mode": row.GetString("grant_mode"),
		"enabled":    row.GetBool("enabled"),
		"sort_order": row.GetInt("sort_order"),
		"created":    row.GetDateTime("created").String(),
	}
}

func awardCategoryPayload(row *core.Record) map[string]any {
	return map[string]any{
		"id":         row.Id,
		"slug":       row.GetString("slug"),
		"title":      decodeBilingual(row.Get("title")),
		"sort_order": row.GetInt("sort_order"),
		"enabled":    row.GetBool("enabled"),
	}
}

func awardPayload(row *core.Record, def *core.Record) map[string]any {
	payload := map[string]any{
		"id":           row.Id,
		"award_def_id": row.GetString("award_def_id"),
		"source":       row.GetString("source"),
		"source_id":    row.GetString("source_id"),
		"reason":       row.GetString("reason"),
		"level":        row.GetInt("level"),
		"created":      row.GetDateTime("created").String(),
	}
	if def != nil {
		payload["def"] = awardDefPayload(def)
	}
	return payload
}

// postNumberInTopic is the post's "#N" position in its topic: the
// count of countable posts sorting at or before it (created ASC,
// id ASC) — exactly how the topic feed numbers its posts, same
// recomputation as the reputation list. 0 when unresolvable.
func postNumberInTopic(app core.App, post *core.Record) int {
	n, err := app.CountRecords(postsCollectionName,
		dbx.HashExp{"topic_id": post.GetString("topic_id")},
		countablePostsExpr(),
		dbx.NewExp("(created < {:created}) OR (created = {:created} AND id <= {:id})",
			dbx.Params{
				"created": post.GetDateTime("created").String(),
				"id":      post.Id,
			},
		),
	)
	if err != nil {
		return 0
	}
	return int(n)
}

// awardSourcePostPayload resolves a post-granted award's source post
// for the profile (owner, 2026-12-30): the post is the «за что» of
// the grant, so the card/modal name it and link to it. Only the
// manual source carries a post id (admin/rule/shop source_ids are
// other entities). A deleted post or one the viewer may not see
// resolves to nil — the client then shows a plain «за пост» without
// a title, never leaking a restricted topic's name.
func awardSourcePostPayload(app core.App, acc AccessContext, viewerID string, row *core.Record) map[string]any {
	if row.GetString("source") != economyAwardSourceManual || row.GetString("source_id") == "" {
		return nil
	}
	post, topic := visiblePostSource(app, acc, viewerID, row.GetString("source_id"), "")
	if post == nil || topic == nil {
		return nil
	}
	return map[string]any{
		"post_id":     post.Id,
		"topic_id":    topic.Id,
		"topic_title": topic.GetString("title"),
		"post_number": postNumberInTopic(app, post),
	}
}

// ---- Grant / revoke (the phase-3/5 seam) -------------------------------------

// grantAward mints one award instance. One-time definitions refuse a
// second active grant: a manual door (post menu, admin/profile grant)
// gets a conflict, so staff see the refusal instead of a silent
// success with a repeat notification; automatic sources (rules, shop,
// raffle, achievement payloads) stay an idempotent no-op, because a
// re-fired rule must not fail its transaction over an award the
// member already holds. Repeatables bump the level counter on the
// newest active row instead of piling rows (the counter IS the
// repeatable model, §9).
func grantAward(txApp core.App, userID, awardDefID, source, sourceID, reason string) error {
	_, err := grantAwardToUser(txApp, userID, awardDefID, source, sourceID, reason)
	return err
}

func grantAwardToUser(txApp core.App, userID, awardDefID, source, sourceID, reason string) (string, error) {
	return grantAwardToUserAtLevel(txApp, userID, awardDefID, source, sourceID, reason, 0)
}

// grantAwardToUserAtLevel is grantAwardToUser with an explicit target
// level for the manual admin grant (owner, 2026-12-29): level 0 keeps
// the automatic behaviour (+1 on repeat, 1 on first grant); a chosen
// level means the member ENDS at exactly that level — set, not bumped,
// so staff can also correct an over-grant. When the definition carries
// presentation rungs, the chosen level must be one of them.
func grantAwardToUserAtLevel(txApp core.App, userID, awardDefID, source, sourceID, reason string, level int) (string, error) {
	def, err := txApp.FindRecordById(economyAwardDefsCollection, awardDefID)
	if err != nil || def == nil {
		return "", validationError("unknown award definition")
	}
	if !def.GetBool("enabled") {
		return "", validationError("award definition is disabled")
	}
	if level < 0 {
		return "", validationError("level must be at least 1")
	}
	if level > 1 {
		// Level 1 is the award root itself, always grantable; higher
		// levels must be defined rungs when rungs exist.
		if rungs := decodeAwardLevels(def.Get("levels")); len(rungs) > 0 {
			found := false
			for _, rung := range rungs {
				if rung.Level == level {
					found = true
					break
				}
			}
			if !found {
				return "", validationError("level is not defined for this award")
			}
		}
	}
	var existing []*core.Record
	if err := txApp.RecordQuery(economyAwardsCollection).
		AndWhere(dbx.HashExp{"user_id": userID, "award_def_id": awardDefID, "revoked": false}).
		OrderBy("created ASC", "id ASC").All(&existing); err != nil {
		return "", err
	}
	if len(existing) > 0 {
		latest := existing[len(existing)-1]
		// A one-time award the member already holds cannot be
		// presented again by hand (owner, 2026-12-31): the grant
		// modal disables it, and this is the server half of the same
		// check — refusing here also stops the repeat notification
		// and journal entry the handlers would otherwise write for
		// a grant that never happened.
		if !def.GetBool("repeatable") && !def.GetBool("leveled") &&
			(source == economyAwardSourceManual || source == economyAwardSourceAdmin) {
			return "", conflictError("award already granted")
		}
		// The newest post grant is the award's current «за что»
		// (owner, 2026-12-30): a leveled/repeatable bump from a post
		// moves the source pointer to that post instead of leaving
		// the first grant's context (or an admin grant's) on the row
		// forever.
		if source == economyAwardSourceManual && sourceID != "" {
			latest.Set("source", source)
			latest.Set("source_id", sourceID)
			if strings.TrimSpace(reason) != "" {
				latest.Set("reason", strings.TrimSpace(reason))
			}
		}
		if !def.GetBool("repeatable") && !def.GetBool("leveled") && level == 0 {
			if latest.GetString("source") == economyAwardSourceManual && sourceID != "" {
				if err := txApp.Save(latest); err != nil {
					return "", err
				}
			}
			return "", nil
		}
		if level > 0 {
			latest.Set("level", level)
		} else {
			latest.Set("level", latest.GetInt("level")+1)
		}
		return latest.Id, txApp.Save(latest)
	}
	col, err := txApp.FindCollectionByNameOrId(economyAwardsCollection)
	if err != nil {
		return "", internalError("awards collection unavailable", err)
	}
	row := core.NewRecord(col)
	row.Set("user_id", userID)
	row.Set("award_def_id", awardDefID)
	row.Set("source", source)
	row.Set("source_id", sourceID)
	row.Set("reason", strings.TrimSpace(reason))
	if level > 0 {
		row.Set("level", level)
	} else {
		row.Set("level", 1)
	}
	if err := txApp.Save(row); err != nil {
		return "", internalError("failed to grant award", err)
	}
	return row.Id, nil
}

// Repeatable awards share an instance. A receipt owns one level only.
func revokeAwardFromUser(tx core.App, userID, awardID string) error {
	row, err := tx.FindRecordById(economyAwardsCollection, awardID)
	if err != nil || row.GetString("user_id") != userID || row.GetBool("revoked") {
		return conflictError("delivered award is no longer active")
	}
	if level := row.GetInt("level"); level > 1 {
		row.Set("level", level-1)
	} else {
		row.Set("revoked", true)
	}
	return tx.Save(row)
}

// Staff revoke the active award by definition. Order and rule receipts
// instead identify a specific instance and one level.
func revokeAward(txApp core.App, userID, awardDefID, source, sourceID string) error {
	var rows []*core.Record
	if err := txApp.RecordQuery(economyAwardsCollection).
		AndWhere(dbx.HashExp{"user_id": userID, "award_def_id": awardDefID, "revoked": false}).
		OrderBy("created DESC", "id DESC").Limit(1).All(&rows); err != nil {
		return err
	}
	if len(rows) == 0 {
		return conflictError("no active award")
	}
	rows[0].Set("revoked", true)
	return txApp.Save(rows[0])
}

// ---- Reads ---------------------------------------------------------------------

// awardDefsByIDs resolves definitions in one batched query.
func awardDefsByIDs(app core.App, ids []string) map[string]*core.Record {
	out := map[string]*core.Record{}
	seen := map[string]bool{}
	inArgs := make([]any, 0, len(ids))
	for _, id := range ids {
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		inArgs = append(inArgs, id)
	}
	if len(inArgs) == 0 {
		return out
	}
	var rows []*core.Record
	if err := app.RecordQuery(economyAwardDefsCollection).
		AndWhere(dbx.In("id", inArgs...)).All(&rows); err != nil {
		return out
	}
	for _, row := range rows {
		out[row.Id] = row
	}
	return out
}

// userAwardsHandler serves GET /api/aerun/users/{id}/economy/awards: the
// public badge grid source. A secret award is visible only to admins
// and the member who received it — other profile visitors never see
// it (owner, 2026-12-29; there is no awards catalog). Revoked rows
// never render.
func userAwardsHandler(e *core.RequestEvent) error {
	userID := strings.TrimSpace(e.Request.PathValue("id"))
	if userID == "" {
		return validationError("user identifier is required")
	}
	settings := loadEconomySettings(e.App)
	if !settings.RewardsEnabled {
		return e.JSON(http.StatusOK, map[string]any{"items": []any{}, "enabled": false, "request_id": requestIDFrom(e)})
	}
	owner, err := e.App.FindRecordById(usersCollectionName, userID)
	if err != nil || owner == nil || isUserDeleted(owner) {
		return notFoundError("user not found")
	}
	isOwner := e.Auth != nil && e.Auth.Id == userID
	isStaff := isEconomyAdmin(AccessFrom(e))
	var rows []*core.Record
	if err := e.App.RecordQuery(economyAwardsCollection).
		AndWhere(dbx.HashExp{"user_id": userID, "revoked": false}).
		OrderBy("created ASC", "id ASC").All(&rows); err != nil {
		return internalError("failed to list awards", err)
	}
	// Same award stays together (owner, 2026-12-30): groups keep the
	// position of their earliest grant, rows inside a group order by
	// level — a plain date sort interleaves one award's rows with
	// others granted in between.
	groupRank := make(map[string]int, len(rows))
	for i, row := range rows {
		if _, seen := groupRank[row.GetString("award_def_id")]; !seen {
			groupRank[row.GetString("award_def_id")] = i
		}
	}
	sort.SliceStable(rows, func(i, j int) bool {
		ri, rj := groupRank[rows[i].GetString("award_def_id")], groupRank[rows[j].GetString("award_def_id")]
		if ri != rj {
			return ri < rj
		}
		return rows[i].GetInt("level") < rows[j].GetInt("level")
	})
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.GetString("award_def_id"))
	}
	defs := awardDefsByIDs(e.App, ids)
	items := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		def := defs[row.GetString("award_def_id")]
		if def != nil && def.GetBool("secret") && !isOwner && !isStaff {
			continue
		}
		item := awardPayload(row, def)
		if row.GetString("source") == economyAwardSourceManual {
			// Absent when the post is deleted or not visible to this
			// viewer: the client still says «за пост», just unlinked.
			if sp := awardSourcePostPayload(e.App, AccessFrom(e), viewerIDFromEvent(e), row); sp != nil {
				item["source_post"] = sp
			}
		}
		items = append(items, item)
	}
	return e.JSON(http.StatusOK, map[string]any{
		"items": items, "enabled": true, "request_id": requestIDFrom(e),
	})
}

// listAwardDefsPublicHandler serves GET /api/aerun/economy/awards: enabled
// definitions minus secrets (the shop/profile catalog).
func listAwardDefsPublicHandler(e *core.RequestEvent) error {
	settings := loadEconomySettings(e.App)
	if !settings.RewardsEnabled {
		return e.JSON(http.StatusOK, map[string]any{"items": []any{}, "enabled": false, "request_id": requestIDFrom(e)})
	}
	var rows []*core.Record
	if err := e.App.RecordQuery(economyAwardDefsCollection).
		AndWhere(dbx.HashExp{"enabled": true}).
		OrderBy("sort_order ASC", "created ASC").All(&rows); err != nil {
		return internalError("failed to list award definitions", err)
	}
	isStaff := isEconomyAdmin(AccessFrom(e))
	items := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		if row.GetBool("secret") && !isStaff {
			continue
		}
		items = append(items, awardDefPayload(row))
	}
	return e.JSON(http.StatusOK, map[string]any{
		"items": items, "enabled": true, "request_id": requestIDFrom(e),
	})
}

// notifyAwardGranted posts the award notification with the resolved
// (level) title in the payload, so the client renders a readable
// localized sentence instead of the raw type (owner, 2026-12-29).
func notifyAwardGranted(txApp core.App, recipientID, senderID, awardDefID, awardRowID, reason string, extra map[string]any) {
	payload := map[string]any{"award_def_id": awardDefID, "reason": reason}
	for k, v := range extra {
		payload[k] = v
	}
	level := 1
	if awardRowID != "" {
		if row, err := txApp.FindRecordById(economyAwardsCollection, awardRowID); err == nil && row != nil {
			if row.GetInt("level") > 0 {
				level = row.GetInt("level")
			}
		}
	}
	payload["level"] = level
	if def, err := txApp.FindRecordById(economyAwardDefsCollection, awardDefID); err == nil && def != nil {
		title := bilingualPayload(def.Get("title"))
		for _, rung := range decodeAwardLevels(def.Get("levels")) {
			if rung.Level == level && (rung.Title["ru"] != "" || rung.Title["en"] != "") {
				title = map[string]string{"ru": rung.Title["ru"], "en": rung.Title["en"]}
			}
		}
		payload["award_title"] = title
	}
	_, _ = createNotification(txApp, recipientID, senderID, "economy_award", "Economy: you received an award", payload)
}

// ---- Manual grant / revoke -----------------------------------------------------

// awardGrantForm is the body of the manual-grant endpoints.
type awardGrantForm struct {
	UserID     string `json:"user_id"`
	AwardDefID string `json:"award_def_id"`
	Reason     string `json:"reason"`
	// Level is the manual-grant target rung (0 = automatic +1/1).
	Level int `json:"level"`
}

// awardGrantAuditDetails builds the journal details for a manual
// award grant (owner, 2026-12-30): names snapshot at write time —
// award title, recipient nickname, resulting level — next to the
// ids, so the entry reads as a fact instead of bare identifiers.
// The full journal refactor is a separate brief; this only stops
// award grants from being the emptiest rows in it.
func awardGrantAuditDetails(txApp core.App, recipientID, awardDefID, awardRowID, reason string, extra map[string]any) map[string]any {
	details := map[string]any{
		"user_id":      recipientID,
		"award_def_id": awardDefID,
		"reason":       reason,
	}
	if user, err := txApp.FindRecordById(usersCollectionName, recipientID); err == nil && user != nil {
		details["nickname"] = user.GetString("nickname")
	}
	if def, err := txApp.FindRecordById(economyAwardDefsCollection, awardDefID); err == nil && def != nil {
		title := bilingualPayload(def.Get("title"))
		if title["ru"] != "" {
			details["award_title"] = title["ru"]
		} else {
			details["award_title"] = title["en"]
		}
	}
	if awardRowID != "" {
		if row, err := txApp.FindRecordById(economyAwardsCollection, awardRowID); err == nil && row != nil {
			details["level"] = row.GetInt("level")
		}
	}
	for k, v := range extra {
		details[k] = v
	}
	return details
}

// postAwardGrantHandler serves POST /api/aerun/posts/{id}/economy/grant-award
// (§15.8 п.5): award from the post menu to the post AUTHOR.
func postAwardGrantHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return err
	}
	var form struct {
		AwardDefID string `json:"award_def_id"`
		Reason     string `json:"reason"`
		// Level picks the rung for a leveled award (owner, 2026-12-30),
		// same as the admin grant: 0 keeps the automatic behaviour.
		Level int `json:"level"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	if strings.TrimSpace(form.AwardDefID) == "" {
		return validationError("award_def_id is required")
	}
	reason, err := economy.ValidateOptionalHTMLText(form.Reason, 4096)
	if err != nil {
		return validationError(err.Error())
	}
	postID := e.Request.PathValue("id")
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if _, err := requireRewardsEnabled(txApp); err != nil {
			return 0, nil, err
		}
		post := economyPost(txApp, e, postID)
		if post == nil {
			return 0, nil, notFoundError("post not found")
		}
		recipientID := post.GetString("author_id")
		if recipientID == "" {
			return 0, nil, validationError("a guest post has no account to award")
		}
		awardRowID, err := grantAwardToUserAtLevel(txApp, recipientID, strings.TrimSpace(form.AwardDefID), economyAwardSourceManual, postID, reason, form.Level)
		if err != nil {
			return 0, nil, err
		}
		// The post is part of the grant's identity (owner,
		// 2026-12-30): the notification names the topic and links
		// the post, and the journal entry — previously missing for
		// this door entirely — records award + recipient + post.
		topicID := post.GetString("topic_id")
		topicTitle := ""
		if topic, err := txApp.FindRecordById(topicsCollectionName, topicID); err == nil && topic != nil {
			topicTitle = topic.GetString("title")
		}
		postNumber := postNumberInTopic(txApp, post)
		_ = recordAuditLog(txApp, "economy_award_granted", e.Auth.Id,
			awardGrantAuditDetails(txApp, recipientID, strings.TrimSpace(form.AwardDefID), awardRowID, reason,
				map[string]any{
					"post_id": postID, "topic_id": topicID,
					"topic_title": topicTitle, "post_number": postNumber,
				}))
		notifyAwardGranted(txApp, recipientID, e.Auth.Id, strings.TrimSpace(form.AwardDefID), awardRowID, reason,
			map[string]any{
				"post_id": postID, "topic_id": topicID,
				"topic_title": topicTitle, "post_number": postNumber,
			})
		return http.StatusOK, map[string]any{"request_id": requestIDFrom(e)}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// awardLevelStatsPayload splits current holders by the level they
// hold (owner, 2026-12-30). Counts are distinct members at their
// current (highest) level, so the rows sum to holders_count. Level 1
// is the award root and always present for a leveled award; defined
// rungs appear even at zero, and a holder past the last defined rung
// still gets their own row. Non-leveled awards return an empty list.
func awardLevelStatsPayload(def *core.Record, counts map[int]int, membersTotal int64) []map[string]any {
	out := []map[string]any{}
	if def == nil || !def.GetBool("leveled") {
		return out
	}
	seen := map[int]bool{1: true}
	for _, rung := range decodeAwardLevels(def.Get("levels")) {
		if rung.Level >= 1 {
			seen[rung.Level] = true
		}
	}
	for level := range counts {
		if level < 1 {
			level = 1
		}
		seen[level] = true
	}
	levels := make([]int, 0, len(seen))
	for level := range seen {
		levels = append(levels, level)
	}
	sort.Ints(levels)
	for _, level := range levels {
		count := counts[level]
		if level == 1 {
			for held, n := range counts {
				if held < 1 {
					count += n
				}
			}
		}
		percent := 0.0
		if membersTotal > 0 {
			percent = float64(count) * 100 / float64(membersTotal)
		}
		out = append(out, map[string]any{
			"level": level, "count": count, "percent": percent,
		})
	}
	return out
}

// listAwardHoldersPublicHandler serves
// GET /api/aerun/economy/awards/{id}/holders: the profile award
// modal's holders list + stats (owner, 2026-12-29). A secret award
// reveals no holders, count or percent to anyone except staff — the
// recipient sees only their own award info in the modal. Holders are
// distinct members (repeatable receipts may pile rows per member),
// revoked rows and soft-deleted accounts excluded. Percent is
// holders over all registered (not soft-deleted) members. Leveled
// awards also carry level_stats: the same holders split by their
// current level (secret awards omit it with the rest of the stats).
func listAwardHoldersPublicHandler(e *core.RequestEvent) error {
	settings := loadEconomySettings(e.App)
	if !settings.RewardsEnabled {
		return e.JSON(http.StatusOK, map[string]any{
			"items": []any{}, "enabled": false, "secret": false,
			"holders_count": 0, "members_total": 0, "percent": 0,
			"level_stats": []map[string]any{},
			"request_id":  requestIDFrom(e),
		})
	}
	defID := strings.TrimSpace(e.Request.PathValue("id"))
	def, err := e.App.FindRecordById(economyAwardDefsCollection, defID)
	if err != nil || def == nil {
		return notFoundError("award definition not found")
	}
	if def.GetBool("secret") && !isEconomyAdmin(AccessFrom(e)) {
		return e.JSON(http.StatusOK, map[string]any{
			"items": []any{}, "enabled": true, "secret": true,
			"request_id": requestIDFrom(e),
		})
	}
	var rows []*core.Record
	if err := e.App.RecordQuery(economyAwardsCollection).
		AndWhere(dbx.HashExp{"award_def_id": defID, "revoked": false}).
		OrderBy("created DESC", "id DESC").All(&rows); err != nil {
		return internalError("failed to list award holders", err)
	}
	// One entry per member: newest grant date, highest level seen.
	byUser := map[string]map[string]any{}
	order := []string{}
	for _, row := range rows {
		userID := row.GetString("user_id")
		if userID == "" {
			continue
		}
		if item, ok := byUser[userID]; ok {
			if item != nil && row.GetInt("level") > item["level"].(int) {
				item["level"] = row.GetInt("level")
			}
			continue
		}
		user, err := e.App.FindRecordById(usersCollectionName, userID)
		if err != nil || user == nil || isUserDeleted(user) {
			byUser[userID] = nil
			continue
		}
		byUser[userID] = map[string]any{
			"user_id":    userID,
			"nickname":   user.GetString("nickname"),
			"avatar_url": user.GetString("avatar_url"),
			"level":      row.GetInt("level"),
			"created":    row.GetDateTime("created").String(),
		}
		order = append(order, userID)
	}
	items := make([]map[string]any, 0, len(order))
	for _, userID := range order {
		items = append(items, byUser[userID])
	}
	membersTotal, err := e.App.CountRecords(usersCollectionName, notDeletedUsersExpr())
	if err != nil {
		return internalError("failed to count members", err)
	}
	percent := 0.0
	if membersTotal > 0 {
		percent = float64(len(items)) * 100 / float64(membersTotal)
	}
	levelCounts := map[int]int{}
	for _, item := range items {
		levelCounts[item["level"].(int)]++
	}
	return e.JSON(http.StatusOK, map[string]any{
		"items": items, "enabled": true, "secret": def.GetBool("secret"),
		"holders_count": len(items), "members_total": membersTotal,
		"percent":     percent,
		"level_stats": awardLevelStatsPayload(def, levelCounts, membersTotal),
		"request_id":  requestIDFrom(e),
	})
}

// listAwardHoldersAdminHandler serves GET /api/aerun/admin/economy/awards/{id}/holders:
// members currently holding this award (revoked rows excluded), newest
// first — the revoke surface lives here, not in the grant form
// (owner, 2026-12-29).
func listAwardHoldersAdminHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	defID := strings.TrimSpace(e.Request.PathValue("id"))
	def, err := e.App.FindRecordById(economyAwardDefsCollection, defID)
	if err != nil || def == nil {
		return notFoundError("award definition not found")
	}
	var rows []*core.Record
	if err := e.App.RecordQuery(economyAwardsCollection).
		AndWhere(dbx.HashExp{"award_def_id": defID, "revoked": false}).
		OrderBy("created DESC", "id DESC").All(&rows); err != nil {
		return internalError("failed to list award holders", err)
	}
	items := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		item := map[string]any{
			"id":      row.Id,
			"user_id": row.GetString("user_id"),
			"level":   row.GetInt("level"),
			"reason":  row.GetString("reason"),
			"created": row.GetDateTime("created").String(),
		}
		if user, err := e.App.FindRecordById(usersCollectionName, row.GetString("user_id")); err == nil && user != nil {
			item["nickname"] = user.GetString("nickname")
			item["avatar_url"] = user.GetString("avatar_url")
		}
		items = append(items, item)
	}
	// Same per-level split as the public endpoint (owner,
	// 2026-12-30): distinct members at their highest held level, so
	// the rows sum to holders_count even if legacy duplicate grant
	// rows exist for one member.
	highestByUser := map[string]int{}
	for _, row := range rows {
		userID := row.GetString("user_id")
		if userID == "" {
			continue
		}
		if level := row.GetInt("level"); level > highestByUser[userID] {
			highestByUser[userID] = level
		} else if _, ok := highestByUser[userID]; !ok {
			highestByUser[userID] = level
		}
	}
	levelCounts := map[int]int{}
	for _, level := range highestByUser {
		levelCounts[level]++
	}
	membersTotal, err := e.App.CountRecords(usersCollectionName, notDeletedUsersExpr())
	if err != nil {
		return internalError("failed to count members", err)
	}
	percent := 0.0
	if membersTotal > 0 {
		percent = float64(len(highestByUser)) * 100 / float64(membersTotal)
	}
	return e.JSON(http.StatusOK, map[string]any{
		"items": items, "holders_count": len(highestByUser),
		"members_total": membersTotal, "percent": percent,
		"level_stats": awardLevelStatsPayload(def, levelCounts, membersTotal),
		"request_id":  requestIDFrom(e),
	})
}

// adminGrantAwardHandler serves POST /api/aerun/admin/economy/awards/grant.
func adminGrantAwardHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return err
	}
	var form awardGrantForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	if strings.TrimSpace(form.UserID) == "" || strings.TrimSpace(form.AwardDefID) == "" {
		return validationError("user_id and award_def_id are required")
	}
	reason, err := economy.ValidateOptionalHTMLText(form.Reason, 4096)
	if err != nil {
		return validationError(err.Error())
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if _, err := requireRewardsEnabled(txApp); err != nil {
			return 0, nil, err
		}
		target, err := txApp.FindRecordById(usersCollectionName, strings.TrimSpace(form.UserID))
		if err != nil || target == nil || isUserDeleted(target) {
			return 0, nil, notFoundError("user not found")
		}
		awardRowID, err := grantAwardToUserAtLevel(txApp, target.Id, strings.TrimSpace(form.AwardDefID), economyAwardSourceAdmin, e.Auth.Id, reason, form.Level)
		if err != nil {
			return 0, nil, err
		}
		_ = recordAuditLog(txApp, "economy_award_granted", e.Auth.Id,
			awardGrantAuditDetails(txApp, target.Id, strings.TrimSpace(form.AwardDefID), awardRowID, reason, nil))
		notifyAwardGranted(txApp, target.Id, e.Auth.Id, strings.TrimSpace(form.AwardDefID), awardRowID, reason, nil)
		return http.StatusOK, map[string]any{"request_id": requestIDFrom(e)}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// adminRevokeAwardHandler serves POST /api/aerun/admin/economy/awards/revoke:
// marks the newest active grant revoked, audited (§9); reason optional.
func adminRevokeAwardHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return err
	}
	var form awardGrantForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	if strings.TrimSpace(form.UserID) == "" || strings.TrimSpace(form.AwardDefID) == "" {
		return validationError("user_id and award_def_id are required")
	}
	reason, err := economy.ValidateOptionalHTMLText(form.Reason, 4096)
	if err != nil {
		return validationError(err.Error())
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if _, err := requireRewardsEnabled(txApp); err != nil {
			return 0, nil, err
		}
		targetID := strings.TrimSpace(form.UserID)
		if err := revokeAward(txApp, targetID, strings.TrimSpace(form.AwardDefID), economyAwardSourceAdmin, e.Auth.Id); err != nil {
			return 0, nil, err
		}
		_ = recordAuditLog(txApp, "economy_award_revoked", e.Auth.Id, map[string]any{
			"user_id": targetID, "award_def_id": form.AwardDefID, "reason": reason,
		})
		return http.StatusOK, map[string]any{"request_id": requestIDFrom(e)}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// ---- Admin CRUD: definitions & categories --------------------------------------

type awardDefForm struct {
	Title       map[string]any   `json:"title"`
	Description map[string]any   `json:"description"`
	ShortText   map[string]any   `json:"short_text"`
	Icon        string           `json:"icon"`
	ImageURL    string           `json:"image_url"`
	Color       string           `json:"color"`
	RarityTier  string           `json:"rarity_tier"`
	CategoryID  string           `json:"category_id"`
	Repeatable  bool             `json:"repeatable"`
	Secret      bool             `json:"secret"`
	Leveled     bool             `json:"leveled"`
	GrantMode   string           `json:"grant_mode"`
	Enabled     bool             `json:"enabled"`
	SortOrder   int              `json:"sort_order"`
	Levels      []awardLevelForm `json:"levels"`
}

type awardLevelForm struct {
	Level       int            `json:"level"`
	Title       map[string]any `json:"title"`
	Description map[string]any `json:"description"`
	ShortText   map[string]any `json:"short_text"`
	Icon        string         `json:"icon"`
	ImageURL    string         `json:"image_url"`
}

func applyAwardDefForm(row *core.Record, f *awardDefForm) {
	row.Set("title", f.Title)
	row.Set("description", f.Description)
	row.Set("short_text", f.ShortText)
	row.Set("icon", strings.TrimSpace(f.Icon))
	row.Set("image_url", strings.TrimSpace(f.ImageURL))
	row.Set("color", strings.TrimSpace(f.Color))
	row.Set("rarity_tier", strings.TrimSpace(f.RarityTier))
	row.Set("category_id", strings.TrimSpace(f.CategoryID))
	// Mode is exclusive (owner, 2026-12-29): ordinary / repeatable /
	// leveled — leveled stores repeatable=false; the grant path treats
	// leveled itself as the repeat counter. Normalised here so every
	// writer (form, toggle, API) lands on the same invariant, and a
	// legacy both-true definition resolves to leveled on next save.
	row.Set("repeatable", f.Repeatable && !f.Leveled)
	row.Set("secret", f.Secret)
	row.Set("leveled", f.Leveled)
	mode := strings.TrimSpace(f.GrantMode)
	if mode == "" {
		mode = "both"
	}
	row.Set("grant_mode", mode)
	row.Set("enabled", f.Enabled)
	row.Set("sort_order", f.SortOrder)
	// Levels are presentation for leveled awards only; a regular award
	// stores none, so toggling leveled off never leaves stale rungs.
	levels := []awardLevel{}
	if f.Leveled {
		for _, lv := range f.Levels {
			levels = append(levels, awardLevel{
				Level:       lv.Level,
				Title:       bilingualStrings(lv.Title),
				Description: bilingualStrings(lv.Description),
				ShortText:   bilingualStrings(lv.ShortText),
				Icon:        strings.TrimSpace(lv.Icon),
				ImageURL:    strings.TrimSpace(lv.ImageURL),
			})
		}
		sort.Slice(levels, func(i, j int) bool { return levels[i].Level < levels[j].Level })
	}
	row.Set("levels", levels)
}

func bilingualStrings(raw map[string]any) map[string]string {
	out := map[string]string{}
	for key, val := range raw {
		if s, ok := val.(string); ok {
			out[key] = s
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func parseAwardDefForm(raw []byte) (awardDefForm, error) {
	var f awardDefForm
	if err := json.Unmarshal(raw, &f); err != nil {
		return f, validationError("invalid JSON body")
	}
	if len(f.Title) == 0 {
		return f, validationError("title is required")
	}
	switch strings.TrimSpace(f.GrantMode) {
	case "", "manual", "auto", "both":
	default:
		return f, validationError("grant_mode must be manual, auto or both")
	}
	seen := map[int]bool{}
	for _, lv := range f.Levels {
		if lv.Level < 1 {
			return f, validationError("level numbers must be at least 1")
		}
		if seen[lv.Level] {
			return f, validationError("level numbers must be unique")
		}
		seen[lv.Level] = true
	}
	return f, nil
}

// createAwardDefHandler serves POST /api/aerun/admin/economy/awards.
func createAwardDefHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return err
	}
	f, err := parseAwardDefForm(raw)
	if err != nil {
		return err
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		col, err := txApp.FindCollectionByNameOrId(economyAwardDefsCollection)
		if err != nil {
			return 0, nil, internalError("award definitions collection unavailable", err)
		}
		row := core.NewRecord(col)
		applyAwardDefForm(row, &f)
		if err := txApp.Save(row); err != nil {
			return 0, nil, internalError("failed to create award definition", err)
		}
		_ = recordAuditLog(txApp, "economy_award_created", e.Auth.Id, map[string]any{"award_def_id": row.Id})
		return http.StatusCreated, map[string]any{
			"award_def":  awardDefPayload(row),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// updateAwardDefHandler serves PATCH /api/aerun/admin/economy/awards/{id}.
func updateAwardDefHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return err
	}
	// Only the single-field toggle is sparse. Full editor submissions still
	// pass the same title, grant mode and level validation as creation.
	var patch map[string]json.RawMessage
	if json.Unmarshal(raw, &patch) != nil {
		return validationError("invalid JSON body")
	}
	var enabled *bool
	var f awardDefForm
	if len(patch) == 1 && patch["enabled"] != nil {
		if json.Unmarshal(patch["enabled"], &enabled) != nil || enabled == nil {
			return validationError("enabled must be a boolean")
		}
	} else {
		f, err = parseAwardDefForm(raw)
		if err != nil {
			return err
		}
	}
	id := e.Request.PathValue("id")
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		row, err := txApp.FindRecordById(economyAwardDefsCollection, id)
		if err != nil || row == nil {
			return 0, nil, notFoundError("award definition not found")
		}
		if enabled != nil {
			row.Set("enabled", *enabled)
		} else {
			applyAwardDefForm(row, &f)
		}
		if err := txApp.Save(row); err != nil {
			return 0, nil, internalError("failed to update award definition", err)
		}
		_ = recordAuditLog(txApp, "economy_award_updated", e.Auth.Id, map[string]any{"award_def_id": row.Id})
		return http.StatusOK, map[string]any{
			"award_def":  awardDefPayload(row),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// deleteAwardDefHandler serves DELETE /api/aerun/admin/economy/awards/{id}.
// Deleting a definition cascades its grant rows: the award disappears
// from every profile that held it (disable is the non-destructive
// alternative; the admin confirm says so). Audit keeps the def id.
func deleteAwardDefHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	id := e.Request.PathValue("id")
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		row, err := txApp.FindRecordById(economyAwardDefsCollection, id)
		if err != nil || row == nil {
			return 0, nil, notFoundError("award definition not found")
		}
		var grants []*core.Record
		if err := txApp.RecordQuery(economyAwardsCollection).
			AndWhere(dbx.HashExp{"award_def_id": id}).All(&grants); err != nil {
			return 0, nil, internalError("failed to list award grants", err)
		}
		for _, grant := range grants {
			if err := txApp.Delete(grant); err != nil {
				return 0, nil, internalError("failed to delete award grant", err)
			}
		}
		if err := txApp.Delete(row); err != nil {
			return 0, nil, internalError("failed to delete award definition", err)
		}
		_ = recordAuditLog(txApp, "economy_award_deleted", e.Auth.Id, map[string]any{
			"award_def_id": id, "grants_removed": len(grants),
		})
		return http.StatusOK, map[string]any{
			"deleted": true, "grants_removed": len(grants), "request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// listAwardDefsAdminHandler serves GET /api/aerun/admin/economy/awards.
func listAwardDefsAdminHandler(e *core.RequestEvent) error {
	var rows []*core.Record
	if err := e.App.RecordQuery(economyAwardDefsCollection).
		OrderBy("sort_order ASC", "created ASC").All(&rows); err != nil {
		return internalError("failed to list award definitions", err)
	}
	items := make([]map[string]any, len(rows))
	for i, row := range rows {
		items[i] = awardDefPayload(row)
	}
	return e.JSON(http.StatusOK, map[string]any{"items": items, "request_id": requestIDFrom(e)})
}

// createAwardCategoryHandler serves POST /api/aerun/admin/economy/award-categories.
func createAwardCategoryHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return err
	}
	var f struct {
		Slug      string         `json:"slug"`
		Title     map[string]any `json:"title"`
		SortOrder int            `json:"sort_order"`
		Enabled   bool           `json:"enabled"`
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		return validationError("invalid JSON body")
	}
	if strings.TrimSpace(f.Slug) == "" {
		return validationError("slug is required")
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		col, err := txApp.FindCollectionByNameOrId(economyAwardCategoriesCollection)
		if err != nil {
			return 0, nil, internalError("award categories collection unavailable", err)
		}
		row := core.NewRecord(col)
		row.Set("slug", strings.TrimSpace(f.Slug))
		row.Set("title", f.Title)
		row.Set("sort_order", f.SortOrder)
		row.Set("enabled", f.Enabled)
		if err := txApp.Save(row); err != nil {
			return 0, nil, internalError("failed to create award category", err)
		}
		_ = recordAuditLog(txApp, "economy_award_category_created", e.Auth.Id, map[string]any{"category_id": row.Id})
		return http.StatusCreated, map[string]any{
			"category":   awardCategoryPayload(row),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}
