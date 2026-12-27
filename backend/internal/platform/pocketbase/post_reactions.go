package pocketbase

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/router"
	"github.com/pocketbase/pocketbase/tools/security"
	"github.com/pocketbase/pocketbase/tools/types"
)

const (
	reactionGroupsCollectionName            = "reaction_groups"
	reactionItemsCollectionName             = "reaction_items"
	postReactionsCollectionName             = "post_reactions"
	postReactionNotificationsCollectionName = "post_reaction_notifications"

	reactionItemUploadMaxBytes  int64 = 5 << 20
	reactionPackUploadMaxBytes  int64 = 100 << 20
	reactionPackConfigMaxBytes  int64 = 1 << 20
	reactionPackMaxItems              = 500
	maxReactionsPerUserPerPost        = 20
	maxDistinctReactionsPerPost       = 50
	maxReactionFeedUsers              = 15
	maxReactionRecentKeys             = 24
	maxReactionModalRows              = 2000

	// reactionNotificationGroupWindow is the sliding window inside which
	// reactions from one user on one post share a single notification: a new
	// reaction joins the open group when the previous reaction in that group
	// is younger than this. Past the window, a new notification is created.
	reactionNotificationGroupWindow = 2 * time.Minute
)

func viewerIDFromEvent(e *core.RequestEvent) string {
	if e != nil && e.Auth != nil && e.Auth.Collection().Name == usersCollectionName {
		return e.Auth.Id
	}
	return ""
}

func requireReactionsEnabled(app core.App) error {
	if loadForumSettings(app).EnableReactions {
		return nil
	}
	return forbiddenError("post reactions are disabled on this forum")
}

// decodeLocalizedJSON decodes a PocketBase JSONField carrying localized labels
// (e.g. {"en": "...", "ru": "..."}) into a plain string map.
func decodeLocalizedJSON(raw any) map[string]string {
	out := map[string]string{}
	if raw == nil {
		return out
	}
	var parsed map[string]any
	switch v := raw.(type) {
	case string:
		trimmed := strings.TrimSpace(v)
		if trimmed == "" || trimmed == "null" {
			return out
		}
		_ = json.Unmarshal([]byte(trimmed), &parsed)
	case []byte:
		if len(v) > 0 {
			_ = json.Unmarshal(v, &parsed)
		}
	case types.JSONRaw:
		if len(v) > 0 {
			_ = json.Unmarshal(v, &parsed)
		}
	case map[string]any:
		parsed = v
	case map[string]string:
		for k, val := range v {
			if s := strings.TrimSpace(val); s != "" {
				out[k] = s
			}
		}
		return out
	default:
		if b, err := json.Marshal(v); err == nil {
			_ = json.Unmarshal(b, &parsed)
		}
	}
	for k, val := range parsed {
		if s, ok := val.(string); ok {
			if trimmed := strings.TrimSpace(s); trimmed != "" {
				out[k] = trimmed
			}
		}
	}
	return out
}

// postReactionWanted reports whether targetUser wants in-app post_reaction
// notifications. Missing settings or keys default to true, matching
// reputationChangeWanted and ProfilePage's `!== false` contract.
func postReactionWanted(targetUser *core.Record) bool {
	if targetUser == nil {
		return false
	}
	settings, err := decodeSettings(targetUser)
	if err != nil {
		return true
	}
	notifications, ok := settings["notifications"].(map[string]any)
	if !ok {
		return true
	}
	entry, ok := notifications["post_reaction"].(map[string]any)
	if !ok {
		return true
	}
	if inApp, ok := entry["in_app"].(bool); ok {
		return inApp
	}
	return true
}

func reactionGroupPayload(rec *core.Record) map[string]any {
	return map[string]any{
		"id":         rec.Id,
		"slug":       rec.GetString("slug"),
		"name":       decodeLocalizedJSON(rec.Get("name")),
		"icon":       rec.GetString("icon"),
		"sort_order": rec.GetInt("sort_order"),
		"enabled":    rec.GetBool("enabled"),
	}
}

func reactionItemPayload(rec *core.Record) map[string]any {
	return map[string]any{
		"id":            rec.Id,
		"group_id":      rec.GetString("group_id"),
		"key":           rec.GetString("key"),
		"kind":          rec.GetString("kind"),
		"emoji":         rec.GetString("emoji"),
		"image_url":     rec.GetString("image_url"),
		"smile_item_id": rec.GetString("smile_item_id"),
		"label":         decodeLocalizedJSON(rec.Get("label")),
		"keywords":      rec.GetString("keywords"),
		"sort_order":    rec.GetInt("sort_order"),
		"enabled":       rec.GetBool("enabled"),
	}
}

