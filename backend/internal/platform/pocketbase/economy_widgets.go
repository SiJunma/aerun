package pocketbase

// Economy widgets (CONCEPT_ECONOMY.md §5, phase 2): a widget is a separate
// entity bound to a post. Kinds: transfer offer (hold-backed), named
// payment request, public collection, accrual request, ticket raffle.
// Plus redeem codes (§15.8 п.6).
//
// Invariants carried from phase 1: every money movement is a ledger leg
// inside the caller's runCommand transaction; an offer's funds sit in a
// hold from creation until settle/release/expire, so the same coins can
// never be promised twice; a raffle slot is taken atomically by the
// UNIQUE(widget, slot) index — one prize, drawn once, no return.

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math/big"
	"net/http"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
	"github.com/SiJunma/aerun/backend/internal/economy"
)

const (
	economyWidgetsCollection   = "economy_widgets"
	economyDonationsCollection = "economy_widget_donations"
	economyTicketsCollection   = "economy_raffle_tickets"
	economyRedeemCollection    = "economy_redeem_codes"

	economyWidgetOffer    = "offer"
	economyWidgetRequest  = "request"
	economyWidgetDonation = "donation"
	economyWidgetAccrual  = "accrual"
	economyWidgetRaffle   = "raffle"

	economyRafflePrizeCurrency = "currency"
	economyRafflePrizeItem     = "item"
	economyRafflePrizeAward    = "award"
	economyRafflePrizeEmpty    = "empty"

	defaultOfferExpiryDays = 7
)

// widgetSpec is the validated payload a post/draft carries. The same
// shape is stored on the draft (posts.economy_widget_spec) and copied
// into economy_widgets.spec at activation.
type widgetSpec struct {
	Kind        string `json:"kind"`
	Amount      int    `json:"amount"`
	RecipientID string `json:"recipient_id"`
	GoalAmount  int    `json:"goal_amount"`
	FixedAmount int    `json:"fixed_amount"`
	ExpiryDays  int    `json:"expiry_days"`
	Caption     string `json:"caption"`
	Reason      string `json:"reason"`
	// Raffle (§5.1)
	Pool             []rafflePrizeSpec `json:"pool"`
	PullsPerUser     int               `json:"pulls_per_user"`
	TicketPrice      int               `json:"ticket_price"`
	StartsAt         string            `json:"starts_at"`
	EndsAt           string            `json:"ends_at"`
	MinPosts         int               `json:"min_posts"`
	RegisteredBefore string            `json:"registered_before"`
	RequiredRole     string            `json:"required_role"`
	PublicResults    bool              `json:"public_results"`
}

type rafflePrizeSpec struct {
	Kind    string `json:"kind"`
	Amount  int    `json:"amount"`
	ItemID  string `json:"item_id"`
	AwardID string `json:"award_id"`
	Count   int    `json:"count"`
}

func decodeWidgetSpec(raw any) (*widgetSpec, error) {
	if raw == nil {
		return nil, nil
	}
	var bytes []byte
	switch v := raw.(type) {
	case string:
		bytes = []byte(v)
	case []byte:
		bytes = v
	case map[string]any:
		b, err := json.Marshal(v)
		if err != nil {
			return nil, err
		}
		bytes = b
	default:
		b, err := json.Marshal(v)
		if err != nil {
			return nil, err
		}
		bytes = b
	}
	if len(bytes) == 0 || string(bytes) == "null" {
		return nil, nil
	}
	var spec widgetSpec
	if err := json.Unmarshal(bytes, &spec); err != nil {
		return nil, err
	}
	return &spec, nil
}

// validateWidgetSpec checks a spec against the kind contract. Amounts are
// whole and positive per kind; a raffle pool must be non-empty with at
// least one unit in total.
func validateWidgetSpec(spec *widgetSpec) error {
	if spec == nil {
		return validationError("widget specification is required")
	}
	switch spec.Kind {
	case economyWidgetOffer, economyWidgetRequest, economyWidgetAccrual:
		if err := economy.ValidateAmount(spec.Amount); err != nil {
			return validationError(err.Error())
		}
		if spec.Kind != economyWidgetAccrual && strings.TrimSpace(spec.RecipientID) == "" {
			return validationError("recipient_id is required")
		}
	case economyWidgetDonation:
		if spec.FixedAmount < 0 || spec.GoalAmount < 0 {
			return validationError("donation amounts must not be negative")
		}
		if spec.FixedAmount == 0 && spec.GoalAmount == 0 {
			// free amount, no goal — the plain open collection
		}
	case economyWidgetRaffle:
		total := 0
		for _, prize := range spec.Pool {
			if prize.Count < 1 {
				return validationError("raffle pool entries need a positive count")
			}
			switch prize.Kind {
			case economyRafflePrizeCurrency:
				if err := economy.ValidateAmount(prize.Amount); err != nil {
					return validationError(err.Error())
				}
			case economyRafflePrizeItem:
				if strings.TrimSpace(prize.ItemID) == "" {
					return validationError("raffle item prize needs item_id")
				}
			case economyRafflePrizeAward:
				if strings.TrimSpace(prize.AwardID) == "" {
					return validationError("raffle award prize needs award_id")
				}
			case economyRafflePrizeEmpty:
			default:
				return validationError("unknown raffle prize kind")
			}
			total += prize.Count
		}
		if total < 1 {
			return validationError("raffle pool must not be empty")
		}
		if spec.TicketPrice < 0 {
			return validationError("ticket price must not be negative")
		}
	default:
		return validationError("unknown widget kind")
	}
	if spec.Caption != "" && len([]rune(spec.Caption)) > 512 {
		return validationError("caption is too long")
	}
	return nil
}

