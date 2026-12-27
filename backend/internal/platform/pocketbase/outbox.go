package pocketbase

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/SiJunma/aerun/backend/internal/messaging"
)

const (
	outboxEventsCollectionName = "outbox_events"
	defaultOutboxBatchSize     = 20
)

// MailSender is the interface for dispatching emails from the outbox worker.
// It takes the whole payload rather than loose strings because the payload
// carries both bodies: the plain-text one and the HTML wrapper the shared
// email template produced. See pocketBaseMailSender for the multipart build.
type MailSender interface {
	Send(ctx context.Context, payload MailPayload) error
}

// MailPayload represents the structured data for an outbox email event.
type MailPayload struct {
	RecipientID string `json:"recipient_id"`
	TopicID     string `json:"topic_id,omitempty"`
	PostID      string `json:"post_id,omitempty"`
	ToEmail     string `json:"to_email"`
	Subject     string `json:"subject"`
	BodyText    string `json:"body_text"`
	// BodyHTML is the rendered shared-template wrapper. Empty means the event
	// predates HTML delivery or was queued by a plain-text path, and the
	// sender falls back to text-only.
	BodyHTML string `json:"body_html,omitempty"`
	// Headers are extra SMTP headers (List-Unsubscribe on campaign
	// mail). The sender passes them through to mailer.Message.
	Headers map[string]string `json:"headers,omitempty"`
	// FromAddress / ReplyTo override the forum sender for this letter
	// (campaigns may send from a separate address). Empty = forum
	// defaults.
	FromAddress string `json:"from_address,omitempty"`
	ReplyTo     string `json:"reply_to,omitempty"`
	// CampaignID links a campaign letter to its mail_campaigns row.
	CampaignID string `json:"campaign_id,omitempty"`
}

// enqueueOutboxEvent inserts a pending outbox event within a transaction.
// It is strictly idempotent: if an event with dedupeKey already exists, it is a no-op.
func enqueueOutboxEvent(txApp core.App, dedupeKey, eventType string, payload any) error {
	return enqueueOutboxEventCampaign(txApp, dedupeKey, eventType, "", payload)
}

// enqueueCampaignEvent queues one campaign letter with its campaign_id
// column set (the indexed link progress counters read).
func enqueueCampaignEvent(txApp core.App, dedupeKey, campaignID string, payload MailPayload) error {
	payload.CampaignID = campaignID
	return enqueueOutboxEventCampaign(txApp, dedupeKey, mailCampaignEventType, campaignID, payload)
}

func enqueueOutboxEventCampaign(txApp core.App, dedupeKey, eventType, campaignID string, payload any) error {
	col, err := txApp.FindCollectionByNameOrId(outboxEventsCollectionName)
	if err != nil {
		return internalError("outbox_events collection unavailable", err)
	}

	// Fast pre-check: if dedupe_key exists, skip
	existing, err := txApp.FindFirstRecordByFilter(
		outboxEventsCollectionName,
		"dedupe_key = {:key}",
		dbx.Params{"key": dedupeKey},
	)
	if err == nil && existing != nil {
		txApp.Logger().Debug("outbox event suppressed by deduplicator", "dedupe_key", dedupeKey, "event_type", eventType)
		return nil
	}

	raw, err := json.Marshal(payload)
	if err != nil {
		return internalError("failed to serialize outbox payload", err)
	}

	record := core.NewRecord(col)
	record.Set("dedupe_key", dedupeKey)
	record.Set("event_type", eventType)
	if campaignID != "" {
		record.Set("campaign_id", campaignID)
	}
	record.Set("payload", types.JSONRaw(raw))
	record.Set("status", "pending")
	record.Set("attempts", 0)
	record.Set("max_attempts", messaging.MaxOutboxAttempts)
	record.Set("last_error", "")
	record.Set("next_attempt_at", "")
	record.Set("sent_at", "")

	if err := txApp.Save(record); err != nil {
		errStr := err.Error()
		if strings.Contains(errStr, "UNIQUE constraint failed") ||
			strings.Contains(errStr, "validation_not_unique") ||
			strings.Contains(errStr, "must be unique") {
			// Idempotent duplicate key under race condition
			return nil
		}
		return internalError("failed to enqueue outbox event", err)
	}

	return nil
}

