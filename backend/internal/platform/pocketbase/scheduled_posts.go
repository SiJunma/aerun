package pocketbase

// Scheduled (delayed) posts (markdowns/TODO_Scheduled posts concept.md).
//
// Storage model: a scheduled post is a posts row with is_draft=true AND a
// non-empty publish_at, plus scheduled_status ('pending'|'stale'|'failed')
// and scheduled_error (machine reason code). Riding on is_draft is the whole
// invisibility story: every read path in the forum — topic feed, counters,
// search-index gate, economy, analytics, user posts, the premoderation
// queue — already excludes drafts, so a scheduled post is visible to nobody
// but its author until publication, with no new predicate to keep in step.
// The plain-draft surfaces (drafts feed, topic draft slot, reject-returns-
// as-draft) discriminate on publish_at being empty.
//
// Publication is publishDraftRowTx (drafts.go) — the exact manual-publish
// transition, premoderation and economy seams included. The worker below
// only decides WHETHER a due row may publish now; it never reimplements
// HOW.
//
// Routes (registered in run.go):
//
//	POST   /api/aerun/topics/{id}/scheduled-posts — create from the composer
//	GET    /api/aerun/topics/{id}/scheduled-posts — caller's own in a topic
//	GET    /api/aerun/me/scheduled-posts          — drafts-page feed
//	POST   /api/aerun/drafts/{id}/schedule        — convert a draft
//	PATCH  /api/aerun/scheduled-posts/{id}        — edit / reschedule / unschedule
//	DELETE /api/aerun/scheduled-posts/{id}        — remove (author only)
//
// Permission: create_scheduled_posts gates creating/converting/rescheduling
// and is re-checked by the worker at publication time. Editing content,
// unscheduling back to a draft and deleting stay available without it — a
// revoked author keeps custody of their text (the concept's warning banner
// promises exactly copy/edit/delete).