// validateWidgetSystems is the creation gate per system. Non-raffle
// widgets are currency movements: economy + transfers, as before. A
// raffle is cross-system: a currency prize or a paid ticket needs the
// economy, an item/award prize needs rewards, and a pool leg whose
// system is off REJECTS creation outright — the pool is never silently
// cut down to the legs that happen to be enabled. The same check
// guards the pull of a raffle created before a toggle went off: the
// pull is refused BEFORE a slot or the ticket price is consumed, so
// nobody pays for a draw whose prize cannot be paid; the raffle
// simply freezes until the system returns.
func validateWidgetSystems(settings economySettings, spec *widgetSpec) error {
	if spec.Kind != economyWidgetRaffle {
		if !settings.Enabled {
			return economyFeatureOff()
		}
		if !settings.EnableTransfers {
			return forbiddenError("transfers are disabled")
		}
		return nil
	}
	if spec.TicketPrice > 0 && !settings.Enabled {
		return economyFeatureOff()
	}
	for _, prize := range spec.Pool {
		switch prize.Kind {
		case economyRafflePrizeCurrency:
			if !settings.Enabled {
				return economyFeatureOff()
			}
		case economyRafflePrizeItem, economyRafflePrizeAward:
			if !settings.RewardsEnabled {
				return rewardsFeatureOff()
			}
		}
	}
	return nil
}

// activateWidgetSpec creates the widget row for a published post inside
// the caller's transaction. For transfer offers it ALSO places the hold
// and writes the pending ledger row: publication failure rolls all of it
// back together (§5: "публикация упала — транзакций нет"). Amount and
// recipient of an active widget are immutable (§5.1 rules).
func activateWidgetSpec(txApp core.App, settings economySettings, post *core.Record, spec *widgetSpec, creatorID string) (*core.Record, error) {
	if spec == nil {
		return nil, nil
	}
	if err := validateWidgetSpec(spec); err != nil {
		return nil, err
	}
	if err := validateWidgetSystems(settings, spec); err != nil {
		return nil, err
	}
	col, err := txApp.FindCollectionByNameOrId(economyWidgetsCollection)
	if err != nil {
		return nil, internalError("economy_widgets collection unavailable", err)
	}
	row := core.NewRecord(col)
	row.Set("kind", spec.Kind)
	row.Set("status", economyLedgerStatusPending)
	row.Set("post_id", post.Id)
	row.Set("topic_id", post.GetString("topic_id"))
	row.Set("creator_id", creatorID)
	row.Set("recipient_id", strings.TrimSpace(spec.RecipientID))
	row.Set("amount", spec.Amount)
	row.Set("goal_amount", spec.GoalAmount)
	row.Set("caption", strings.TrimSpace(spec.Caption))
	specJSON, _ := json.Marshal(spec)
	row.Set("spec", specJSON)

	now := time.Now()
	isDirectWidget := spec.Kind == economyWidgetOffer || spec.Kind == economyWidgetRaffle

	if spec.Kind == economyWidgetOffer {
		// Limits (§3): per-transfer ceiling and the sender's daily budget.
		if settings.MaxTransferAmount > 0 && spec.Amount > settings.MaxTransferAmount {
			return nil, validationError("amount exceeds the configured transfer limit")
		}
		if err := checkDailyTransferLimit(txApp, settings, creatorID, spec.Amount); err != nil {
			return nil, err
		}
		wallet, err := txApp.FindRecordById(usersCollectionName, creatorID)
		if err != nil || wallet == nil {
			return nil, internalError("creator wallet not found", err)
		}
		available, err := availableBalance(txApp, creatorID, wallet.GetInt("economy_balance"))
		if err != nil {
			return nil, err
		}
		if !economy.CanAfford(available, spec.Amount) {
			return nil, conflictError("insufficient available balance")
		}
		expiryDays := spec.ExpiryDays
		if expiryDays <= 0 {
			expiryDays = defaultOfferExpiryDays
		}
		expiresAt := now.AddDate(0, 0, expiryDays)
		hold, err := createHold(txApp, creatorID, spec.Amount, economySourceTransfer, post.Id, expiresAt)
		if err != nil {
			return nil, err
		}
		row.Set("hold_id", hold.Id)
		row.Set("expires_at", expiresAt)
		// The pending leg: money is reserved, not moved. Written as a
		// ledger row so the journal shows the promise (§4 statuses).
		pending, err := applyLedgerLeg(txApp, ledgerLeg{
			Type:        "transfer_offer",
			InitiatorID: creatorID,
			SenderID:    creatorID,
			RecipientID: strings.TrimSpace(spec.RecipientID),
			WalletID:    creatorID,
			Amount:      0,
			Source:      economySourceTransfer,
			SourceID:    post.Id,
			Reason:      strings.TrimSpace(spec.Caption),
			Status:      economyLedgerStatusPending,
			ExpiresAt:   expiresAt,
			HoldID:      hold.Id,
		})
		if err != nil {
			return nil, err
		}
		row.Set("ledger_id", pending.Id)
	}
	if spec.Kind == economyWidgetRequest {
		row.Set("status", economyLedgerStatusPending)
		if spec.ExpiryDays > 0 {
			row.Set("expires_at", now.AddDate(0, 0, spec.ExpiryDays))
		}
	}
	if spec.Kind == economyWidgetAccrual {
		row.Set("status", economyLedgerStatusPending)
	}
	if isDirectWidget && spec.Kind == economyWidgetRaffle {
		row.Set("recipient_id", "")
	}

	if err := txApp.Save(row); err != nil {
		return nil, internalError("failed to create economy widget", err)
	}
	return row, nil
}

// checkDailyTransferLimit enforces the §3 daily outgoing cap: today's
// completed+pending offers and accepted transfers from this sender.
func checkDailyTransferLimit(txApp core.App, settings economySettings, senderID string, amount int) error {
	if settings.DailyTransferLimit <= 0 {
		return nil
	}
	loc := settings.forumLocation()
	dayStart := time.Now().In(loc)
	dayStart = time.Date(dayStart.Year(), dayStart.Month(), dayStart.Day(), 0, 0, 0, 0, loc)
	type sumRow struct {
		Total int `db:"total"`
	}
	var res sumRow
	if err := txApp.DB().NewQuery(
		"SELECT COALESCE(SUM(ABS(amount)), 0) AS total FROM " + economyLedgerCollection +
			" WHERE sender_id = {:sender} AND source = {:src} AND created >= {:from} AND status IN ('completed', 'pending')",
	).Bind(dbx.Params{
		"sender": senderID,
		"src":    economySourceTransfer,
		"from":   dayStart.UTC().Format("2006-01-02 15:04:05.000Z"),
	}).One(&res); err != nil {
		return internalError("failed to sum today's transfers", err)
	}
	if res.Total+amount > settings.DailyTransferLimit {
		return validationError("daily transfer limit exceeded")
	}
	return nil
}