func outboxEventPayload(rec *core.Record) map[string]any {
	// Errors may quote recipients or message content. Expose operational fields only.
	return map[string]any{
		"id":              rec.Id,
		"event_type":      rec.GetString("event_type"),
		"status":          rec.GetString("status"),
		"attempts":        rec.GetInt("attempts"),
		"max_attempts":    rec.GetInt("max_attempts"),
		"next_attempt_at": rec.GetString("next_attempt_at"),
		"sent_at":         rec.GetString("sent_at"),
		"created":         rec.GetDateTime("created").String(),
		"updated":         rec.GetDateTime("updated").String(),
	}
}

// OutboxWorker coordinates background dispatch of outbox events.
type OutboxWorker struct {
	BaseDelay time.Duration
}

// NewOutboxWorker constructs an OutboxWorker with default exponential backoff parameters.
func NewOutboxWorker() *OutboxWorker {
	return &OutboxWorker{
		BaseDelay: 30 * time.Second,
	}
}

// ProcessBatch processes a single batch of pending outbox events.
// Invariant (DoD): restarting the worker never resends an already successful ('sent') event.
func (w *OutboxWorker) ProcessBatch(ctx context.Context, app core.App, sender MailSender, batchSize int) (processed int, batchErr error) {
	if batchSize <= 0 {
		batchSize = defaultOutboxBatchSize
	}

	now := time.Now().UTC()
	nowISO := now.Format(time.RFC3339)
	eligible := "status = 'pending' && (next_attempt_at = '' || next_attempt_at <= {:now})"

	// A process may have died after the provider accepted the message.
	// Stale claims are never made eligible by an automatic retry.
	if _, err := app.DB().NewQuery(`UPDATE outbox_events SET status='uncertain'
		WHERE status='sending' AND updated < {:cutoff}`).Bind(dbx.Params{
		"cutoff": now.Add(-2 * outboxDispatchTimeout).Format("2006-01-02 15:04:05.000Z"),
	}).Execute(); err != nil {
		return 0, err
	}
	if sender == nil {
		eligible += " && (event_type='push:dm' || event_type='push:notification')"
	}
	// Transactional events first, campaign letters fill the rest of
	// the batch within the hourly/daily caps (CONCEPT_MASS_MAILING.md
	// §7): a campaign can never starve verifications and password
	// resets, and the caps keep it inside the provider's daily budget.
	records, err := app.FindRecordsByFilter(
		outboxEventsCollectionName,
		eligible+" && event_type != {:campaign}",
		"created",
		batchSize,
		0,
		dbx.Params{"now": nowISO, "campaign": mailCampaignEventType},
	)
	if err != nil {
		return 0, err
	}
	if sender != nil && len(records) < batchSize {
		settings := loadForumSettings(app)
		allowance := mailingAllowance(
			settings.MailingHourlyCap,
			settings.MailingDailyCap,
			campaignSentSince(app, now.Add(-time.Hour)),
			campaignSentSince(app, now.Add(-24*time.Hour)),
			batchSize-len(records),
		)
		if allowance > 0 {
			campaignRecords, err := app.FindRecordsByFilter(
				outboxEventsCollectionName,
				eligible+" && event_type = {:campaign}",
				"created",
				allowance,
				0,
				dbx.Params{"now": nowISO, "campaign": mailCampaignEventType},
			)
			if err != nil {
				return 0, err
			}
			records = append(records, campaignRecords...)
		}
	}
	touchedCampaigns := map[string]bool{}
	defer func() {
		for campaignID := range touchedCampaigns {
			batchErr = errors.Join(batchErr, refreshCampaignStatus(app, campaignID))
		}
	}()

	for _, rec := range records {
		if ctx.Err() != nil {
			break
		}

		eventType := rec.GetString("event_type")
		isPush := eventType == "push:notification" || eventType == "push:dm"
		// Acquire the row once across workers. The attempt is committed
		// before any transport code or externally visible side effect.
		claimed := false
		err := app.RunInTransaction(func(tx core.App) error {
			fresh, err := tx.FindRecordById(outboxEventsCollectionName, rec.Id)
			if err != nil {
				return err
			}
			if fresh.GetString("status") != "pending" || fresh.GetString("next_attempt_at") > nowISO || fresh.GetInt("attempts") != rec.GetInt("attempts") {
				return nil
			}
			rec = fresh
			rec.Set("status", "sending")
			rec.Set("attempts", rec.GetInt("attempts")+1)
			claimed = true
			return tx.Save(rec)
		})
		if err != nil {
			return processed, err
		}
		if !claimed {
			continue
		}
		var payload MailPayload
		rawPayload := rec.Get("payload")
		if rawPayload != nil {
			switch p := rawPayload.(type) {
			case types.JSONRaw:
				_ = json.Unmarshal([]byte(p), &payload)
			case string:
				_ = json.Unmarshal([]byte(p), &payload)
			default:
				data, _ := json.Marshal(p)
				_ = json.Unmarshal(data, &payload)
			}
		}

		// Notification emails are re-checked at dispatch time: up to a
		// minute passes between queue and send, and the recipient's state
		// may have changed in between (Firebase parity: DM mail only while
		// offline with unread mail; topic mail only while still readable).
		var skip string
		switch eventType {
		case "email:dm_unread":
			skip = dmEmailSkipReason(app, rec)
		case "email:topic_reply":
			payload, skip = topicReplyMail(app, payload.RecipientID, payload.TopicID, payload.PostID)
		case mailCampaignEventType:
			touchedCampaigns[rec.GetString("campaign_id")] = true
			skip = campaignSkipReason(app, rec)
		}
		var sendErr error
		if skip == "" {
			sendCtx, cancel := context.WithTimeout(ctx, outboxDispatchTimeout)
			if isPush {
				sendErr = dispatchPushEvent(sendCtx, app, rec)
			} else {
				if payload.Headers == nil {
					payload.Headers = map[string]string{}
				}
				payload.Headers["Message-ID"] = "<" + rec.Id + "@outbox.aerun>"
				sendErr = sender.Send(sendCtx, payload)
			}
			cancel()
		}
		rec.Set("next_attempt_at", "")
		rec.Set("last_error", "")
		if sendErr == nil {
			rec.Set("status", "sent")
			rec.Set("sent_at", time.Now().UTC().Format(time.RFC3339))
			if skip != "" {
				rec.Set("last_error", "skipped: "+skip)
			}
		} else {
			w.failOutboxEvent(rec, sendErr)
		}
		if err := app.Save(rec); err != nil {
			// If even this write fails the durable sending claim still
			// prevents resending and will age into reconciliation.
			_, markErr := app.DB().NewQuery("UPDATE outbox_events SET status='uncertain' WHERE id={:id} AND status='sending'").Bind(dbx.Params{"id": rec.Id}).Execute()
			return processed, errors.Join(err, markErr)
		}
		processed++
	}
	return processed, nil
}