import (
	"encoding/json"
	"net/http"
	"sort"
	"strings"
	"sync/atomic"
	"time"

	"github.com/SiJunma/aerun/backend/internal/auth"
	"github.com/SiJunma/aerun/backend/internal/forum"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

// scheduledGracePeriod is how late the worker may still publish a due post
// (worker interval, restarts, small delays). Beyond it the post is stale:
// NOT auto-published, flagged, author notified. Concept §5 fixes 15 minutes.
const scheduledGracePeriod = 15 * time.Minute

// scheduledWorkerSchedule: every minute, like the outbox/economy workers.
// Publication precision is therefore ±1 minute, inside the grace period.
const (
	scheduledWorkerJobID    = "__aerunScheduledPosts__"
	scheduledWorkerSchedule = "* * * * *"
	scheduledWorkerBatch    = 100
)

// scheduled_status values. ” = not scheduled (plain draft or published).
const (
	scheduledPending = "pending"
	scheduledStale   = "stale"
	scheduledFailed  = "failed"
)

// scheduled_error reason codes (wire contract with the client, which maps
// them to localized text; never render the raw code to a reader).
const (
	schedErrStale             = "stale"
	schedErrPermissionRevoked = "permission_revoked"
	schedErrTopicDeleted      = "topic_deleted"
	schedErrTopicHidden       = "topic_hidden"
	schedErrTopicLocked       = "topic_locked"
	schedErrTopicLimit        = "topic_limit"
	schedErrPostingRestricted = "posting_restricted"
	schedErrMaskForbidden     = "mask_forbidden"
	schedErrInvalidContent    = "invalid_content"
	schedErrAuthorUnavailable = "author_unavailable"
)

// isScheduledPost reports whether a post row is a scheduled post: a draft
// carrying a publication moment. The single discrimination every plain-draft
// surface uses.
func isScheduledPost(r *core.Record) bool {
	return r != nil && r.GetBool("is_draft") && !r.GetDateTime("publish_at").IsZero()
}

// topicVisibleToAuthor is the orphan test shared by the drafts and scheduled
// feeds: the topic exists, its category is viewable by the author, and it is
// not a hidden (unapproved-opener) topic the author may not see.
func topicVisibleToAuthor(app core.App, acc AccessContext, authorID string, topic *core.Record) bool {
	if topic == nil {
		return false
	}
	if !hiddenTopicGate(app, acc, authorID, topic) {
		return false
	}
	allowed, err := canViewCategory(app, acc, topic.GetString("category_id"))
	return err == nil && allowed
}

// scheduledPayload renders a scheduled row for its author: the draft payload
// (mask, rolls, settings, author fields, economy parity) plus the schedule.
func scheduledPayload(app core.App, r *core.Record, reader profileFieldReader) map[string]any {
	payload := draftPayload(app, r, reader)
	payload["is_scheduled"] = true
	payload["publish_at"] = r.GetDateTime("publish_at").Time().UTC().Format(time.RFC3339)
	payload["scheduled_status"] = r.GetString("scheduled_status")
	if reason := r.GetString("scheduled_error"); reason != "" {
		payload["scheduled_error"] = reason
	}
	return payload
}

// parsePublishAt validates a client-supplied publication moment: RFC3339,
// strictly in the future (a small clock-skew allowance would let "now"
// schedule into the grace window and publish on the next tick, which reads
// as a bug; the picker validates the same rule client-side).
func parsePublishAt(raw string, now time.Time) (types.DateTime, error) {
	t, err := time.Parse(time.RFC3339, strings.TrimSpace(raw))
	if err != nil {
		return types.DateTime{}, validationError("publish_at must be an RFC3339 timestamp")
	}
	if !t.After(now) {
		return types.DateTime{}, validationError("publish_at must be in the future")
	}
	dt, err := types.ParseDateTime(t.UTC())
	if err != nil {
		return types.DateTime{}, validationError("publish_at must be an RFC3339 timestamp")
	}
	return dt, nil
}

// requireScheduledPermission is the create/convert/reschedule gate. It is
// category-aware through categoryWriteAllowed — the same resolver the dice
// gate uses — so a category override that grants or withholds
// create_scheduled_posts for a role means the same thing on the server as
// the button's hasPermission(..., { category }) check means in the client.
// With no override it falls back to the global role right.
func requireScheduledPermission(app core.App, acc AccessContext, categoryID string) error {
	allowed, err := categoryWriteAllowed(app, acc, categoryID, auth.PermCreateScheduledPosts)
	if err != nil {
		return internalError("failed to resolve category permission", err)
	}
	if !allowed {
		return forbiddenError("you cannot schedule posts")
	}
	return nil
}

// scheduledForm is the create/edit body, mirroring the draft upsert form plus
// publish_at. Pointer fields on PATCH distinguish "absent" (keep) from
// "explicitly cleared" (publish_at: null unschedules back to a draft).
type scheduledForm struct {
	Content              *string        `json:"content"`
	CharacterID          *string        `json:"character_id"`
	PublishAt            *string        `json:"publish_at"`
	HideCharCountChip    *bool          `json:"hide_char_count_chip"`
	ExcludeFromGameCount *bool          `json:"exclude_from_game_count"`
	EconomyWidget        *widgetSpec    `json:"economy_widget"`
	Rolls                map[string]any `json:"rolls"`
}

// applyScheduledForm writes the form's present fields onto the row, running
// the same gates the draft upsert runs (mask ownership, per-post settings,
// dice allowance, widget spec validation). Topic gates live in the callers.
func applyScheduledForm(txApp core.App, acc AccessContext, authorID string, topic, post *core.Record, form scheduledForm) error {
	if form.Content != nil {
		content, err := validateDraftContent(*form.Content)
		if err != nil {
			return validationError(err.Error())
		}
		if content == "" {
			return validationError("scheduled post content must not be empty")
		}
		post.Set("content", content)
		if err := writeRolls(post, content, nil); err != nil {
			return validationError(err.Error())
		}
	}
	content := post.GetString("content")
	if !topic.GetBool("forbid_dice") {
		if err := ensureForumDiceAllowed(txApp, acc, topic.GetString("category_id"), content); err != nil {
			return err
		}
	} else if forum.HasDiceTags(content) && !loadForumSettings(txApp).EnableDice {
		return forbiddenError("dice rolls are disabled on this forum")
	}
	if form.CharacterID != nil {
		// The mask is frozen into the row at schedule time (concept §2):
		// publication promotes the row verbatim, so whatever identity is
		// stored here is the identity the post appears under, however the
		// composer's selection moves in between.
		var characterID string
		if strings.TrimSpace(*form.CharacterID) != "" {
			resolved, err := resolveAuthorCharacter(txApp, authorID, *form.CharacterID)
			if err != nil {
				return err
			}
			characterID = resolved
		}
		post.Set("author_character_id", characterID)
	}
	if topic.GetBool("forbid_mask_posts") && post.GetString("author_character_id") != "" {
		return forbiddenError("mask posts are forbidden in this topic")
	}
	hideChip := post.GetBool("hide_char_count_chip")
	if form.HideCharCountChip != nil {
		hideChip = *form.HideCharCountChip
	}
	excludeGame := post.GetBool("exclude_from_game_count")
	if form.ExcludeFromGameCount != nil {
		excludeGame = *form.ExcludeFromGameCount
	}
	if (hideChip || excludeGame) && !canEditPostSettings(acc) {
		return forbiddenError("you cannot change post settings")
	}
	if excludeGame && !topic.GetBool("is_game_topic") {
		return validationError("post can only be excluded from the game count in a game topic")
	}
	post.Set("hide_char_count_chip", hideChip)
	post.Set("exclude_from_game_count", excludeGame)
	if form.EconomyWidget != nil {
		if err := validateWidgetSpec(form.EconomyWidget); err != nil {
			return err
		}
		specJSON, _ := json.Marshal(form.EconomyWidget)
		post.Set("economy_widget_spec", specJSON)
	}
	return nil
}

// scheduledTopicGates runs the write gates shared by create/convert: the
// topic must exist, be visible to the author, writable in its category, open
// to this author, unlocked (close_topics bypasses, as everywhere) and below
// the post limit. The worker re-checks all of it at publication time; these
// early checks exist so scheduling into a dead end fails at schedule time,
// not silently at publish time.
func scheduledTopicGates(txApp core.App, acc AccessContext, authorID string, topic *core.Record) error {
	if !hiddenTopicGate(txApp, acc, authorID, topic) {
		return notFoundError("topic not found")
	}
	allowed, err := categoryWriteAllowed(txApp, acc, topic.GetString("category_id"), auth.PermPostReply)
	if err != nil {
		return internalError("failed to resolve category permission", err)
	}
	if !allowed {
		return forbiddenError("you cannot write in this category")
	}
	if !canPostInTopic(acc, topic, authorID) {
		return forbiddenError("posting in this topic is restricted")
	}
	if topic.GetBool("locked") && !auth.Has(acc.Permissions, auth.PermCloseTopics) {
		return conflictError("topic is locked")
	}
	existing, err := countPublishedPosts(txApp, topic.Id)
	if err != nil {
		return internalError("failed to count topic posts", err)
	}
	if existing >= effectiveMaxPostsPerTopic(txApp) {
		return conflictError("topic has reached the maximum post limit")
	}
	return nil
}

// createScheduledPostHandler schedules a new reply from the composer.
func createScheduledPostHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	topicID := e.Request.PathValue("id")
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return err
	}
	var form scheduledForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	if form.Content == nil || form.PublishAt == nil {
		return validationError("content and publish_at are required")
	}
	publishAt, err := parsePublishAt(*form.PublishAt, time.Now())
	if err != nil {
		return err
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		acc := AccessFrom(e)
		topic, err := txApp.FindRecordById(topicsCollectionName, topicID)
		if err != nil || topic == nil {
			return 0, nil, notFoundError("topic not found")
		}
		if err := requireScheduledPermission(txApp, acc, topic.GetString("category_id")); err != nil {
			return 0, nil, err
		}
		if err := scheduledTopicGates(txApp, acc, e.Auth.Id, topic); err != nil {
			return 0, nil, err
		}
		if err := validateTopicReplyBounds(txApp, acc, topic, strings.TrimSpace(*form.Content)); err != nil {
			return 0, nil, err
		}
		postsCol, err := txApp.FindCollectionByNameOrId(postsCollectionName)
		if err != nil {
			return 0, nil, internalError("posts collection unavailable", err)
		}
		post := core.NewRecord(postsCol)
		post.Set("topic_id", topicID)
		setAccountAuthorRef(post, e.Auth.Id)
		post.Set("is_draft", true)
		post.Set("publish_at", publishAt)
		post.Set("scheduled_status", scheduledPending)
		post.Set("scheduled_error", "")
		if err := applyScheduledForm(txApp, acc, e.Auth.Id, topic, post, form); err != nil {
			return 0, nil, err
		}
		if err := txApp.Save(post); err != nil {
			return 0, nil, internalError("failed to schedule post", err)
		}
		return http.StatusCreated, map[string]any{
			"scheduled_post": scheduledPayload(txApp, post, readerFromAccess(acc, true)),
			"forum_timezone": loadEconomySettings(txApp).ForumTimezone,
			"request_id":     requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// scheduleDraftHandler converts the caller's plain draft into a scheduled
// post (concept §2: submitting a draft edit with a chosen time). The draft
// row itself becomes the scheduled row — content, mask, rolls, settings and
// widget spec ride along verbatim.
func scheduleDraftHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	id := e.Request.PathValue("id")
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return err
	}
	var form struct {
		PublishAt string `json:"publish_at"`
		// Optional final edit travelling with the conversion (the draft edit
		// form submits its content/mask together with the chosen time).
		Content     *string `json:"content"`
		CharacterID *string `json:"character_id"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	publishAt, err := parsePublishAt(form.PublishAt, time.Now())
	if err != nil {
		return err
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		acc := AccessFrom(e)
		post, err := txApp.FindRecordById(postsCollectionName, id)
		if err != nil || post == nil || !post.GetBool("is_draft") || isScheduledPost(post) {
			return 0, nil, notFoundError("draft not found")
		}
		if post.GetString("author_id") != e.Auth.Id {
			return 0, nil, forbiddenError("only the author may schedule a draft")
		}
		topic, err := txApp.FindRecordById(topicsCollectionName, post.GetString("topic_id"))
		if err != nil || topic == nil {
			return 0, nil, conflictError("draft is orphaned: its topic no longer exists")
		}
		if err := requireScheduledPermission(txApp, acc, topic.GetString("category_id")); err != nil {
			return 0, nil, err
		}
		if err := scheduledTopicGates(txApp, acc, e.Auth.Id, topic); err != nil {
			return 0, nil, err
		}
		if form.Content != nil || form.CharacterID != nil {
			if err := applyScheduledForm(txApp, acc, e.Auth.Id, topic, post, scheduledForm{
				Content: form.Content, CharacterID: form.CharacterID,
			}); err != nil {
				return 0, nil, err
			}
		}
		if strings.TrimSpace(post.GetString("content")) == "" {
			return 0, nil, validationError("scheduled post content must not be empty")
		}
		if err := validateTopicReplyBounds(txApp, acc, topic, post.GetString("content")); err != nil {
			return 0, nil, err
		}
		// The rejection receipt belongs to the draft return, not to the
		// scheduled life (same clearing the draft upsert does on re-save).
		post.Set("moderation_reason", "")
		post.Set("moderated_by", "")
		post.Set("moderated_at", types.DateTime{})
		post.Set("publish_at", publishAt)
		post.Set("scheduled_status", scheduledPending)
		post.Set("scheduled_error", "")
		if err := txApp.Save(post); err != nil {
			return 0, nil, internalError("failed to schedule draft", err)
		}
		return http.StatusOK, map[string]any{
			"scheduled_post": scheduledPayload(txApp, post, readerFromAccess(acc, true)),
			"forum_timezone": loadEconomySettings(txApp).ForumTimezone,
			"request_id":     requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// updateScheduledPostHandler edits a scheduled post: content/mask/settings,
// reschedule (publish_at present — permission required, resets a stale/failed
// flag back to pending), or unschedule (publish_at explicitly null — becomes
// the plain draft, refused when the draft slot is already taken).
func updateScheduledPostHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	id := e.Request.PathValue("id")
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return err
	}
	// publish_at needs three states (absent / null / value), which a plain
	// *string cannot express: decode the raw map for that one key.
	var form scheduledForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	var rawMap map[string]json.RawMessage
	_ = json.Unmarshal(raw, &rawMap)
	publishAtRaw, publishAtPresent := rawMap["publish_at"]
	unschedule := publishAtPresent && string(publishAtRaw) == "null"
	var publishAt types.DateTime
	if publishAtPresent && !unschedule {
		if form.PublishAt == nil {
			return validationError("publish_at must be an RFC3339 timestamp")
		}
		parsed, perr := parsePublishAt(*form.PublishAt, time.Now())
		if perr != nil {
			return perr
		}
		publishAt = parsed
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		acc := AccessFrom(e)
		post, err := txApp.FindRecordById(postsCollectionName, id)
		if err != nil || post == nil || !isScheduledPost(post) {
			return 0, nil, notFoundError("scheduled post not found")
		}
		if post.GetString("author_id") != e.Auth.Id {
			return 0, nil, forbiddenError("only the author may edit a scheduled post")
		}
		topic, err := txApp.FindRecordById(topicsCollectionName, post.GetString("topic_id"))
		if err != nil || topic == nil {
			// Orphan: content edits and deletion stay possible (custody of
			// the text), rescheduling into a dead topic does not.
			if publishAtPresent && !unschedule {
				return 0, nil, conflictError("scheduled post is orphaned: its topic no longer exists")
			}
			topic = nil
		}
		if publishAtPresent && !unschedule {
			// topic is non-nil here: the orphan arm above already refused
			// a reschedule into a missing topic. A topic that still exists
			// but is hidden from the author refuses the same way — custody
			// edits stay possible, re-arming into a dead end does not.
			if !topicVisibleToAuthor(txApp, acc, e.Auth.Id, topic) {
				return 0, nil, conflictError("scheduled post is orphaned: its topic is hidden")
			}
			if err := requireScheduledPermission(txApp, acc, topic.GetString("category_id")); err != nil {
				return 0, nil, err
			}
		}
		if topic != nil {
			if err := applyScheduledForm(txApp, acc, e.Auth.Id, topic, post, form); err != nil {
				return 0, nil, err
			}
		} else if form.Content != nil {
			content, verr := validateDraftContent(*form.Content)
			if verr != nil {
				return 0, nil, validationError(verr.Error())
			}
			post.Set("content", content)
		}
		switch {
		case unschedule:
			existing, _ := txApp.FindFirstRecordByFilter(
				postsCollectionName,
				"topic_id = {:topic} && author_id = {:author} && is_draft = true && (publish_at = '' || publish_at = null)",
				dbx.Params{"topic": post.GetString("topic_id"), "author": e.Auth.Id},
			)
			if existing != nil && existing.Id != post.Id {
				return 0, nil, conflictError("a draft already exists in this topic")
			}
			post.Set("publish_at", types.DateTime{})
			post.Set("scheduled_status", "")
			post.Set("scheduled_error", "")
		case publishAtPresent:
			post.Set("publish_at", publishAt)
			post.Set("scheduled_status", scheduledPending)
			post.Set("scheduled_error", "")
		default:
			// A plain content edit of a flagged row does not clear the flag:
			// only choosing a new time re-arms publication.
		}
		if err := txApp.Save(post); err != nil {
			return 0, nil, internalError("failed to update scheduled post", err)
		}
		payload := scheduledPayload(txApp, post, readerFromAccess(acc, true))
		if unschedule {
			payload = draftPayload(txApp, post, readerFromAccess(acc, true))
		}
		return http.StatusOK, map[string]any{
			"scheduled_post": payload,
			"unscheduled":    unschedule,
			"forum_timezone": loadEconomySettings(txApp).ForumTimezone,
			"request_id":     requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// deleteScheduledPostHandler hard-deletes a scheduled post. Author only, no
// permission gate (same custody rule as draft deletion).
func deleteScheduledPostHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	id := e.Request.PathValue("id")
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		post, err := txApp.FindRecordById(postsCollectionName, id)
		if err != nil || post == nil || !isScheduledPost(post) {
			return 0, nil, notFoundError("scheduled post not found")
		}
		if post.GetString("author_id") != e.Auth.Id {
			return 0, nil, forbiddenError("only the author may delete a scheduled post")
		}
		if err := txApp.Delete(post); err != nil {
			return 0, nil, internalError("failed to delete scheduled post", err)
		}
		return http.StatusOK, map[string]any{
			"deleted":    true,
			"id":         id,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// scheduledFeedItem decorates one scheduled row with its topic facts for the
// feeds: title/category when alive, orphan flag, locked/limit warnings.
func scheduledFeedItem(app core.App, acc AccessContext, authorID string, r *core.Record, authorFields map[string]map[string]any, limit int, limitCache map[string]bool) map[string]any {
	payload := draftPayloadWithFields(r, authorFields)
	payload["is_scheduled"] = true
	payload["publish_at"] = r.GetDateTime("publish_at").Time().UTC().Format(time.RFC3339)
	payload["scheduled_status"] = r.GetString("scheduled_status")
	if reason := r.GetString("scheduled_error"); reason != "" {
		payload["scheduled_error"] = reason
	}
	payload["orphan"] = true
	topic, err := app.FindRecordById(topicsCollectionName, r.GetString("topic_id"))
	if err == nil && topic != nil && topicVisibleToAuthor(app, acc, authorID, topic) {
		payload["orphan"] = false
		payload["topic_title"] = topic.GetString("title")
		payload["category_id"] = topic.GetString("category_id")
		payload["topic_locked"] = topic.GetBool("locked")
		reached, cached := limitCache[topic.Id]
		if !cached {
			if n, cerr := countPublishedPosts(app, topic.Id); cerr == nil {
				reached = n >= limit
			}
			limitCache[topic.Id] = reached
		}
		payload["topic_limit_reached"] = reached
	}
	return payload
}

// listMyScheduledPostsHandler is the drafts page's Scheduled tab feed:
// orphans/flagged first is over-engineering here — soonest publication
// first, which is the order the author reasons in.
func listMyScheduledPostsHandler(e *core.RequestEvent) error {
	if e.Auth == nil {
		return forbiddenError("authentication is required to view scheduled posts")
	}
	records, err := e.App.FindAllRecords(
		postsCollectionName,
		dbx.HashExp{"author_id": e.Auth.Id, "is_draft": true},
	)
	if err != nil {
		return internalError("failed to query scheduled posts", err)
	}
	acc := AccessFrom(e)
	authorFields := authorCustomFieldsForReader(e.App, e.Auth.Id, readerFromAccess(acc, true))
	limit := effectiveMaxPostsPerTopic(e.App)
	limitCache := map[string]bool{}
	items := make([]map[string]any, 0, len(records))
	for _, r := range records {
		if !isScheduledPost(r) {
			continue
		}
		items = append(items, scheduledFeedItem(e.App, acc, e.Auth.Id, r, authorFields, limit, limitCache))
	}
	sort.Slice(items, func(i, j int) bool {
		a, _ := items[i]["publish_at"].(string)
		b, _ := items[j]["publish_at"].(string)
		if a != b {
			return a < b
		}
		ai, _ := items[i]["id"].(string)
		bj, _ := items[j]["id"].(string)
		return ai < bj
	})
	return e.JSON(http.StatusOK, map[string]any{
		"items":          items,
		"can_schedule":   auth.Has(acc.Permissions, auth.PermCreateScheduledPosts),
		"forum_timezone": loadEconomySettings(e.App).ForumTimezone,
		"request_id":     requestIDFrom(e),
	})
}

// listTopicScheduledPostsHandler returns the caller's scheduled posts in one
// topic (the topic-page spoiler). Author-scoped by construction.
func listTopicScheduledPostsHandler(e *core.RequestEvent) error {
	if e.Auth == nil {
		return e.JSON(http.StatusOK, map[string]any{
			"items":          []map[string]any{},
			"forum_timezone": loadEconomySettings(e.App).ForumTimezone,
			"request_id":     requestIDFrom(e),
		})
	}
	topicID := e.Request.PathValue("id")
	records, err := e.App.FindAllRecords(
		postsCollectionName,
		dbx.HashExp{"author_id": e.Auth.Id, "topic_id": topicID, "is_draft": true},
	)
	if err != nil {
		return internalError("failed to query scheduled posts", err)
	}
	acc := AccessFrom(e)
	items := make([]map[string]any, 0, len(records))
	for _, r := range records {
		if !isScheduledPost(r) {
			continue
		}
		items = append(items, scheduledPayload(e.App, r, readerFromAccess(acc, true)))
	}
	sort.Slice(items, func(i, j int) bool {
		a, _ := items[i]["publish_at"].(string)
		b, _ := items[j]["publish_at"].(string)
		if a != b {
			return a < b
		}
		ai, _ := items[i]["id"].(string)
		bj, _ := items[j]["id"].(string)
		return ai < bj
	})
	return e.JSON(http.StatusOK, map[string]any{
		"items":          items,
		"can_schedule":   auth.Has(acc.Permissions, auth.PermCreateScheduledPosts),
		"forum_timezone": loadEconomySettings(e.App).ForumTimezone,
		"request_id":     requestIDFrom(e),
	})
}

// ── Worker ────────────────────────────────────────────────────────────────

var scheduledWorkerInFlight atomic.Bool

// registerScheduledPostsCron schedules the publication worker. Registered
// from OnServe like the other workers (PocketBase starts its scheduler
// after, at priority 999).
func registerScheduledPostsCron(app core.App) error {
	return app.Cron().Add(scheduledWorkerJobID, scheduledWorkerSchedule, func() {
		publishDueScheduledPosts(app, time.Now())
	})
}

// publishDueScheduledPosts runs one worker tick: every pending row whose
// publish_at has arrived is published (inside the grace period) or flagged
// stale/failed with the author notified. Returns how many rows were
// settled. Each row settles in its OWN transaction: one poisoned row cannot
// roll back its neighbours, and the claim is the transaction itself — the
// row is re-read inside it and must still be pending+due, so a double tick
// (or a restart replaying the tick) finds nothing left to publish twice.
// Restart safety is the same property: state lives on the row, not in the
// process.
func publishDueScheduledPosts(app core.App, now time.Time) int {
	if !scheduledWorkerInFlight.CompareAndSwap(false, true) {
		app.Logger().Warn("scheduled posts tick skipped: previous batch still running")
		return 0
	}
	defer scheduledWorkerInFlight.Store(false)

	due, err := app.FindRecordsByFilter(
		postsCollectionName,
		"is_draft = true && scheduled_status = {:status} && publish_at <= {:now}",
		"publish_at", scheduledWorkerBatch, 0,
		dbx.Params{"status": scheduledPending, "now": now.UTC().Format("2006-01-02 15:04:05.000Z")},
	)
	if err != nil {
		app.Logger().Error("scheduled posts: due query failed", "error", err)
		return 0
	}
	settled := 0
	for _, rec := range due {
		if err := settleScheduledPost(app, rec.Id, now); err != nil {
			// Internal failure: the transaction rolled back, the row is
			// still pending and the next tick retries it (inside grace;
			// beyond grace it settles as stale, which is the honest end).
			app.Logger().Error("scheduled posts: settle failed",
				"error", err, "post_id", rec.Id)
			continue
		}
		settled++
	}
	return settled
}

// settleScheduledPost settles one due row in its own transaction.
func settleScheduledPost(app core.App, postID string, now time.Time) error {
	return app.RunInTransaction(func(txApp core.App) error {
		post, err := txApp.FindRecordById(postsCollectionName, postID)
		if err != nil || post == nil {
			return nil // deleted between query and claim: nothing to settle
		}
		// The claim: still scheduled, still pending, still due. A racing
		// tick, a manual unschedule or an edit that moved the time all
		// land here as "not mine anymore".
		if !isScheduledPost(post) || post.GetString("scheduled_status") != scheduledPending {
			return nil
		}
		publishAt := post.GetDateTime("publish_at").Time()
		if publishAt.After(now) {
			return nil
		}
		authorID := post.GetString("author_id")

		// Beyond the grace period the post is stale and is NOT published,
		// however healthy everything else looks (concept §5).
		if now.Sub(publishAt) > scheduledGracePeriod {
			return flagScheduledPost(txApp, post, scheduledStale, schedErrStale)
		}

		author, err := txApp.FindRecordById(usersCollectionName, authorID)
		if err != nil || author == nil || isUserDeleted(author) {
			return flagScheduledPost(txApp, post, scheduledFailed, schedErrAuthorUnavailable)
		}
		acc := accessForUser(txApp, author)
		topic, err := txApp.FindRecordById(topicsCollectionName, post.GetString("topic_id"))
		if err != nil || topic == nil {
			return flagScheduledPost(txApp, post, scheduledFailed, schedErrTopicDeleted)
		}
		if !topicVisibleToAuthor(txApp, acc, authorID, topic) {
			return flagScheduledPost(txApp, post, scheduledFailed, schedErrTopicHidden)
		}
		// The permission is re-checked NOW, not at schedule time: revoking
		// create_scheduled_posts stops already-scheduled posts (concept §1).
		// Category-aware, like the create gate: a category override that
		// withholds the right from the author's role also stops publication.
		canSchedule, err := categoryWriteAllowed(txApp, acc, topic.GetString("category_id"), auth.PermCreateScheduledPosts)
		if err != nil {
			return err
		}
		if !canSchedule {
			return flagScheduledPost(txApp, post, scheduledFailed, schedErrPermissionRevoked)
		}
		if topic.GetBool("locked") && !auth.Has(acc.Permissions, auth.PermCloseTopics) {
			return flagScheduledPost(txApp, post, scheduledFailed, schedErrTopicLocked)
		}
		existing, err := countPublishedPosts(txApp, topic.Id)
		if err != nil {
			return err
		}
		if existing >= effectiveMaxPostsPerTopic(txApp) {
			return flagScheduledPost(txApp, post, scheduledFailed, schedErrTopicLimit)
		}
		allowed, err := categoryWriteAllowed(txApp, acc, topic.GetString("category_id"), auth.PermPostReply)
		if err != nil {
			return err
		}
		if !allowed || !canPostInTopic(acc, topic, authorID) {
			return flagScheduledPost(txApp, post, scheduledFailed, schedErrPostingRestricted)
		}
		if topic.GetBool("forbid_mask_posts") && post.GetString("author_character_id") != "" {
			return flagScheduledPost(txApp, post, scheduledFailed, schedErrMaskForbidden)
		}
		if err := validateTopicReplyBounds(txApp, acc, topic, post.GetString("content")); err != nil {
			return flagScheduledPost(txApp, post, scheduledFailed, schedErrInvalidContent)
		}

		// All pre-checks passed; publish through the one manual-publish
		// transition. Its own gates re-run inside — a failure there after
		// the pre-checks is a race or an internal error, so it rolls back
		// and retries next tick rather than flagging the author.
		publishedTopic, pending, err := publishDraftRowTx(txApp, acc, authorID, post)
		if err != nil {
			return err
		}
		notifyScheduledPublished(txApp, authorID, post, publishedTopic, pending)
		return nil
	})
}

// flagScheduledPost marks a row stale/failed (terminal until the author
// edits/reschedules it) and notifies the author with the reason. The row
// stays scheduled and visible in the author's lists, highlighted by status.
func flagScheduledPost(txApp core.App, post *core.Record, status, reason string) error {
	post.Set("scheduled_status", status)
	post.Set("scheduled_error", reason)
	if err := txApp.Save(post); err != nil {
		return err
	}
	authorID := post.GetString("author_id")
	if authorID == "" {
		return nil
	}
	topicTitle := ""
	if topic, err := txApp.FindRecordById(topicsCollectionName, post.GetString("topic_id")); err == nil && topic != nil {
		topicTitle = topic.GetString("title")
	}
	payload := map[string]any{
		"topic_id":          post.GetString("topic_id"),
		"topic_title":       topicTitle,
		"scheduled_post_id": post.Id,
		"reason":            reason,
	}
	_, _ = createNotification(txApp, authorID, authorID, "scheduled_post_failed",
		"Your scheduled post could not be published in: "+topicTitle, payload)
	return nil
}

// notifyScheduledPublished tells the author their scheduled post went out,
// with the post link in the payload. Born pending (premoderation) is its own
// payload flag: the post exists but waits for a moderator, and the client
// wording must not claim it is already visible.
func notifyScheduledPublished(txApp core.App, authorID string, post, topic *core.Record, pending bool) {
	payload := map[string]any{
		"topic_id":    topic.Id,
		"topic_title": topic.GetString("title"),
		"post_id":     post.Id,
		"pending":     pending,
	}
	_, _ = createNotification(txApp, authorID, authorID, "scheduled_post_published",
		"Your scheduled post was published in: "+topic.GetString("title"), payload)
}