// isEconomyAdmin reports whether the viewer may see raffle pools and
// full results (§5.1: the pool is hidden from participants; staff see it).
func isEconomyAdmin(acc AccessContext) bool {
	return auth.Has(acc.Permissions, auth.PermManageEconomy) ||
		auth.Has(acc.Permissions, auth.PermEconomyGrant)
}

// widgetPayload renders one widget for the post DTO. Visibility is
// decided by the caller (the post is already viewable); the raffle pool
// NEVER travels to non-admin readers (§5.1: pool hidden), and donation
// amounts honour each donor's hide flag.
func widgetPayload(txApp core.App, row *core.Record, viewerID string, isAdmin bool) map[string]any {
	spec, _ := decodeWidgetSpec(row.Get("spec"))
	payload := map[string]any{
		"id":               row.Id,
		"kind":             row.GetString("kind"),
		"status":           row.GetString("status"),
		"post_id":          row.GetString("post_id"),
		"creator_id":       row.GetString("creator_id"),
		"recipient_id":     row.GetString("recipient_id"),
		"amount":           row.GetInt("amount"),
		"goal_amount":      row.GetInt("goal_amount"),
		"collected_amount": row.GetInt("collected_amount"),
		"caption":          row.GetString("caption"),
		"created":          row.GetDateTime("created").String(),
	}
	if exp := row.GetDateTime("expires_at"); !exp.IsZero() {
		payload["expires_at"] = exp.String()
	}
	if row.GetString("kind") == economyWidgetDonation {
		payload["donations"] = donationPayloads(txApp, row.Id, viewerID)
	}
	if row.GetString("kind") == economyWidgetRaffle && spec != nil {
		payload["ticket_price"] = spec.TicketPrice
		payload["pulls_per_user"] = spec.PullsPerUser
		payload["public_results"] = spec.PublicResults
		if exp := spec.EndsAt; exp != "" {
			payload["ends_at"] = exp
		}
		if isAdmin {
			payload["pool"] = spec.Pool
			payload["remaining"] = raffleRemaining(txApp, row.Id, spec)
		}
		if spec.PublicResults || isAdmin {
			payload["results"] = raffleResults(txApp, row.Id, isAdmin)
		}
	}
	return payload
}

func donationPayloads(txApp core.App, widgetID, viewerID string) []map[string]any {
	rows, err := txApp.FindAllRecords(economyDonationsCollection, dbx.HashExp{"widget_id": widgetID})
	if err != nil {
		return []map[string]any{}
	}
	out := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		entry := map[string]any{
			"id":       row.Id,
			"donor_id": row.GetString("donor_id"),
			"message":  row.GetString("message"),
			"created":  row.GetDateTime("created").String(),
			"amount":   row.GetInt("amount"),
		}
		if row.GetBool("amount_hidden") && row.GetString("donor_id") != viewerID {
			entry["amount"] = nil
		}
		out = append(out, entry)
	}
	return out
}

func raffleRemaining(txApp core.App, widgetID string, spec *widgetSpec) map[string]int {
	taken := map[string]int{}
	if rows, err := txApp.FindAllRecords(economyTicketsCollection, dbx.HashExp{"widget_id": widgetID}); err == nil {
		for _, row := range rows {
			taken[row.GetString("prize_kind")]++
		}
	}
	remaining := map[string]int{}
	for _, prize := range spec.Pool {
		remaining[prize.Kind] = prize.Count - taken[prize.Kind]
	}
	return remaining
}

func raffleResults(txApp core.App, widgetID string, isAdmin bool) []map[string]any {
	rows, err := txApp.FindAllRecords(economyTicketsCollection, dbx.HashExp{"widget_id": widgetID})
	if err != nil {
		return []map[string]any{}
	}
	out := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		out = append(out, map[string]any{
			"user_id":      row.GetString("user_id"),
			"prize_kind":   row.GetString("prize_kind"),
			"prize_amount": row.GetInt("prize_amount"),
			"created":      row.GetDateTime("created").String(),
		})
	}
	return out
}