var errDeliveryUncertain = errors.New("delivery requires reconciliation")

func (w *OutboxWorker) failOutboxEvent(rec *core.Record, sendErr error) {
	attempts := rec.GetInt("attempts")
	maxAttempts := rec.GetInt("max_attempts")
	if maxAttempts <= 0 {
		maxAttempts = messaging.MaxOutboxAttempts
	}
	rec.Set("last_error", truncateStr(sendErr.Error(), 4096))
	switch {
	case errors.Is(sendErr, errDeliveryUncertain), errors.Is(sendErr, context.DeadlineExceeded), errors.Is(sendErr, context.Canceled):
		rec.Set("status", "uncertain")
	case attempts >= maxAttempts:
		rec.Set("status", "failed")
	default:
		rec.Set("status", "pending")
		delay := time.Duration(float64(w.BaseDelay) * math.Pow(2, float64(attempts-1)))
		rec.Set("next_attempt_at", time.Now().UTC().Add(delay).Format(time.RFC3339))
	}
}

// dmEmailSkipReason reports why a queued DM email must NOT be sent, or ""
// when it may go out.
//
// Firebase parity (onDmMessageCreated): no mail while the recipient is online,
// after they read the conversation, or when they disabled DM mail. A skipped
// event is retired as sent-with-reason rather than deleted, so the audit trail
// shows it was considered, not lost.
func dmEmailSkipReason(app core.App, rec *core.Record) string {
	now := time.Now()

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
	recipientID := payload.RecipientID
	conversationID := ""
	if key := rec.GetString("dedupe_key"); key != "" {
		conversationID = parseDMUnreadConversationID(key)
	}
	if recipientID == "" || conversationID == "" {
		return "unparseable dm_unread event"
	}

	// The user record is loaded first: the suppression check below reads
	// the recipient's unfocused-push preference from it.
	var user *core.Record
	if u, err := app.FindRecordById(usersCollectionName, recipientID); err == nil && u != nil {
		user = u
	}
	if shouldSuppressNotification(app, user, recipientID, now) {
		return "recipient online or recently active"
	}

	if user != nil && !dmEmailEnabled(user) {
		return "dm mail disabled"
	}

	member, err := app.FindFirstRecordByFilter(
		dmMembersCollectionName,
		"conversation_id = {:conv} && user_id = {:user}",
		dbx.Params{"conv": conversationID, "user": recipientID},
	)
	if err != nil || member == nil {
		return "not a conversation member"
	}
	conv, err := app.FindRecordById(dmConversationsCollectionName, conversationID)
	if err != nil || conv == nil {
		return "conversation gone"
	}
	if conv.GetInt("messages_count") <= member.GetInt("last_read_sequence") {
		return "already read"
	}
	return ""
}