// loadReactionItemsByKeys batch-loads reaction_items (including disabled ones so
// historical pills on existing posts continue to render) keyed by `key`.
func loadReactionItemsByKeys(app core.App, keys []string) map[string]*core.Record {
	out := make(map[string]*core.Record, len(keys))
	if len(keys) == 0 {
		return out
	}
	inArgs := make([]any, 0, len(keys))
	seen := make(map[string]bool, len(keys))
	for _, k := range keys {
		if k == "" || seen[k] {
			continue
		}
		seen[k] = true
		inArgs = append(inArgs, k)
	}
	if len(inArgs) == 0 {
		return out
	}
	var records []*core.Record
	if err := app.RecordQuery(reactionItemsCollectionName).
		AndWhere(dbx.In("key", inArgs...)).
		All(&records); err != nil {
		return out
	}
	for _, r := range records {
		out[r.GetString("key")] = r
	}
	return out
}

func sortReactionGroups(records []*core.Record) {
	sort.SliceStable(records, func(i, j int) bool {
		if oi, oj := records[i].GetInt("sort_order"), records[j].GetInt("sort_order"); oi != oj {
			return oi < oj
		}
		if ci, cj := records[i].GetDateTime("created").String(), records[j].GetDateTime("created").String(); ci != cj {
			return ci < cj
		}
		return records[i].Id < records[j].Id
	})
}

func sortReactionItems(records []*core.Record) {
	sort.SliceStable(records, func(i, j int) bool {
		if oi, oj := records[i].GetInt("sort_order"), records[j].GetInt("sort_order"); oi != oj {
			return oi < oj
		}
		if ci, cj := records[i].GetDateTime("created").String(), records[j].GetDateTime("created").String(); ci != cj {
			return ci < cj
		}
		return records[i].Id < records[j].Id
	})
}

func reactionItemMetaFromMap(itemsByKey map[string]*core.Record, key string) (kind, emoji, imageURL string, label map[string]string) {
	if item, ok := itemsByKey[key]; ok && item != nil {
		return item.GetString("kind"),
			item.GetString("emoji"),
			item.GetString("image_url"),
			decodeLocalizedJSON(item.Get("label"))
	}
	return "unicode", "", "", map[string]string{"en": key, "ru": key}
}

// decoratePostReactions attaches the `reactions` slice to each post payload in
// `payloads` with a bounded single-page query against `post_reactions`,
// `reaction_items`, and `users`. Order follows first appearance on each post so
// pills do not jump when counts toggle.
func decoratePostReactions(app core.App, payloads []map[string]any, viewerUserID string) {
	if len(payloads) == 0 {
		return
	}
	postIDs := make([]any, 0, len(payloads))
	seenPost := make(map[string]bool, len(payloads))
	for _, p := range payloads {
		p["reactions"] = []map[string]any{}
		if id, _ := p["id"].(string); id != "" && !seenPost[id] {
			seenPost[id] = true
			postIDs = append(postIDs, id)
		}
	}
	if len(postIDs) == 0 || !loadForumSettings(app).EnableReactions {
		return
	}

	var reactionRows []*core.Record
	if err := app.RecordQuery(postReactionsCollectionName).
		AndWhere(dbx.In("post_id", postIDs...)).
		OrderBy("created ASC", "id ASC").
		All(&reactionRows); err != nil || len(reactionRows) == 0 {
		return
	}

	keys := make([]string, 0, len(reactionRows))
	userIDs := make([]string, 0, len(reactionRows))
	for _, row := range reactionRows {
		keys = append(keys, row.GetString("reaction_key"))
		userIDs = append(userIDs, row.GetString("user_id"))
	}

	itemsByKey := loadReactionItemsByKeys(app, keys)
	displays := loadAuthorDisplays(app, userIDs)

	type aggGroup struct {
		key         string
		count       int
		reactedByMe bool
		users       []map[string]any
	}
	type postAgg struct {
		order  []string
		groups map[string]*aggGroup
	}
	byPost := make(map[string]*postAgg, len(postIDs))

	for _, row := range reactionRows {
		pid := row.GetString("post_id")
		rkey := row.GetString("reaction_key")
		uid := row.GetString("user_id")

		pa, ok := byPost[pid]
		if !ok {
			pa = &postAgg{groups: make(map[string]*aggGroup)}
			byPost[pid] = pa
		}
		grp, ok := pa.groups[rkey]
		if !ok {
			grp = &aggGroup{key: rkey}
			pa.groups[rkey] = grp
			pa.order = append(pa.order, rkey)
		}
		grp.count++
		if viewerUserID != "" && uid == viewerUserID {
			grp.reactedByMe = true
		}
		if len(grp.users) < maxReactionFeedUsers {
			nick := "User"
			if disp, ok := displays[uid]; ok && disp.Nickname != "" {
				nick = disp.Nickname
			}
			grp.users = append(grp.users, map[string]any{
				"id":       uid,
				"nickname": nick,
			})
		}
	}

	for _, p := range payloads {
		pid, _ := p["id"].(string)
		pa := byPost[pid]
		if pa == nil {
			continue
		}
		out := make([]map[string]any, 0, len(pa.order))
		for _, rkey := range pa.order {
			grp := pa.groups[rkey]
			kind, emoji, imageURL, label := reactionItemMetaFromMap(itemsByKey, rkey)
			users := grp.users
			if users == nil {
				users = []map[string]any{}
			}
			out = append(out, map[string]any{
				"key":           rkey,
				"kind":          kind,
				"emoji":         emoji,
				"image_url":     imageURL,
				"label":         label,
				"count":         grp.count,
				"reacted_by_me": grp.reactedByMe,
				"users":         users,
			})
		}
		p["reactions"] = out
	}
}