// attachPostWidgets decorates a page of post payloads with their widgets.
// One query for every post id on the page (never per post).
func attachPostWidgets(app core.App, payloads []map[string]any, viewerID string, isAdmin bool) {
	if len(payloads) == 0 {
		return
	}
	settings := loadEconomySettings(app)
	ids := make([]any, 0, len(payloads))
	for _, p := range payloads {
		if id, _ := p["id"].(string); id != "" {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return
	}
	var rows []*core.Record
	if err := app.RecordQuery(economyWidgetsCollection).
		AndWhere(dbx.In("post_id", ids...)).
		All(&rows); err != nil {
		return
	}
	byPost := map[string][]map[string]any{}
	for _, row := range rows {
		// A frozen system's widgets hide from the public surface (the
		// data and the rows stay; staff still see them to manage the
		// freeze). A raffle hides when any of its legs' systems is off,
		// matching the pull gate.
		if !isAdmin {
			if row.GetString("kind") == economyWidgetRaffle {
				if spec, _ := decodeWidgetSpec(row.Get("spec")); spec == nil || validateWidgetSystems(settings, spec) != nil {
					continue
				}
			} else if !settings.Enabled {
				continue
			}
		}
		postID := row.GetString("post_id")
		byPost[postID] = append(byPost[postID], widgetPayload(app, row, viewerID, isAdmin))
	}
	for _, p := range payloads {
		if id, _ := p["id"].(string); id != "" {
			if widgets, ok := byPost[id]; ok && len(widgets) > 0 {
				p["economy_widgets"] = widgets
			}
		}
	}
}

// ---- Widget actions ------------------------------------------------------

// settleOffer moves a reserved offer to its recipient: hold settles,
// sender debited, recipient credited — one transaction, two legs. The
// sender leg cannot fail the balance check (the hold guaranteed it);
// ApplyDelta still runs against the projection so a drifted balance
// surfaces as an error instead of a silent negative.
func settleOffer(txApp core.App, widget *core.Record, reason string) error {
	senderID := widget.GetString("creator_id")
	recipientID := widget.GetString("recipient_id")
	amount := widget.GetInt("amount")

	debit, err := applyLedgerLeg(txApp, ledgerLeg{
		Type:        "transfer",
		InitiatorID: senderID,
		SenderID:    senderID,
		RecipientID: recipientID,
		WalletID:    senderID,
		Amount:      -amount,
		Source:      economySourceTransfer,
		SourceID:    widget.Id,
		Reason:      reason,
		HoldID:      widget.GetString("hold_id"),
	})
	if err != nil {
		return err
	}
	credit, err := applyLedgerLeg(txApp, ledgerLeg{
		Type:           "transfer",
		InitiatorID:    senderID,
		SenderID:       senderID,
		RecipientID:    recipientID,
		WalletID:       recipientID,
		Amount:         amount,
		CountsAsEarned: true,
		Source:         economySourceTransfer,
		SourceID:       widget.Id,
		Reason:         reason,
		HoldID:         widget.GetString("hold_id"),
	})
	if err != nil {
		return err
	}
	_ = debit
	_ = credit
	if err := setHoldStatus(txApp, widget.GetString("hold_id"), economyHoldStatusSettled); err != nil {
		return err
	}
	widget.Set("status", economyLedgerStatusCompleted)
	widget.Set("ledger_id", credit.Id)
	return txApp.Save(widget)
}

// cancelWidget cancels a pending widget: offers release their hold
// (§5: deletion of the post cancels pending widgets with holds returned).
func cancelWidget(txApp core.App, widget *core.Record, status string) error {
	if widget.GetString("status") != economyLedgerStatusPending {
		return nil
	}
	if err := setHoldStatus(txApp, widget.GetString("hold_id"), economyHoldStatusReleased); err != nil {
		return err
	}
	widget.Set("status", status)
	if err := txApp.Save(widget); err != nil {
		return internalError("failed to cancel economy widget", err)
	}
	return nil
}

// expirePendingWidgets sweeps every pending offer/request past its
// expiry: holds released, statuses expired (§5). Runs as a cron and on
// widget reads for the touched rows (lazy expiry on action is in the
// handlers). Returns the count settled.
func expirePendingWidgets(txApp core.App) (int, error) {
	var rows []*core.Record
	if err := txApp.RecordQuery(economyWidgetsCollection).
		AndWhere(dbx.HashExp{"status": economyLedgerStatusPending}).
		AndWhere(dbx.NewExp("expires_at IS NOT NULL AND expires_at < {:now}", dbx.Params{"now": time.Now().UTC().Format("2006-01-02 15:04:05.000Z")})).
		All(&rows); err != nil {
		return 0, internalError("failed to list expiring widgets", err)
	}
	for _, row := range rows {
		if err := cancelWidget(txApp, row, economyLedgerStatusExpired); err != nil {
			return 0, err
		}
	}
	return len(rows), nil
}

// cancelWidgetsForPost cancels every pending widget on a post — the
// delete-post/-topic settlement (§5). Completed widgets keep their
// history and stay readable in the journal.
func cancelWidgetsForPost(txApp core.App, postID string) error {
	rows, err := txApp.FindAllRecords(economyWidgetsCollection, dbx.HashExp{"post_id": postID})
	if err != nil {
		return internalError("failed to list post widgets", err)
	}
	for _, row := range rows {
		if err := cancelWidget(txApp, row, economyLedgerStatusCancelled); err != nil {
			return err
		}
	}
	return nil
}

// ---- Handlers ------------------------------------------------------------

// requireWidgetPostApproved is the economy×premoderation seam gate for every
// widget mutation: the widget's post must be readable by the caller under
// premoderation rules. A pending post answers exactly like a missing post
// to outsiders; its author and moderate_content holders keep their normal
// rights (the author may still cancel their own pending widget).
func requireWidgetPostApproved(txApp core.App, e *core.RequestEvent, postID string) error {
	post, err := txApp.FindRecordById(postsCollectionName, postID)
	if err != nil || post == nil || post.GetBool("is_draft") || !postVisibleTo(post, viewerIDFromEvent(e), AccessFrom(e)) {
		return notFoundError("post not found")
	}
	return nil
}

// createWidgetOnPostHandler serves POST /api/aerun/posts/{id}/economy-widgets:
// attach a widget to an already-published post (the composer path stores
// the spec on the draft and activates at publish; this is the direct
// "add to this post" path for staff-created widgets and raffles).
func createWidgetOnPostHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	postID := e.Request.PathValue("id")
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return err
	}
	var spec widgetSpec
	if err := json.Unmarshal(raw, &spec); err != nil {
		return validationError("invalid JSON body")
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		// No blanket gate here: activateWidgetSpec validates per kind
		// (currency widgets economy+transfers; a raffle per pool leg),
		// so a rewards-only raffle can be created with the economy off.
		settings := loadEconomySettings(txApp)
		post, err := txApp.FindRecordById(postsCollectionName, postID)
		if err != nil || post == nil || post.GetBool("is_draft") || !postVisibleTo(post, viewerIDFromEvent(e), AccessFrom(e)) {
			return 0, nil, notFoundError("post not found")
		}
		creatorID := e.Auth.Id
		acc := AccessFrom(e)
		isAuthor := post.GetString("author_id") == creatorID
		isStaff := auth.Has(acc.Permissions, auth.PermManageEconomy) || auth.Has(acc.Permissions, auth.PermEconomyGrant)
		if spec.Kind == economyWidgetRaffle && !isStaff {
			return 0, nil, forbiddenError("only staff may create a raffle")
		}
		if !isAuthor && !isStaff {
			return 0, nil, forbiddenError("you cannot attach a widget to this post")
		}
		widget, err := activateWidgetSpec(txApp, settings, post, &spec, creatorID)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusCreated, map[string]any{
			"widget":     widgetPayload(txApp, widget, creatorID, isStaff),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// cancelWidgetHandler serves POST /api/aerun/economy-widgets/{id}/cancel:
// the creator (or staff) withdraws a pending widget; offers return holds.
func cancelWidgetHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	widgetID := e.Request.PathValue("id")
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		// Deliberately no system gate: cancelling pays nobody and
		// releases holds — blocking it while a system is frozen would
		// trap reserved funds until the toggle returns.
		widget, err := txApp.FindRecordById(economyWidgetsCollection, widgetID)
		if err != nil || widget == nil {
			return 0, nil, notFoundError("widget not found")
		}
		if err := requireWidgetPostApproved(txApp, e, widget.GetString("post_id")); err != nil {
			return 0, nil, err
		}
		acc := AccessFrom(e)
		isStaff := auth.Has(acc.Permissions, auth.PermManageEconomy) || auth.Has(acc.Permissions, auth.PermEconomyGrant)
		if e.Auth.Id != widget.GetString("creator_id") && !isStaff {
			return 0, nil, forbiddenError("only the creator or staff may cancel this widget")
		}
		if err := cancelWidget(txApp, widget, economyLedgerStatusCancelled); err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{
			"widget":     widgetPayload(txApp, widget, e.Auth.Id, isStaff),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// respondWidgetHandler serves POST /api/aerun/economy-widgets/{id}/respond
// with {action: accept|decline|pay|approve|reject}: the counterpart's
// answer (§5). Offers settle on accept (hold → legs), requests debit the
// payer at pay time (no hold), accruals wait for staff approval.
func respondWidgetHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	widgetID := e.Request.PathValue("id")
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return err
	}
	var form struct {
		Action string `json:"action"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if _, err := requireEconomyEnabled(txApp); err != nil {
			return 0, nil, err
		}
		widget, err := txApp.FindRecordById(economyWidgetsCollection, widgetID)
		if err != nil || widget == nil {
			return 0, nil, notFoundError("widget not found")
		}
		if err := requireWidgetPostApproved(txApp, e, widget.GetString("post_id")); err != nil {
			return 0, nil, err
		}
		if widget.GetString("status") != economyLedgerStatusPending {
			return 0, nil, conflictError("widget is no longer pending")
		}
		if exp := widget.GetDateTime("expires_at"); !exp.IsZero() && time.Now().After(exp.Time()) {
			_ = cancelWidget(txApp, widget, economyLedgerStatusExpired)
			return 0, nil, conflictError("widget has expired")
		}
		callerID := e.Auth.Id
		acc := AccessFrom(e)
		isStaff := auth.Has(acc.Permissions, auth.PermManageEconomy) || auth.Has(acc.Permissions, auth.PermEconomyGrant)

		switch widget.GetString("kind") {
		case economyWidgetOffer:
			if callerID != widget.GetString("recipient_id") {
				return 0, nil, forbiddenError("only the recipient may answer this offer")
			}
			switch form.Action {
			case "accept":
				if err := settleOffer(txApp, widget, "transfer accepted"); err != nil {
					return 0, nil, err
				}
			case "decline":
				if err := cancelWidget(txApp, widget, economyLedgerStatusRejected); err != nil {
					return 0, nil, err
				}
			default:
				return 0, nil, validationError("action must be accept or decline")
			}
		case economyWidgetRequest:
			if callerID != widget.GetString("recipient_id") {
				return 0, nil, forbiddenError("only the requested member may pay")
			}
			switch form.Action {
			case "pay":
				amount := widget.GetInt("amount")
				creatorID := widget.GetString("creator_id")
				if _, err := applyLedgerLeg(txApp, ledgerLeg{
					Type: "payment_request", InitiatorID: callerID, SenderID: callerID,
					RecipientID: creatorID, WalletID: callerID, Amount: -amount,
					Source: economySourceTransfer, SourceID: widget.Id, Reason: "payment request",
				}); err != nil {
					return 0, nil, err
				}
				credit, err := applyLedgerLeg(txApp, ledgerLeg{
					Type: "payment_request", InitiatorID: callerID, SenderID: callerID,
					RecipientID: creatorID, WalletID: creatorID, Amount: amount,
					CountsAsEarned: true, Source: economySourceTransfer, SourceID: widget.Id, Reason: "payment request",
				})
				if err != nil {
					return 0, nil, err
				}
				widget.Set("status", economyLedgerStatusCompleted)
				widget.Set("ledger_id", credit.Id)
				if err := txApp.Save(widget); err != nil {
					return 0, nil, internalError("failed to complete widget", err)
				}
			case "decline":
				if err := cancelWidget(txApp, widget, economyLedgerStatusRejected); err != nil {
					return 0, nil, err
				}
			default:
				return 0, nil, validationError("action must be pay or decline")
			}
		case economyWidgetAccrual:
			if !isStaff {
				return 0, nil, forbiddenError("only staff may approve accrual requests")
			}
			recipientID := widget.GetString("creator_id")
			switch form.Action {
			case "approve":
				amount := widget.GetInt("amount")
				leg, err := applyLedgerLeg(txApp, ledgerLeg{
					Type: "accrual_request", InitiatorID: callerID, RecipientID: recipientID,
					WalletID: recipientID, Amount: amount, CountsAsEarned: true,
					Source: economySourceAdmin, SourceID: widget.Id, Reason: widget.GetString("caption"),
				})
				if err != nil {
					return 0, nil, err
				}
				widget.Set("status", economyLedgerStatusCompleted)
				widget.Set("ledger_id", leg.Id)
				if err := txApp.Save(widget); err != nil {
					return 0, nil, internalError("failed to complete widget", err)
				}
				notifyEconomyGrant(txApp, callerID, recipientID, ledgerLeg{Amount: amount, Source: economySourceAdmin, SourceID: widget.Id, Reason: widget.GetString("caption")}, leg)
			case "reject":
				if err := cancelWidget(txApp, widget, economyLedgerStatusRejected); err != nil {
					return 0, nil, err
				}
			default:
				return 0, nil, validationError("action must be approve or reject")
			}
		default:
			return 0, nil, validationError("this widget kind takes no response")
		}
		return http.StatusOK, map[string]any{
			"widget":     widgetPayload(txApp, widget, callerID, isStaff),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// donateHandler serves POST /api/aerun/economy-widgets/{id}/donate: a
// contribution to a public collection (§5.3). Fixed or free amount,
// optional goal ceiling — a donation that would pass the goal is refused
// whole, never clipped silently.
func donateHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	widgetID := e.Request.PathValue("id")
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return err
	}
	var form struct {
		Amount       int    `json:"amount"`
		AmountHidden bool   `json:"amount_hidden"`
		Message      string `json:"message"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		settings, err := requireEconomyEnabled(txApp)
		if err != nil {
			return 0, nil, err
		}
		if !settings.EnableTransfers {
			return 0, nil, forbiddenError("transfers are disabled")
		}
		widget, err := txApp.FindRecordById(economyWidgetsCollection, widgetID)
		if err != nil || widget == nil || widget.GetString("kind") != economyWidgetDonation {
			return 0, nil, notFoundError("donation widget not found")
		}
		if err := requireWidgetPostApproved(txApp, e, widget.GetString("post_id")); err != nil {
			return 0, nil, err
		}
		if widget.GetString("status") != economyLedgerStatusPending {
			return 0, nil, conflictError("this collection is closed")
		}
		spec, _ := decodeWidgetSpec(widget.Get("spec"))
		amount := form.Amount
		if spec != nil && spec.FixedAmount > 0 {
			amount = spec.FixedAmount
		}
		if err := economy.ValidateAmount(amount); err != nil {
			return 0, nil, validationError(err.Error())
		}
		goal := widget.GetInt("goal_amount")
		collected := widget.GetInt("collected_amount")
		if goal > 0 && collected+amount > goal {
			return 0, nil, validationError("this donation would exceed the collection goal")
		}
		recipientID := widget.GetString("creator_id")
		donorID := e.Auth.Id
		if _, err := applyLedgerLeg(txApp, ledgerLeg{
			Type: "donation", InitiatorID: donorID, SenderID: donorID,
			RecipientID: recipientID, WalletID: donorID, Amount: -amount,
			Source: economySourceTransfer, SourceID: widget.Id, Reason: strings.TrimSpace(form.Message),
		}); err != nil {
			return 0, nil, err
		}
		credit, err := applyLedgerLeg(txApp, ledgerLeg{
			Type: "donation", InitiatorID: donorID, SenderID: donorID,
			RecipientID: recipientID, WalletID: recipientID, Amount: amount,
			CountsAsEarned: true, Source: economySourceTransfer, SourceID: widget.Id, Reason: strings.TrimSpace(form.Message),
		})
		if err != nil {
			return 0, nil, err
		}
		donCol, err := txApp.FindCollectionByNameOrId(economyDonationsCollection)
		if err != nil {
			return 0, nil, internalError("donations collection unavailable", err)
		}
		donation := core.NewRecord(donCol)
		donation.Set("widget_id", widget.Id)
		donation.Set("donor_id", donorID)
		donation.Set("amount", amount)
		donation.Set("amount_hidden", form.AmountHidden)
		donation.Set("message", strings.TrimSpace(form.Message))
		donation.Set("ledger_id", credit.Id)
		if err := txApp.Save(donation); err != nil {
			return 0, nil, internalError("failed to record donation", err)
		}
		widget.Set("collected_amount", collected+amount)
		if goal > 0 && collected+amount >= goal {
			widget.Set("status", economyLedgerStatusCompleted)
		}
		if err := txApp.Save(widget); err != nil {
			return 0, nil, internalError("failed to update collection", err)
		}
		if recipientID != donorID {
			notifyEconomyGrant(txApp, donorID, recipientID, ledgerLeg{Amount: amount, Source: economySourceTransfer, SourceID: widget.Id, Reason: strings.TrimSpace(form.Message)}, credit)
		}
		return http.StatusCreated, map[string]any{
			"widget":     widgetPayload(txApp, widget, donorID, false),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// ---- Raffle (§5.1) -------------------------------------------------------

// raffleSlotFor picks a free pool slot uniformly at random. Taken slots
// are excluded by reading them inside the same transaction; the UNIQUE
// index is the backstop if two draws race.
func raffleSlotFor(spec *widgetSpec, taken map[int]bool) (int, rafflePrizeSpec, error) {
	free := make([]int, 0)
	slot := 0
	for _, prize := range spec.Pool {
		for i := 0; i < prize.Count; i++ {
			if !taken[slot] {
				free = append(free, slot)
			}
			slot++
		}
	}
	if len(free) == 0 {
		return -1, rafflePrizeSpec{}, conflictError("the raffle pool is exhausted")
	}
	pickIdx, err := rand.Int(rand.Reader, big.NewInt(int64(len(free))))
	if err != nil {
		return -1, rafflePrizeSpec{}, internalError("entropy unavailable", err)
	}
	pick := free[pickIdx.Int64()]
	slot = 0
	for _, prize := range spec.Pool {
		if pick < slot+prize.Count {
			return pick, prize, nil
		}
		slot += prize.Count
	}
	return -1, rafflePrizeSpec{}, internalError("raffle slot mapping failed", nil)
}

func ticketPayload(row *core.Record) map[string]any {
	return map[string]any{
		"id":           row.Id,
		"slot":         row.GetInt("slot"),
		"prize_kind":   row.GetString("prize_kind"),
		"prize_amount": row.GetInt("prize_amount"),
		"prize_ref":    row.GetString("prize_ref"),
		"created":      row.GetDateTime("created").String(),
	}
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

// pullRaffleTicketHandler serves POST /api/aerun/economy-widgets/{id}/pull
// (§5.1): one atomic draw. A repeated pull by the same user returns their
// existing ticket — never a second draw (idempotent retry).
func pullRaffleTicketHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	widgetID := e.Request.PathValue("id")
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		settings := loadEconomySettings(txApp)
		widget, err := txApp.FindRecordById(economyWidgetsCollection, widgetID)
		if err != nil || widget == nil || widget.GetString("kind") != economyWidgetRaffle {
			return 0, nil, notFoundError("raffle not found")
		}
		if err := requireWidgetPostApproved(txApp, e, widget.GetString("post_id")); err != nil {
			return 0, nil, err
		}
		if widget.GetString("status") != economyLedgerStatusPending {
			return 0, nil, conflictError("this raffle is closed")
		}
		spec, _ := decodeWidgetSpec(widget.Get("spec"))
		if spec == nil {
			return 0, nil, internalError("raffle specification missing", nil)
		}
		now := time.Now()
		if spec.StartsAt != "" {
			if start, perr := time.Parse(time.RFC3339, spec.StartsAt); perr == nil && now.Before(start) {
				return 0, nil, conflictError("this raffle has not started yet")
			}
		}
		if spec.EndsAt != "" {
			if end, perr := time.Parse(time.RFC3339, spec.EndsAt); perr == nil && now.After(end) {
				return 0, nil, conflictError("this raffle has ended")
			}
		}
		userID := e.Auth.Id
		pullsAllowed := spec.PullsPerUser
		if pullsAllowed <= 0 {
			pullsAllowed = 1
		}
		var mine []*core.Record
		mine, _ = txApp.FindAllRecords(economyTicketsCollection, dbx.HashExp{"widget_id": widget.Id, "user_id": userID})
		if len(mine) >= pullsAllowed {
			return http.StatusOK, map[string]any{
				"ticket":     ticketPayload(mine[len(mine)-1]),
				"replayed":   true,
				"request_id": requestIDFrom(e),
			}, nil
		}
		// Cross-system gate, BEFORE the ticket price or a pool slot is
		// consumed: a raffle created before a toggle went off freezes
		// whole rather than drawing a prize it cannot pay (see
		// validateWidgetSystems). The replay above stays readable.
		if err := validateWidgetSystems(settings, spec); err != nil {
			return 0, nil, err
		}
		user, err := txApp.FindRecordById(usersCollectionName, userID)
		if err != nil || user == nil {
			return 0, nil, notFoundError("account not found")
		}
		if spec.MinPosts > 0 && user.GetInt("posts_count") < spec.MinPosts {
			return 0, nil, forbiddenError("you do not meet the participation requirements")
		}
		if spec.RegisteredBefore != "" {
			if before, perr := time.Parse(time.DateOnly, spec.RegisteredBefore); perr == nil {
				if !user.GetDateTime("created").Time().Before(before) {
					return 0, nil, forbiddenError("you do not meet the participation requirements")
				}
			}
		}
		if spec.RequiredRole != "" && user.GetString("role") != spec.RequiredRole {
			return 0, nil, forbiddenError("you do not meet the participation requirements")
		}
		if spec.TicketPrice > 0 {
			if _, err := applyLedgerLeg(txApp, ledgerLeg{
				Type: "raffle_ticket", InitiatorID: userID, SenderID: userID,
				WalletID: userID, Amount: -spec.TicketPrice,
				Source: economySourceTransfer, SourceID: widget.Id, Reason: "raffle ticket",
				IdempotencyKey: fmt.Sprintf("raffle-ticket:%s:%s:%d", widget.Id, userID, len(mine)),
			}); err != nil {
				return 0, nil, err
			}
		}
		var allRows []*core.Record
		allRows, _ = txApp.FindAllRecords(economyTicketsCollection, dbx.HashExp{"widget_id": widget.Id})
		taken := map[int]bool{}
		for _, row := range allRows {
			taken[row.GetInt("slot")] = true
		}
		slot, prize, err := raffleSlotFor(spec, taken)
		if err != nil {
			return 0, nil, err
		}
		ticketCol, err := txApp.FindCollectionByNameOrId(economyTicketsCollection)
		if err != nil {
			return 0, nil, internalError("tickets collection unavailable", err)
		}
		ticket := core.NewRecord(ticketCol)
		ticket.Set("widget_id", widget.Id)
		ticket.Set("user_id", userID)
		ticket.Set("slot", slot)
		ticket.Set("prize_kind", prize.Kind)
		ticket.Set("prize_amount", prize.Amount)
		ticket.Set("prize_ref", firstNonEmpty(prize.ItemID, prize.AwardID))
		switch prize.Kind {
		case economyRafflePrizeItem:
			if err := grantInventoryItem(txApp, userID, prize.ItemID, economyItemOriginRaffle, widget.Id); err != nil {
				return 0, nil, err
			}
		case economyRafflePrizeAward:
			if err := grantAward(txApp, userID, prize.AwardID, "raffle", widget.Id, ""); err != nil {
				return 0, nil, err
			}
		}
		if prize.Kind == economyRafflePrizeCurrency && prize.Amount > 0 {
			leg, err := applyLedgerLeg(txApp, ledgerLeg{
				Type: "raffle_prize", InitiatorID: widget.GetString("creator_id"),
				RecipientID: userID, WalletID: userID, Amount: prize.Amount,
				CountsAsEarned: true, Source: economySourceTransfer, SourceID: widget.Id,
				Reason:         "raffle prize",
				IdempotencyKey: fmt.Sprintf("raffle-prize:%s:%d", widget.Id, slot),
			})
			if err != nil {
				return 0, nil, err
			}
			ticket.Set("ledger_id", leg.Id)
		}
		if err := txApp.Save(ticket); err != nil {
			return 0, nil, internalError("failed to record raffle ticket", err)
		}
		return http.StatusCreated, map[string]any{
			"ticket":     ticketPayload(ticket),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// adminAccrualRequestsHandler serves GET /api/aerun/admin/economy/requests:
// the accrual-request queue (§5.4) — pending accrual widgets awaiting a
// staff decision, newest first.
func adminAccrualRequestsHandler(e *core.RequestEvent) error {
	if !loadEconomySettings(e.App).Enabled {
		return e.JSON(http.StatusOK, map[string]any{
			"items": []any{}, "total": 0, "enabled": false, "request_id": requestIDFrom(e),
		})
	}
	var rows []*core.Record
	if err := e.App.RecordQuery(economyWidgetsCollection).
		AndWhere(dbx.HashExp{"kind": economyWidgetAccrual, "status": economyLedgerStatusPending}).
		OrderBy("created DESC", "id DESC").
		Limit(200).
		All(&rows); err != nil {
		return internalError("failed to list accrual requests", err)
	}
	items := make([]map[string]any, len(rows))
	for i, row := range rows {
		items[i] = widgetPayload(e.App, row, e.Auth.Id, true)
	}
	return e.JSON(http.StatusOK, map[string]any{
		"items":      items,
		"total":      len(items),
		"enabled":    true,
		"request_id": requestIDFrom(e),
	})
}

// registerEconomyWidgetExpiryCron sweeps expired offers/requests: holds
// released, statuses expired (§5). Registered next to the other crons in
// run.go; idempotent by construction (cancelWidget no-ops off pending).
func registerEconomyWidgetExpiryCron(app core.App) error {
	const jobID = "__aerunEconomyWidgetExpiry__"
	return app.Cron().Add(jobID, "*/10 * * * *", func() {
		_ = app.RunInTransaction(func(txApp core.App) error {
			_, err := expirePendingWidgets(txApp)
			return err
		})
	})
}

// ---- Redeem codes (§15.8 п.6) -------------------------------------------

func redeemHash(code string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(strings.ToUpper(code))))
	return hex.EncodeToString(sum[:])
}

// createRedeemCodeHandler serves POST /api/aerun/admin/economy/redeem-codes:
// mint a code for an event. Only the hash is stored; the plaintext is
// returned exactly once in the create response.
func createRedeemCodeHandler(e *core.RequestEvent) error {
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
		Code           string `json:"code"`
		Amount         int    `json:"amount"`
		MaxRedemptions int    `json:"max_redemptions"`
		ExpiresAt      string `json:"expires_at"`
		Reason         string `json:"reason"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	code := strings.TrimSpace(strings.ToUpper(form.Code))
	if code == "" {
		return validationError("code is required")
	}
	if err := economy.ValidateAmount(form.Amount); err != nil {
		return validationError(err.Error())
	}
	if form.MaxRedemptions < 0 {
		return validationError("max_redemptions must not be negative")
	}
	reason, err := economy.ValidateReason(form.Reason)
	if err != nil {
		// redeem codes may carry an empty reason: the grant itself is the
		// record; only a provided reason is validated for length/CRLF.
		if strings.TrimSpace(form.Reason) != "" {
			return validationError(err.Error())
		}
		reason = ""
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if _, err := requireEconomyEnabled(txApp); err != nil {
			return 0, nil, err
		}
		col, err := txApp.FindCollectionByNameOrId(economyRedeemCollection)
		if err != nil {
			return 0, nil, internalError("redeem codes collection unavailable", err)
		}
		row := core.NewRecord(col)
		row.Set("code_hash", redeemHash(code))
		row.Set("amount", form.Amount)
		row.Set("redemptions", 0)
		row.Set("max_redemptions", form.MaxRedemptions)
		row.Set("enabled", true)
		row.Set("created_by", e.Auth.Id)
		row.Set("reason", reason)
		if strings.TrimSpace(form.ExpiresAt) != "" {
			exp, perr := time.Parse(time.RFC3339, form.ExpiresAt)
			if perr != nil {
				return 0, nil, validationError("expires_at must be RFC3339")
			}
			row.Set("expires_at", exp)
		}
		if err := txApp.Save(row); err != nil {
			return 0, nil, internalError("failed to create redeem code", err)
		}
		return http.StatusCreated, map[string]any{
			"code":       code,
			"code_id":    row.Id,
			"amount":     form.Amount,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// redeemCodeHandler serves POST /api/aerun/me/economy/redeem: spend a
// code (§15.8 п.6). The redemption counter and the grant land in one
// transaction; a code past its window or limit is refused, and the
// per-user domain key prevents a double-spend of one code by one member.
func redeemCodeHandler(e *core.RequestEvent) error {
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
		Code string `json:"code"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	code := strings.TrimSpace(strings.ToUpper(form.Code))
	if code == "" {
		return validationError("code is required")
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if _, err := requireEconomyEnabled(txApp); err != nil {
			return 0, nil, err
		}
		row, err := txApp.FindFirstRecordByData(economyRedeemCollection, "code_hash", redeemHash(code))
		if err != nil || row == nil {
			return 0, nil, notFoundError("unknown redeem code")
		}
		if !row.GetBool("enabled") {
			return 0, nil, conflictError("this code is disabled")
		}
		if exp := row.GetDateTime("expires_at"); !exp.IsZero() && time.Now().After(exp.Time()) {
			return 0, nil, conflictError("this code has expired")
		}
		userID := e.Auth.Id
		key := fmt.Sprintf("redeem:%s:%s", row.Id, userID)
		// The command key may change between requests. A domain replay
		// returns the member's original grant even after the last slot is used.
		if prior, _ := findLedgerByIdempotencyKey(txApp, key); prior != nil {
			return http.StatusOK, map[string]any{"ledger": ledgerPayload(prior), "request_id": requestIDFrom(e)}, nil
		}
		if max := row.GetInt("max_redemptions"); max > 0 && row.GetInt("redemptions") >= max {
			return 0, nil, conflictError("this code has been fully redeemed")
		}
		amount := row.GetInt("amount")
		leg, err := applyLedgerLeg(txApp, ledgerLeg{
			Type: "redeem", InitiatorID: userID, RecipientID: userID,
			WalletID: userID, Amount: amount, CountsAsEarned: true,
			Source: economySourceAdmin, SourceID: row.Id, Reason: "redeem code",
			IdempotencyKey: key,
		})
		if err != nil {
			return 0, nil, err
		}
		row.Set("redemptions", row.GetInt("redemptions")+1)
		if err := txApp.Save(row); err != nil {
			return 0, nil, internalError("failed to record redemption", err)
		}
		return http.StatusOK, map[string]any{
			"ledger":     ledgerPayload(leg),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}