// parseDMUnreadConversationID extracts the conversation id from a
// dm:first-unread:{conversation}:{recipient} dedupe key.
func parseDMUnreadConversationID(dedupeKey string) string {
	const prefix = "dm:first-unread:"
	rest := strings.TrimPrefix(dedupeKey, prefix)
	if rest == dedupeKey {
		return ""
	}
	idx := strings.LastIndex(rest, ":")
	if idx <= 0 {
		return ""
	}
	return rest[:idx]
}

// adminListOutboxEventsHandler returns paginated outbox events for staff visibility.
func adminListOutboxEventsHandler(e *core.RequestEvent) error {
	limit := messaging.ClampLimit(parseIntParam(e.Request.URL.Query().Get("limit"), messaging.DefaultPageLimit), messaging.DefaultPageLimit)
	status := strings.TrimSpace(e.Request.URL.Query().Get("status"))

	query := e.App.RecordQuery(outboxEventsCollectionName)

	if status != "" {
		query = query.AndWhere(dbx.HashExp{"status": status})
	}

	query = query.OrderBy("created DESC", "id DESC").Limit(int64(limit))

	records := []*core.Record{}
	if err := query.All(&records); err != nil {
		return internalError("failed to query outbox events", err)
	}

	items := make([]map[string]any, len(records))
	for i, r := range records {
		items[i] = outboxEventPayload(r)
	}

	return e.JSON(http.StatusOK, map[string]any{
		"items":      items,
		"limit":      limit,
		"request_id": requestIDFrom(e),
	})
}