// listReactionsCatalogHandler serves GET /api/aerun/reactions/catalog.
func listReactionsCatalogHandler(e *core.RequestEvent) error {
	if !loadForumSettings(e.App).EnableReactions {
		return e.JSON(http.StatusOK, map[string]any{
			"groups":      []map[string]any{},
			"items":       []map[string]any{},
			"recent_keys": []string{},
			"request_id":  requestIDFrom(e),
		})
	}
	groupsCol, err := e.App.FindCachedCollectionByNameOrId(reactionGroupsCollectionName)
	if err != nil {
		return internalError("reaction_groups collection unavailable", err)
	}
	itemsCol, err := e.App.FindCachedCollectionByNameOrId(reactionItemsCollectionName)
	if err != nil {
		return internalError("reaction_items collection unavailable", err)
	}

	groupRecs, err := e.App.FindRecordsByFilter(groupsCol, "enabled = true", "sort_order,created,id", 0, 0)
	if err != nil {
		return internalError("failed to query reaction groups", err)
	}
	sortReactionGroups(groupRecs)

	enabledGroupIDs := make(map[string]bool, len(groupRecs))
	groups := make([]map[string]any, 0, len(groupRecs))
	for _, g := range groupRecs {
		enabledGroupIDs[g.Id] = true
		groups = append(groups, reactionGroupPayload(g))
	}

	itemRecs, err := e.App.FindRecordsByFilter(itemsCol, "enabled = true", "sort_order,created,id", 0, 0)
	if err != nil {
		return internalError("failed to query reaction items", err)
	}
	sortReactionItems(itemRecs)

	items := make([]map[string]any, 0, len(itemRecs))
	enabledKeys := make(map[string]bool, len(itemRecs))
	for _, it := range itemRecs {
		if !enabledGroupIDs[it.GetString("group_id")] {
			continue
		}
		enabledKeys[it.GetString("key")] = true
		items = append(items, reactionItemPayload(it))
	}

	recentKeys := []string{}
	if uid := viewerIDFromEvent(e); uid != "" {
		type recentRow struct {
			ReactionKey string `db:"reaction_key"`
		}
		var rows []recentRow
		if err := e.App.DB().NewQuery(
			"SELECT reaction_key FROM " + postReactionsCollectionName +
				" WHERE user_id = {:uid} GROUP BY reaction_key ORDER BY MAX(created) DESC LIMIT {:limit}",
		).Bind(dbx.Params{"uid": uid, "limit": maxReactionRecentKeys * 2}).All(&rows); err == nil {
			for _, r := range rows {
				if r.ReactionKey != "" && enabledKeys[r.ReactionKey] {
					recentKeys = append(recentKeys, r.ReactionKey)
					if len(recentKeys) >= maxReactionRecentKeys {
						break
					}
				}
			}
		}
	}

	return e.JSON(http.StatusOK, map[string]any{
		"groups":      groups,
		"items":       items,
		"recent_keys": recentKeys,
		"request_id":  requestIDFrom(e),
	})
}

// getPostReactionsHandler serves GET /api/aerun/posts/{id}/reactions with full
// participant details for the Discord-style reactions modal.
func getPostReactionsHandler(e *core.RequestEvent) error {
	if err := requireReactionsEnabled(e.App); err != nil {
		return err
	}
	postID := strings.TrimSpace(e.Request.PathValue("id"))
	post, err := e.App.FindRecordById(postsCollectionName, postID)
	if err != nil || post == nil || post.GetBool("is_draft") {
		return notFoundError("post not found")
	}
	// PREMODERATION (§2): reactions on a post the caller cannot see answer
	// the same 404 as a missing post.
	if !postVisibleTo(post, viewerIDFromEvent(e), AccessFrom(e)) {
		return notFoundError("post not found")
	}

	acc := AccessFrom(e)
	allowed, topic, err := canViewTopic(e.App, acc, post.GetString("topic_id"))
	if err != nil || !allowed || topic == nil {
		return forbiddenError("you do not have permission to view reactions for this post")
	}

	// PREMODERATION (§1/§6): the reactions of an approved post inside a
	// STILL-HIDDEN topic are invisible too — same 404 as the post itself.
	if !hiddenTopicGate(e.App, acc, viewerIDFromEvent(e), topic) {
		return notFoundError("post not found")
	}

	query := e.App.RecordQuery(postReactionsCollectionName).
		AndWhere(dbx.HashExp{"post_id": postID})
	if filterKey := strings.TrimSpace(e.Request.URL.Query().Get("key")); filterKey != "" {
		query = query.AndWhere(dbx.HashExp{"reaction_key": filterKey})
	}

	var rows []*core.Record
	if err := query.OrderBy("created ASC", "id ASC").Limit(maxReactionModalRows).All(&rows); err != nil {
		return internalError("failed to query post reactions", err)
	}

	keys := make([]string, 0, len(rows))
	userIDs := make([]string, 0, len(rows))
	for _, r := range rows {
		keys = append(keys, r.GetString("reaction_key"))
		userIDs = append(userIDs, r.GetString("user_id"))
	}

	itemsByKey := loadReactionItemsByKeys(e.App, keys)
	displays := loadAuthorDisplays(e.App, userIDs)
	viewerID := viewerIDFromEvent(e)

	type modalGroup struct {
		key         string
		firstIdx    int
		count       int
		reactedByMe bool
		users       []map[string]any
	}
	byKey := make(map[string]*modalGroup)
	groups := make([]*modalGroup, 0)

	for idx, row := range rows {
		rkey := row.GetString("reaction_key")
		uid := row.GetString("user_id")
		grp, ok := byKey[rkey]
		if !ok {
			grp = &modalGroup{key: rkey, firstIdx: idx}
			byKey[rkey] = grp
			groups = append(groups, grp)
		}
		grp.count++
		if viewerID != "" && uid == viewerID {
			grp.reactedByMe = true
		}

		nick := "User"
		var avatarURL any = nil
		if disp, ok := displays[uid]; ok {
			if disp.Nickname != "" {
				nick = disp.Nickname
			}
			if disp.AvatarURL != "" {
				avatarURL = disp.AvatarURL
			}
		}
		grp.users = append(grp.users, map[string]any{
			"id":         uid,
			"nickname":   nick,
			"avatar_url": avatarURL,
			"created_at": row.GetDateTime("created").String(),
		})
	}

	// Discord modal order: highest count first, tie-broken by first appearance.
	sort.SliceStable(groups, func(i, j int) bool {
		if groups[i].count != groups[j].count {
			return groups[i].count > groups[j].count
		}
		return groups[i].firstIdx < groups[j].firstIdx
	})

	out := make([]map[string]any, 0, len(groups))
	total := 0
	for _, grp := range groups {
		total += grp.count
		kind, emoji, imageURL, label := reactionItemMetaFromMap(itemsByKey, grp.key)
		out = append(out, map[string]any{
			"key":           grp.key,
			"kind":          kind,
			"emoji":         emoji,
			"image_url":     imageURL,
			"label":         label,
			"count":         grp.count,
			"reacted_by_me": grp.reactedByMe,
			"users":         grp.users,
		})
	}

	return e.JSON(http.StatusOK, map[string]any{
		"reactions":  out,
		"total":      total,
		"request_id": requestIDFrom(e),
	})
}