// Retry definite failures. For uncertain sends require the operator to
// confirm the provider result and the exact attempt they inspected.
func adminRetryOutboxEventHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	id := e.Request.PathValue("id")
	var form struct {
		Resolution string `json:"resolution"`
		Attempt    int    `json:"attempt"`
	}
	raw, err := readBodyLimited(e, 4096)
	if err != nil {
		return err
	}
	if len(raw) > 0 && json.Unmarshal(raw, &form) != nil {
		return validationError("invalid reconciliation body")
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		rec, err := txApp.FindRecordById(outboxEventsCollectionName, id)
		if err != nil || rec == nil {
			return 0, nil, notFoundError("outbox event not found")
		}
		switch rec.GetString("status") {
		case "failed":
			if form.Resolution != "" {
				return 0, nil, conflictError("event is no longer uncertain")
			}
			rec.Set("attempts", 0)
			rec.Set("status", "pending")
		case "uncertain":
			if form.Attempt != rec.GetInt("attempts") || (form.Resolution != "delivered" && form.Resolution != "not_delivered") {
				return 0, nil, conflictError("verify provider delivery and supply attempt and resolution")
			}
			if form.Resolution == "delivered" {
				rec.Set("status", "sent")
				rec.Set("sent_at", time.Now().UTC().Format(time.RFC3339))
			} else {
				rec.Set("status", "pending")
			}
		default:
			return 0, nil, conflictError("only failed or reconciled events can be retried")
		}
		rec.Set("next_attempt_at", "")
		rec.Set("last_error", "")
		if err := txApp.Save(rec); err != nil {
			return 0, nil, internalError("failed to update outbox event", err)
		}
		if form.Resolution != "" {
			err = recordAuditLog(txApp, "outbox_reconciled", e.Auth.Id, map[string]any{
				"event_id": id, "event_type": rec.GetString("event_type"),
				"resolution": form.Resolution, "attempt": form.Attempt,
			})
		} else {
			err = recordAuditLog(txApp, "outbox_retry", e.Auth.Id, map[string]any{
				"event_id": id, "event_type": rec.GetString("event_type"),
			})
		}
		if err != nil {
			return 0, nil, internalError("failed to audit outbox decision", err)
		}
		return http.StatusOK, map[string]any{"retried": rec.GetString("status") == "pending", "event": outboxEventPayload(rec), "request_id": requestIDFrom(e)}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// parsePushPayload reads the flat JSON maybeEnqueuePushNotification stores
// in an outbox row: recipient_id, event_type, title, body, url and
// badge_count at the top level. A nested "payload" object means the writer
// double-wrapped the content — the old bug — and reads back empty here.
func parsePushPayload(raw any) (recipientID, title, body, url string, badgeCount int, err error) {
	var rawPayload any
	if raw != nil {
		switch p := raw.(type) {
		case types.JSONRaw:
			_ = json.Unmarshal([]byte(p), &rawPayload)
		case string:
			_ = json.Unmarshal([]byte(p), &rawPayload)
		default:
			data, _ := json.Marshal(p)
			_ = json.Unmarshal(data, &rawPayload)
		}
	}

	payloadMap, ok := rawPayload.(map[string]any)
	if !ok {
		return "", "", "", "", 0, fmt.Errorf("unparseable push payload")
	}

	recipientID, _ = payloadMap["recipient_id"].(string)
	title, _ = payloadMap["title"].(string)
	body, _ = payloadMap["body"].(string)
	url, _ = payloadMap["url"].(string)
	if bc, ok := payloadMap["badge_count"].(float64); ok {
		badgeCount = int(bc)
	}

	if recipientID == "" {
		return "", "", "", "", 0, fmt.Errorf("push payload missing recipient_id")
	}
	return recipientID, title, body, url, badgeCount, nil
}

// processPushEvent dispatches a queued push notification to all of the
// recipient's active subscriptions.
//
// The payload is the flat JSON maybeEnqueuePushNotification stores:
//   - recipient_id: the user to notify
//   - event_type: "push:notification" or "push:dm"
//   - title, body, url: what the device shows and where a tap leads
//   - badge_count: unread badge number, 0 when the enqueue side could not
//     compute one (then no badge value is sent at all)
func processPushEvent(app core.App, rec *core.Record) error {
	return dispatchPushEvent(context.Background(), app, rec)
}

func dispatchPushEvent(ctx context.Context, app core.App, rec *core.Record) error {
	recipientID, title, body, url, badgeCount, err := parsePushPayload(rec.Get("payload"))
	if err != nil {
		return err
	}

	reader := newNotificationReader(app, recipientID)
	if reader.id == "" {
		return nil
	}
	if rec.GetString("event_type") == "push:notification" {
		id, ok := strings.CutPrefix(rec.GetString("dedupe_key"), "push:notification:")
		if !ok || id == "" {
			return nil
		}
		n, err := app.FindRecordById(notificationsCollectionName, id)
		if err != nil || !reader.visible(n) {
			return nil
		}
	}

	// Load all active subscriptions for the recipient.
	subscriptions, err := app.FindRecordsByFilter(
		pushSubscriptionsCollectionName,
		"user_id = {:user}",
		"created",
		maxPushSubscriptions, 0,
		dbx.Params{"user": recipientID},
	)
	if err != nil {
		return fmt.Errorf("failed to load push subscriptions: %w", err)
	}

	if len(subscriptions) == 0 {
		// No subscriptions — nothing to deliver, mark as done.
		return nil
	}

	var lastErr error
	delivered := false
	for _, sub := range subscriptions {
		if err := sendPushDelivery(ctx, app, sub, title, body, url, badgeCount, rec.Id); err != nil {
			lastErr = errors.Join(lastErr, err)
		} else {
			delivered = true
		}
	}
	if delivered && lastErr != nil {
		return errors.Join(errDeliveryUncertain, lastErr)
	}

	return lastErr
}