// togglePostReactionHandler serves POST /api/aerun/posts/{id}/reactions.
func togglePostReactionHandler(e *core.RequestEvent) error {
	if e.Auth == nil || e.Auth.Collection().Name != usersCollectionName {
		return router.NewUnauthorizedError("authentication is required for this action", nil)
	}
	acc := AccessFrom(e)
	if err := requireNotBanned(acc, "react to a post"); err != nil {
		return err
	}
	if err := requireReactionsEnabled(e.App); err != nil {
		return err
	}

	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	postID := strings.TrimSpace(e.Request.PathValue("id"))
	raw, err := readBodyLimited(e, 16*1024)
	if err != nil {
		return err
	}
	var form struct {
		ReactionKey string `json:"reaction_key"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	reactionKey := strings.TrimSpace(form.ReactionKey)
	if reactionKey == "" || len(reactionKey) > 64 {
		return validationError("valid reaction_key is required")
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if err := requireReactionsEnabled(txApp); err != nil {
			return 0, nil, err
		}
		post, err := txApp.FindRecordById(postsCollectionName, postID)
		if err != nil || post == nil || post.GetBool("is_draft") {
			return 0, nil, notFoundError("post not found")
		}
		// PREMODERATION (§2): you cannot react to a post you cannot see,
		// and reactions only land on approved posts.
		if !postVisibleTo(post, viewerIDFromEvent(e), acc) {
			return 0, nil, notFoundError("post not found")
		}
		if !isPostApproved(post) {
			return 0, nil, conflictError("post is awaiting approval")
		}

		if post.GetString("author_id") == e.Auth.Id {
			return 0, nil, forbiddenError("cannot react to your own post")
		}

		topicID := post.GetString("topic_id")
		allowed, topic, err := canViewTopic(txApp, acc, topicID)
		if err != nil || !allowed || topic == nil {
			return 0, nil, forbiddenError("you do not have permission to react in this category")
		}

		// PREMODERATION (§1/§6): reacting inside a STILL-HIDDEN topic is
		// refused even on its approved reply — postVisibleTo/isPostApproved
		// above see the post, not the hidden topic around it.
		if !hiddenTopicGate(txApp, acc, e.Auth.Id, topic) {
			return 0, nil, notFoundError("post not found")
		}

		existing, findErr := txApp.FindFirstRecordByFilter(
			postReactionsCollectionName,
			"post_id = {:post} && user_id = {:user} && reaction_key = {:key}",
			dbx.Params{"post": post.Id, "user": e.Auth.Id, "key": reactionKey},
		)

		action := "added"
		if findErr == nil && existing != nil {
			// Removing an existing reaction is always allowed (even if disabled
			// later in admin) and never deletes the anti-spam notification log.
			if err := txApp.Delete(existing); err != nil {
				return 0, nil, internalError("failed to remove reaction", err)
			}
			action = "removed"
		} else {
			itemRec, err := txApp.FindFirstRecordByData(reactionItemsCollectionName, "key", reactionKey)
			if err != nil || itemRec == nil || !itemRec.GetBool("enabled") {
				return 0, nil, validationError("reaction is unavailable")
			}
			groupRec, err := txApp.FindRecordById(reactionGroupsCollectionName, itemRec.GetString("group_id"))
			if err != nil || groupRec == nil || !groupRec.GetBool("enabled") {
				return 0, nil, validationError("reaction group is disabled")
			}

			userCount, err := txApp.CountRecords(postReactionsCollectionName, dbx.HashExp{
				"post_id": post.Id,
				"user_id": e.Auth.Id,
			})
			if err != nil {
				return 0, nil, internalError("failed to count user reactions on post", err)
			}
			if userCount >= maxReactionsPerUserPerPost {
				return 0, nil, validationError("too many reactions from one user on this post")
			}

			var distinctCount struct {
				Cnt int `db:"cnt"`
			}
			if err := txApp.DB().NewQuery(
				"SELECT COUNT(DISTINCT reaction_key) AS cnt FROM " + postReactionsCollectionName +
					" WHERE post_id = {:post} AND reaction_key != {:key}",
			).Bind(dbx.Params{"post": post.Id, "key": reactionKey}).One(&distinctCount); err == nil {
				if distinctCount.Cnt >= maxDistinctReactionsPerPost {
					return 0, nil, validationError("maximum distinct reactions reached for this post")
				}
			}

			col, err := txApp.FindCollectionByNameOrId(postReactionsCollectionName)
			if err != nil {
				return 0, nil, internalError("post_reactions collection unavailable", err)
			}
			rec := core.NewRecord(col)
			rec.Set("post_id", post.Id)
			rec.Set("topic_id", topic.Id)
			rec.Set("user_id", e.Auth.Id)
			rec.Set("reaction_key", reactionKey)
			if err := txApp.Save(rec); err != nil {
				return 0, nil, internalError("failed to save reaction", err)
			}

			maybeNotifyPostReaction(txApp, post, topic, e.Auth, itemRec)
		}

		publishTopicReactionSignal(txApp, topic)

		postOut := map[string]any{"id": post.Id}
		decoratePostReactions(txApp, []map[string]any{postOut}, e.Auth.Id)

		return http.StatusOK, map[string]any{
			"action":       action,
			"reaction_key": reactionKey,
			"reactions":    postOut["reactions"],
			"request_id":   requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// reactionNotificationEntry is one reaction inside a grouped
// post_reaction notification payload: the `reactions` array carries the full
// group, while the legacy top-level reaction_* fields keep the first reaction
// for readers that predate grouping.
func reactionNotificationEntry(itemRec *core.Record) map[string]any {
	labelMap := decodeLocalizedJSON(itemRec.Get("label"))
	label := make(map[string]any, len(labelMap))
	for k, v := range labelMap {
		label[k] = v
	}
	return map[string]any{
		"reaction_key":       itemRec.GetString("key"),
		"reaction_emoji":     itemRec.GetString("emoji"),
		"reaction_image_url": itemRec.GetString("image_url"),
		"reaction_label":     label,
	}
}

// reactionEntryDisplay is the short display of one grouped reaction for the
// notification title: emoji, else English label, else key.
func reactionEntryDisplay(entry map[string]any) string {
	if s, _ := entry["reaction_emoji"].(string); s != "" {
		return s
	}
	if label, ok := entry["reaction_label"].(map[string]any); ok {
		if s, _ := label["en"].(string); s != "" {
			return s
		}
	}
	if s, _ := entry["reaction_key"].(string); s != "" {
		return s
	}
	return ""
}

func groupedReactionTitle(nickname string, entries []any) string {
	displays := make([]string, 0, len(entries))
	for _, e := range entries {
		if entry, ok := e.(map[string]any); ok {
			if d := reactionEntryDisplay(entry); d != "" {
				displays = append(displays, d)
			}
		}
	}
	return fmt.Sprintf("%s reacted %s to your post", nickname, strings.Join(displays, " "))
}

// decodeNotificationPayload unmarshals a notification record's payload into a
// map, mirroring notificationPayload: the stored value is usually JSONRaw.
func decodeNotificationPayload(rec *core.Record) map[string]any {
	raw := rec.Get("payload")
	if raw == nil {
		return map[string]any{}
	}
	switch p := raw.(type) {
	case types.JSONRaw:
		var payload map[string]any
		if err := json.Unmarshal([]byte(p), &payload); err == nil && payload != nil {
			return payload
		}
	case string:
		var payload map[string]any
		if err := json.Unmarshal([]byte(p), &payload); err == nil && payload != nil {
			return payload
		}
	case map[string]any:
		return p
	}
	return map[string]any{}
}

// findOpenReactionNotificationGroup returns the notification id of the open
// group for (post, actor): the latest dedupe row carrying a notification id
// whose reaction is still inside the sliding window. Empty when there is no
// open group — the caller then creates a fresh notification.
func findOpenReactionNotificationGroup(txApp core.App, postID, actorID string) string {
	since := time.Now().UTC().Add(-reactionNotificationGroupWindow).Format("2006-01-02 15:04:05")
	var group struct {
		NotificationID string `db:"notification_id"`
	}
	err := txApp.DB().NewQuery(
		"SELECT notification_id FROM " + postReactionNotificationsCollectionName +
			" WHERE post_id = {:post} AND actor_id = {:actor} AND notification_id != '' AND created >= {:since}" +
			" ORDER BY created DESC LIMIT 1",
	).Bind(dbx.Params{"post": postID, "actor": actorID, "since": since}).One(&group)
	if err != nil || group.NotificationID == "" {
		return ""
	}
	return group.NotificationID
}

// linkReactionDedupeRow points a dedupe row at the notification it belongs
// to, so later reactions from the same actor on the same post find the open
// group. A failure only degrades grouping (the next reaction starts a new
// notification instead of joining), never the reaction itself.
func linkReactionDedupeRow(txApp core.App, dedupeID, notificationID string) {
	row, err := txApp.FindRecordById(postReactionNotificationsCollectionName, dedupeID)
	if err != nil || row == nil {
		txApp.Logger().Warn("failed to link post_reaction_notifications row to notification",
			"error", err, "dedupe_id", dedupeID, "notification_id", notificationID)
		return
	}
	row.Set("notification_id", notificationID)
	if err := txApp.Save(row); err != nil {
		txApp.Logger().Warn("failed to link post_reaction_notifications row to notification",
			"error", err, "dedupe_id", dedupeID, "notification_id", notificationID)
	}
}

// appendReactionToNotification adds one reaction to an existing grouped
// notification: the entry joins the payload's `reactions` array, the title
// is rebuilt from the whole group, and the notification is unread again, so
// a reaction that lands after the recipient already read the card is still
// seen. Notifications written before grouping have no `reactions` array —
// the array is seeded from their legacy top-level fields. Returns false when
// the notification is gone (deleted by the recipient), and the caller then
// creates a fresh one.
func appendReactionToNotification(txApp core.App, notificationID string, entry map[string]any, nickname string) bool {
	rec, err := txApp.FindRecordById(notificationsCollectionName, notificationID)
	if err != nil || rec == nil {
		return false
	}
	payload := decodeNotificationPayload(rec)
	entries, _ := payload["reactions"].([]any)
	if entries == nil {
		if key, _ := payload["reaction_key"].(string); key != "" {
			entries = []any{map[string]any{
				"reaction_key":       key,
				"reaction_emoji":     payload["reaction_emoji"],
				"reaction_image_url": payload["reaction_image_url"],
				"reaction_label":     payload["reaction_label"],
			}}
		}
	}
	for _, e := range entries {
		if m, ok := e.(map[string]any); ok && m["reaction_key"] == entry["reaction_key"] {
			return true
		}
	}
	entries = append(entries, entry)
	payload["reactions"] = entries
	rec.Set("title", groupedReactionTitle(nickname, entries))
	rec.Set("read", false)
	raw, err := json.Marshal(payload)
	if err != nil {
		return false
	}
	rec.Set("payload", types.JSONRaw(raw))
	if err := txApp.Save(rec); err != nil {
		return false
	}
	return true
}

func maybeNotifyPostReaction(txApp core.App, post, topic, actor *core.Record, itemRec *core.Record) {
	authorID := post.GetString("author_id")
	if authorID == "" || actor == nil || authorID == actor.Id {
		return
	}
	targetUser, err := txApp.FindRecordById(usersCollectionName, authorID)
	if err != nil || targetUser == nil || isUserDeleted(targetUser) || !postReactionWanted(targetUser) {
		return
	}

	// A grouped update bypasses createNotification. Check before it can
	// consume the dedupe key or make an old notification unread again.
	reader := newNotificationReader(txApp, authorID)
	if reader.id == "" {
		return
	}
	if visible, _ := visiblePostSource(txApp, reader.acc, authorID, post.Id, topic.Id); visible == nil {
		return
	}
	reactionKey := itemRec.GetString("key")
	dedupeID := security.RandomString(15)
	res, err := txApp.DB().NewQuery(
		"INSERT OR IGNORE INTO " + postReactionNotificationsCollectionName +
			" (id, post_id, topic_id, actor_id, reaction_key, created)" +
			" VALUES ({:id}, {:post}, {:topic}, {:actor}, {:key}, {:now})",
	).Bind(dbx.Params{
		"id":    dedupeID,
		"post":  post.Id,
		"topic": topic.Id,
		"actor": actor.Id,
		"key":   reactionKey,
		"now":   types.NowDateTime().String(),
	}).Execute()
	if err != nil {
		txApp.Logger().Warn("failed to record post_reaction_notifications dedupe row", "error", err)
		return
	}
	affected, err := res.RowsAffected()
	if err != nil || affected != 1 {
		return
	}

	reactorNickname := actor.GetString("nickname")
	if reactorNickname == "" {
		if actorRec, err := txApp.FindRecordById(usersCollectionName, actor.Id); err == nil && actorRec != nil {
			reactorNickname = actorRec.GetString("nickname")
		}
	}
	entry := reactionNotificationEntry(itemRec)

	// Same user, same post, inside the window: join the open group instead
	// of a new notification. The update is silent — no new push, no new
	// realtime signal — the point of grouping is not to buzz the recipient
	// again two minutes later.
	if groupID := findOpenReactionNotificationGroup(txApp, post.Id, actor.Id); groupID != "" {
		if appendReactionToNotification(txApp, groupID, entry, reactorNickname) {
			linkReactionDedupeRow(txApp, dedupeID, groupID)
			return
		}
		// The group notification is gone (deleted) — fall through and
		// create a fresh one below.
	}

	payload := map[string]any{
		"topic_id":           topic.Id,
		"topic_title":        topic.GetString("title"),
		"post_id":            post.Id,
		"reactor_id":         actor.Id,
		"reactor_nickname":   reactorNickname,
		"reaction_key":       reactionKey,
		"reaction_emoji":     entry["reaction_emoji"],
		"reaction_image_url": entry["reaction_image_url"],
		"reaction_label":     entry["reaction_label"],
		"reactions":          []any{entry},
	}
	title := groupedReactionTitle(reactorNickname, []any{entry})
	rec, err := createNotification(txApp, authorID, actor.Id, "post_reaction", title, payload)
	if err != nil {
		txApp.Logger().Warn("post reaction notification failed; the reaction itself succeeded",
			"error", err, "recipientId", authorID, "actorId", actor.Id)
		return
	}
	if rec != nil {
		linkReactionDedupeRow(txApp, dedupeID, rec.Id)
	}
}

// cleanupReactionsForPost hard-deletes all reactions and anti-spam notification
// log rows for a post inside the caller's transaction. Never emits notifications.
func cleanupReactionsForPost(txApp core.App, postID string) error {
	if _, err := txApp.DB().NewQuery(
		"DELETE FROM " + postReactionsCollectionName + " WHERE post_id = {:post}",
	).Bind(dbx.Params{"post": postID}).Execute(); err != nil {
		return internalError("failed to delete post reactions", err)
	}
	if _, err := txApp.DB().NewQuery(
		"DELETE FROM " + postReactionNotificationsCollectionName + " WHERE post_id = {:post}",
	).Bind(dbx.Params{"post": postID}).Execute(); err != nil {
		return internalError("failed to delete post reaction notifications", err)
	}
	return nil
}

// cleanupReactionsForTopic hard-deletes all reactions and notification log rows
// for a topic inside the caller's transaction. Never emits notifications.
func cleanupReactionsForTopic(txApp core.App, topicID string) error {
	if _, err := txApp.DB().NewQuery(
		"DELETE FROM " + postReactionsCollectionName + " WHERE topic_id = {:topic}",
	).Bind(dbx.Params{"topic": topicID}).Execute(); err != nil {
		return internalError("failed to delete topic reactions", err)
	}
	if _, err := txApp.DB().NewQuery(
		"DELETE FROM " + postReactionNotificationsCollectionName + " WHERE topic_id = {:topic}",
	).Bind(dbx.Params{"topic": topicID}).Execute(); err != nil {
		return internalError("failed to delete topic reaction notifications", err)
	}
	return nil
}

// syncReactionsTopicForPost updates the denormalized topic_id on reactions and
// notification log rows when a post is moved to another topic.
func syncReactionsTopicForPost(txApp core.App, postID, targetTopicID string) error {
	if _, err := txApp.DB().NewQuery(
		"UPDATE " + postReactionsCollectionName + " SET topic_id = {:topic} WHERE post_id = {:post}",
	).Bind(dbx.Params{"topic": targetTopicID, "post": postID}).Execute(); err != nil {
		return internalError("failed to sync moved post reactions", err)
	}
	if _, err := txApp.DB().NewQuery(
		"UPDATE " + postReactionNotificationsCollectionName + " SET topic_id = {:topic} WHERE post_id = {:post}",
	).Bind(dbx.Params{"topic": targetTopicID, "post": postID}).Execute(); err != nil {
		return internalError("failed to sync moved post reaction notifications", err)
	}
	return nil
}

// cleanupReactionsForUser removes reactions cast by userID and their
// anti-spam notification log rows during account deletion purge.
func cleanupReactionsForUser(txApp core.App, userID string) error {
	if _, err := txApp.DB().NewQuery(
		"DELETE FROM " + postReactionsCollectionName + " WHERE user_id = {:user}",
	).Bind(dbx.Params{"user": userID}).Execute(); err != nil {
		return internalError("failed to delete user reactions", err)
	}
	if _, err := txApp.DB().NewQuery(
		"DELETE FROM " + postReactionNotificationsCollectionName + " WHERE actor_id = {:user}",
	).Bind(dbx.Params{"user": userID}).Execute(); err != nil {
		return internalError("failed to delete user reaction notifications", err)
	}
	return nil
}
