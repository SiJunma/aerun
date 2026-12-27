package pocketbase

// Economy shop (CONCEPT_ECONOMY.md §6, phase 3): goods, categories,
// atomic purchase (debit + delivery + journal in one transaction),
// gifts (anonymous option), sell-back, admin refunds, restocking,
// and entitlement-backed deliveries — profile-field values (§6),
// nickname colour / extra mask slot / nickname token / status styling
// (§13 п.17). Item and award deliveries resolve through their phase-4/6
// granters, which this file calls when those tables exist.

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/SiJunma/aerun/backend/internal/auth"
	"github.com/SiJunma/aerun/backend/internal/economy"
)

const (
	economyCategoriesCollection   = "economy_shop_categories"
	economyGoodsCollection        = "economy_goods"
	economyOrdersCollection       = "economy_orders"
	economyEntitlementsCollection = "economy_entitlements"

	economyGoodProfileField  = "profile_field"
	economyGoodItem          = "item"
	economyGoodAward         = "award"
	economyGoodNicknameColor = "nickname_color"
	economyGoodMaskSlot      = "mask_slot"
	economyGoodNicknameToken = "nickname_token"
	economyGoodStatusStyle   = "status_style"

	economyOrderCompleted = "completed"
	economyOrderRefunded  = "refunded"
	economyOrderSoldBack  = "sold_back"
)

func decodeBilingual(raw any) map[string]string {
	out := map[string]string{}
	switch v := raw.(type) {
	case nil:
		return out
	case string:
		if strings.TrimSpace(v) != "" {
			out["en"] = v
			out["ru"] = v
		}
	case map[string]any:
		for key, val := range v {
			if s, ok := val.(string); ok {
				out[key] = s
			}
		}
	case types.JSONRaw:
		return decodeBilingualMapBytes([]byte(v))
	case []byte:
		return decodeBilingualMapBytes(v)
	}
	return out
}

func decodeBilingualMapBytes(raw []byte) map[string]string {
	out := map[string]string{}
	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		var single string
		if err := json.Unmarshal(raw, &single); err == nil && single != "" {
			out["en"] = single
			out["ru"] = single
		}
		return out
	}
	for key, val := range decoded {
		switch s := val.(type) {
		case string:
			out[key] = s
		case map[string]any:
			// nested untouched
			_ = s
		}
	}
	return out
}

func goodsPayload(row *core.Record) map[string]any {
	return map[string]any{
		"id":                  row.Id,
		"category_id":         row.GetString("category_id"),
		"title":               decodeBilingual(row.Get("title")),
		"description":         decodeBilingual(row.Get("description")),
		"image_url":           row.GetString("image_url"),
		"price":               row.GetInt("price"),
		"stock":               row.GetInt("stock"),
		"unlimited_stock":     row.GetBool("unlimited_stock"),
		"per_user_limit":      row.GetInt("per_user_limit"),
		"kind":                row.GetString("kind"),
		"profile_field_key":   row.GetString("profile_field_key"),
		"profile_field_value": row.GetString("profile_field_value"),
		"item_def_id":         row.GetString("item_def_id"),
		"award_def_id":        row.GetString("award_def_id"),
		"style_value":         row.GetString("style_value"),
		"token_key":           row.GetString("token_key"),
		"sellback_price":      row.GetInt("sellback_price"),
		"enabled":             row.GetBool("enabled"),
		"sort_order":          row.GetInt("sort_order"),
	}
}

func categoryPayload(row *core.Record) map[string]any {
	return map[string]any{
		"id":             row.Id,
		"slug":           row.GetString("slug"),
		"title":          decodeBilingual(row.Get("title")),
		"beneficiary_id": row.GetString("beneficiary_id"),
		"sort_order":     row.GetInt("sort_order"),
		"enabled":        row.GetBool("enabled"),
	}
}

func orderPayload(row *core.Record, viewerID string) map[string]any {
	var buyer any = row.GetString("buyer_id")
	if row.GetBool("anonymous") && row.GetString("buyer_id") != viewerID {
		buyer = nil
	}
	return map[string]any{
		"id":           row.Id,
		"good_id":      row.GetString("good_id"),
		"buyer_id":     buyer,
		"recipient_id": row.GetString("recipient_id"),
		"anonymous":    row.GetBool("anonymous"),
		"gift_message": row.GetString("gift_message"),
		"price":        row.GetInt("price"),
		"status":       row.GetString("status"),
		"ledger_id":    row.GetString("ledger_id"),
		"created":      row.GetDateTime("created").String(),
	}
}

// restockIfDue tops up a limited good when its interval passed (§6/§15.1:
// пополнение остатка по интервалу). Called inside the purchase
// transaction BEFORE the stock check, so a restock and its first sale
// are one atomic act.
func restockIfDue(txApp core.App, good *core.Record, now time.Time) error {
	if good.GetBool("unlimited_stock") {
		return nil
	}
	interval := good.GetInt("restock_interval_hours")
	amount := good.GetInt("restock_amount")
	if interval <= 0 || amount <= 0 {
		return nil
	}
	last := good.GetDateTime("last_restocked_at")
	if !last.IsZero() && now.Before(last.Time().Add(time.Duration(interval)*time.Hour)) {
		return nil
	}
	good.Set("stock", good.GetInt("stock")+amount)
	good.Set("last_restocked_at", now)
	return txApp.Save(good)
}

// goodAvailableAt reports whether the good is purchasable right now
// (enabled, inside its window).
func goodAvailableAt(good *core.Record, now time.Time) bool {
	if !good.GetBool("enabled") {
		return false
	}
	if from := good.GetDateTime("available_from"); !from.IsZero() && now.Before(from.Time()) {
		return false
	}
	if until := good.GetDateTime("available_until"); !until.IsZero() && now.After(until.Time()) {
		return false
	}
	return true
}

// goodNeedsRewards reports whether a good crosses into the rewards
// system: it DELIVERS an item/award, or it REQUIRES an award to buy.
// While rewards are off such goods are hidden from the shop list and
// unbuyable — the shop itself (decorations and the rest) keeps working
// on economy+shop alone. Sell-back/refund are NOT blocked by this:
// revoking a delivery is data integrity, not a rewards mutation.
func goodNeedsRewards(good *core.Record) bool {
	switch good.GetString("kind") {
	case economyGoodItem, economyGoodAward:
		return true
	}
	return strings.TrimSpace(good.GetString("required_award_id")) != ""
}

// checkGoodRequirements enforces role/min-posts/required-award gates (§6).
func checkGoodRequirements(txApp core.App, good *core.Record, user *core.Record) error {
	if role := strings.TrimSpace(good.GetString("required_role")); role != "" {
		if user.GetString("role") != role {
			return forbiddenError("this good requires a specific role")
		}
	}
	if min := good.GetInt("min_posts"); min > 0 && user.GetInt("posts_count") < min {
		return forbiddenError("this good requires more posts")
	}
	if awardID := strings.TrimSpace(good.GetString("required_award_id")); awardID != "" {
		if !userHasAward(txApp, user.Id, awardID) {
			return forbiddenError("this good requires an award you do not hold")
		}
	}
	return nil
}

// userHasAward is the phase-6 seam: true when the account holds a
// non-revoked grant of awardID (the awards table marks revocation,
// it has no `active` column).
func userHasAward(txApp core.App, userID, awardID string) bool {
	rows, err := txApp.FindAllRecords(economyAwardsCollection,
		dbx.HashExp{"user_id": userID, "award_def_id": awardID, "revoked": false})
	return err == nil && len(rows) > 0
}

// grantEntitlement writes (or reactivates) one ownership right.
func grantEntitlement(txApp core.App, userID, kind, key, value, goodID, orderID string) error {
	existing, err := txApp.FindFirstRecordByFilter(economyEntitlementsCollection,
		"user_id = {:u} && kind = {:k} && key = {:key}",
		dbx.Params{"u": userID, "k": kind, "key": key})
	if err == nil && existing != nil {
		existing.Set("value", value)
		existing.Set("good_id", goodID)
		existing.Set("order_id", orderID)
		existing.Set("active", true)
		return txApp.Save(existing)
	}
	col, err := txApp.FindCollectionByNameOrId(economyEntitlementsCollection)
	if err != nil {
		return internalError("entitlements collection unavailable", err)
	}
	row := core.NewRecord(col)
	row.Set("user_id", userID)
	row.Set("kind", kind)
	row.Set("key", key)
	row.Set("value", value)
	row.Set("good_id", goodID)
	row.Set("order_id", orderID)
	row.Set("active", true)
	return txApp.Save(row)
}

// hasActiveEntitlement answers the §6 server-validation question: does
// this account own (and not have spent/revoked) this right?
func hasActiveEntitlement(txApp core.App, userID, kind, key string) bool {
	row, err := txApp.FindFirstRecordByFilter(economyEntitlementsCollection,
		"user_id = {:u} && kind = {:k} && key = {:key} && active = true",
		dbx.Params{"u": userID, "k": kind, "key": key})
	return err == nil && row != nil
}

// activeEntitlementValue reads the worn value of an entitlement kind.
func activeEntitlementValue(txApp core.App, userID, kind, key string) string {
	row, err := txApp.FindFirstRecordByFilter(economyEntitlementsCollection,
		"user_id = {:u} && kind = {:k} && key = {:key} && active = true",
		dbx.Params{"u": userID, "k": kind, "key": key})
	if err != nil || row == nil {
		return ""
	}
	return row.GetString("value")
}

// deactivateEntitlement spends/revokes a right without deleting the row.
func deactivateEntitlement(txApp core.App, userID, kind, key string) error {
	row, err := txApp.FindFirstRecordByFilter(economyEntitlementsCollection,
		"user_id = {:u} && kind = {:k} && key = {:key} && active = true",
		dbx.Params{"u": userID, "k": kind, "key": key})
	if err != nil || row == nil {
		return nil
	}
	row.Set("active", false)
	return txApp.Save(row)
}

// deliverGood applies the purchased delivery to the recipient inside the
// purchase transaction. Entitlement kinds write rights (and wear the
// profile-field value server-side, §6); item/award kinds delegate to
// their phase granters when those tables exist.
func deliverGood(txApp core.App, good *core.Record, order *core.Record, recipientID string) error {
	kind := good.GetString("kind")
	switch kind {
	case economyGoodProfileField:
		fieldKey := strings.TrimSpace(good.GetString("profile_field_key"))
		value := good.GetString("profile_field_value")
		if fieldKey == "" {
			return validationError("this good has no profile field configured")
		}
		if err := grantEntitlement(txApp, recipientID, economyGoodProfileField, fieldKey, value, good.Id, order.Id); err != nil {
			return err
		}
		// Wear it server-side: the value lands in the custom-field store
		// through the same writer the profile commands use. The field
		// MUST be owner_can_edit=false (§6) — enforced in wearProfileField.
		return wearProfileFieldValue(txApp, recipientID, fieldKey, value)
	case economyGoodNicknameColor:
		return grantEntitlement(txApp, recipientID, kind, "nickname_color", good.GetString("style_value"), good.Id, order.Id)
	case economyGoodMaskSlot:
		key := strings.TrimSpace(good.GetString("token_key"))
		if key == "" {
			key = "mask_slot"
		}
		return grantEntitlement(txApp, recipientID, kind, key, good.GetString("style_value"), good.Id, order.Id)
	case economyGoodNicknameToken:
		key := strings.TrimSpace(good.GetString("token_key"))
		if key == "" {
			key = "nickname_token"
		}
		return grantEntitlement(txApp, recipientID, kind, key, "1", good.Id, order.Id)
	case economyGoodStatusStyle:
		key := strings.TrimSpace(good.GetString("token_key"))
		if key == "" {
			key = "status_style"
		}
		return grantEntitlement(txApp, recipientID, kind, key, good.GetString("style_value"), good.Id, order.Id)
	case economyGoodItem:
		return grantItemToUser(txApp, recipientID, good.GetString("item_def_id"), order.Id)
	case economyGoodAward:
		return grantAwardToUser(txApp, recipientID, good.GetString("award_def_id"), "shop", order.Id, "")
	default:
		return validationError("unknown good kind")
	}
}

// wearProfileFieldValue writes a purchased value into the recipient's
// custom field — allowed only for owner_can_edit=false fields (§6): a
// field the owner may edit needs no purchase, and letting the shop wear
// an owner-editable field would teach the validator a lie.
func wearProfileFieldValue(txApp core.App, userID, fieldKey, value string) error {
	defs := loadProfileFieldDefinitions(txApp)
	for _, def := range defs {
		if def.Key == fieldKey {
			if !def.IsActive {
				return validationError("profile field is not active")
			}
			if def.OwnerCanEdit {
				return validationError("shop goods may only deliver into owner-locked profile fields")
			}
			if _, err := applyProfileFieldValue(txApp, userID, def, value); err != nil {
				return err
			}
			return nil
		}
	}
	return validationError("unknown profile field")
}

// countMaskSlotEntitlements counts active purchased mask slots (§13 п.17).
func countMaskSlotEntitlements(app core.App, userID string) int {
	rows, err := app.FindAllRecords(economyEntitlementsCollection,
		dbx.HashExp{"user_id": userID, "kind": economyGoodMaskSlot, "active": true})
	if err != nil {
		return 0
	}
	return len(rows)
}

// statusStyleLimit returns the extended status_line length a purchased
// status_style grants (0 = the base limit). The value carries the cap.
func statusStyleLimit(app core.App, userID string) int {
	rows, err := app.FindAllRecords(economyEntitlementsCollection,
		dbx.HashExp{"user_id": userID, "kind": economyGoodStatusStyle, "active": true})
	if err != nil {
		return 0
	}
	best := 0
	for _, row := range rows {
		if n := parseStyleLimit(row.GetString("value")); n > best {
			best = n
		}
	}
	return best
}

func parseStyleLimit(value string) int {
	n, err := parsePositiveInt(value)
	if err != nil {
		return 0
	}
	return n
}

func parsePositiveInt(value string) (int, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return 0, fmt.Errorf("empty")
	}
	n := 0
	for _, r := range value {
		if r < '0' || r > '9' {
			return 0, fmt.Errorf("not a number")
		}
		n = n*10 + int(r-'0')
	}
	return n, nil
}

// ---- Shop handlers -------------------------------------------------------

// listShopGoodsHandler serves GET /api/aerun/shop: enabled goods visible
// to this reader (visible_roles empty = everyone), each with the caller's
// owned flag. Guests may READ only while the shop sub-toggle is on —
// purchases are never guest acts (§11).
func listShopGoodsHandler(e *core.RequestEvent) error {
	settings := loadEconomySettings(e.App)
	if !settings.shopEnabled() {
		return e.JSON(http.StatusOK, map[string]any{"items": []any{}, "enabled": false, "request_id": requestIDFrom(e)})
	}
	var rows []*core.Record
	if err := e.App.RecordQuery(economyGoodsCollection).
		AndWhere(dbx.HashExp{"enabled": true}).
		OrderBy("sort_order ASC", "created ASC").
		All(&rows); err != nil {
		return internalError("failed to list goods", err)
	}
	viewerRole := ""
	if e.Auth != nil {
		viewerRole = e.Auth.GetString("role")
	}
	isStaff := isEconomyAdmin(AccessFrom(e))
	now := time.Now()
	items := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		if !settings.RewardsEnabled && goodNeedsRewards(row) {
			continue
		}
		if !isStaff && !goodVisibleToRole(row, viewerRole) {
			continue
		}
		_ = restockIfDue(e.App, row, now)
		if !goodAvailableAt(row, now) {
			continue
		}
		payload := goodsPayload(row)
		if e.Auth != nil {
			payload["owned"] = ownsGood(e.App, e.Auth.Id, row)
		}
		items = append(items, payload)
	}
	return e.JSON(http.StatusOK, map[string]any{
		"items":      items,
		"enabled":    true,
		"currency":   currencyPayload(settings),
		"request_id": requestIDFrom(e),
	})
}

func goodVisibleToRole(good *core.Record, role string) bool {
	raw := good.Get("visible_roles")
	var roles []string
	switch v := raw.(type) {
	case []string:
		roles = v
	case []any:
		for _, item := range v {
			if s, ok := item.(string); ok {
				roles = append(roles, s)
			}
		}
	case string:
		var decoded []string
		_ = json.Unmarshal([]byte(v), &decoded)
		roles = decoded
	}
	if len(roles) == 0 {
		return true
	}
	for _, r := range roles {
		if r == role {
			return true
		}
	}
	return false
}

// ownsGood reports whether the account already holds this good's
// entitlement (profile-field / style kinds).
func ownsGood(app core.App, userID string, good *core.Record) bool {
	kind := good.GetString("kind")
	switch kind {
	case economyGoodProfileField:
		return hasActiveEntitlement(app, userID, kind, good.GetString("profile_field_key"))
	case economyGoodNicknameColor:
		return hasActiveEntitlement(app, userID, kind, "nickname_color")
	case economyGoodMaskSlot, economyGoodNicknameToken, economyGoodStatusStyle:
		key := strings.TrimSpace(good.GetString("token_key"))
		if key == "" {
			key = kind
		}
		return hasActiveEntitlement(app, userID, kind, key)
	default:
		return false
	}
}

func shopBeneficiary(txApp core.App, good *core.Record) string {
	catID := good.GetString("category_id")
	if catID == "" {
		return ""
	}
	cat, err := txApp.FindRecordById(economyCategoriesCollection, catID)
	if err != nil || cat == nil {
		return ""
	}
	return cat.GetString("beneficiary_id")
}

// buyGoodHandler serves POST /api/aerun/shop/buy {good_id, recipient_id?,
// anonymous?, gift_message?}: the atomic purchase (§6 — списание +
// выдача + журнал одной транзакцией). Gift: buyer pays, recipient
// receives and is notified; anonymous hides the buyer in the notice.
func buyGoodHandler(e *core.RequestEvent) error {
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
		GoodID      string `json:"good_id"`
		RecipientID string `json:"recipient_id"`
		Anonymous   bool   `json:"anonymous"`
		GiftMessage string `json:"gift_message"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	goodID := strings.TrimSpace(form.GoodID)
	if goodID == "" {
		return validationError("good_id is required")
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		settings, err := requireShopEnabled(txApp)
		if err != nil {
			return 0, nil, err
		}
		good, err := txApp.FindRecordById(economyGoodsCollection, goodID)
		if err != nil || good == nil {
			return 0, nil, notFoundError("good not found")
		}
		if !settings.RewardsEnabled && goodNeedsRewards(good) {
			return 0, nil, rewardsFeatureOff()
		}
		now := time.Now()
		if err := restockIfDue(txApp, good, now); err != nil {
			return 0, nil, err
		}
		if !goodAvailableAt(good, now) {
			return 0, nil, conflictError("this good is not available")
		}
		buyer, err := txApp.FindRecordById(usersCollectionName, e.Auth.Id)
		if err != nil || buyer == nil {
			return 0, nil, notFoundError("buyer not found")
		}
		if err := checkGoodRequirements(txApp, good, buyer); err != nil {
			return 0, nil, err
		}
		recipientID := strings.TrimSpace(form.RecipientID)
		if recipientID == "" {
			recipientID = e.Auth.Id
		} else if _, err := txApp.FindRecordById(usersCollectionName, recipientID); err != nil {
			// The shop UI asks for a nickname; the API takes an account
			// id. Resolve the nickname here so the gift door works.
			if resolved := resolveAccountByNickname(txApp, recipientID); resolved != "" {
				recipientID = resolved
			}
		}
		recipient, err := txApp.FindRecordById(usersCollectionName, recipientID)
		if err != nil || recipient == nil || isUserDeleted(recipient) {
			return 0, nil, notFoundError("recipient not found")
		}
		if recipient.GetString("status") == string(auth.StatusBanned) {
			return 0, nil, forbiddenError("a banned account cannot receive goods")
		}
		if !good.GetBool("unlimited_stock") && good.GetInt("stock") < 1 {
			return 0, nil, conflictError("out of stock")
		}
		if limit := good.GetInt("per_user_limit"); limit > 0 {
			rows, _ := txApp.FindAllRecords(economyOrdersCollection,
				dbx.HashExp{"good_id": good.Id, "recipient_id": recipientID, "status": economyOrderCompleted})
			if len(rows) >= limit {
				return 0, nil, conflictError("purchase limit reached for this good")
			}
		}
		price := good.GetInt("price")
		ordCol, err := txApp.FindCollectionByNameOrId(economyOrdersCollection)
		if err != nil {
			return 0, nil, internalError("orders collection unavailable", err)
		}
		order := core.NewRecord(ordCol)
		order.Set("good_id", good.Id)
		order.Set("buyer_id", e.Auth.Id)
		order.Set("recipient_id", recipientID)
		order.Set("anonymous", form.Anonymous && recipientID != e.Auth.Id)
		order.Set("gift_message", strings.TrimSpace(form.GiftMessage))
		order.Set("price", price)
		order.Set("status", economyOrderCompleted)
		order.Set("idempotency_key", claim.Key)
		if err := txApp.Save(order); err != nil {
			return 0, nil, internalError("failed to create order", err)
		}
		beneficiary := shopBeneficiary(txApp, good)
		var debitLeg *core.Record
		if price > 0 {
			var err error
			debitLeg, err = applyLedgerLeg(txApp, ledgerLeg{
				Type: "shop_purchase", InitiatorID: e.Auth.Id, SenderID: e.Auth.Id,
				RecipientID: beneficiary, WalletID: e.Auth.Id, Amount: -price,
				Source: economySourceShop, SourceID: order.Id, Reason: "shop purchase",
				IdempotencyKey: fmt.Sprintf("shop:%s", claim.Key),
			})
			if err != nil {
				return 0, nil, err
			}
			if beneficiary != "" {
				if _, err := applyLedgerLeg(txApp, ledgerLeg{
					Type: "shop_purchase", InitiatorID: e.Auth.Id, SenderID: e.Auth.Id,
					RecipientID: beneficiary, WalletID: beneficiary, Amount: price,
					CountsAsEarned: true, Source: economySourceShop, SourceID: order.Id, Reason: "shop sale",
					IdempotencyKey: fmt.Sprintf("shop-sale:%s", claim.Key),
				}); err != nil {
					return 0, nil, err
				}
			}
		}
		if err := deliverGood(txApp, good, order, recipientID); err != nil {
			return 0, nil, err
		}
		if !good.GetBool("unlimited_stock") {
			good.Set("stock", good.GetInt("stock")-1)
			if err := txApp.Save(good); err != nil {
				return 0, nil, internalError("failed to decrement stock", err)
			}
		}
		if debitLeg != nil {
			order.Set("ledger_id", debitLeg.Id)
			if err := txApp.Save(order); err != nil {
				return 0, nil, internalError("failed to link order ledger", err)
			}
		}
		// ACHIEVEMENTS SEAM: the buyer just made a purchase — evaluate
		// first_purchase for the BUYER (a gift counts for its payer).
		if settings.AchievementsEnabled {
			evaluateAchievementsBestEffort(txApp, e.Auth.Id, achievementTypes("first_purchase"))
		}
		if recipientID != e.Auth.Id {
			sender := e.Auth.Id
			if form.Anonymous {
				sender = ""
			}
			_, _ = createNotification(txApp, recipientID, sender, "economy_gift", "Economy: you received a gift",
				map[string]any{"order_id": order.Id, "good_id": good.Id, "message": strings.TrimSpace(form.GiftMessage), "anonymous": form.Anonymous})
		}
		return http.StatusCreated, map[string]any{
			"order":      orderPayload(order, e.Auth.Id),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// sellBackGoodHandler serves POST /api/aerun/shop/sell-back {order_id}:
// the owner sells a completed purchase back within its window (§15.8
// п.7). The delivery is revoked and the sell-back price credited.
func sellBackGoodHandler(e *core.RequestEvent) error {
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
		OrderID string `json:"order_id"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if _, err := requireShopEnabled(txApp); err != nil {
			return 0, nil, err
		}
		order, err := txApp.FindRecordById(economyOrdersCollection, strings.TrimSpace(form.OrderID))
		if err != nil || order == nil {
			return 0, nil, notFoundError("order not found")
		}
		if order.GetString("status") != economyOrderCompleted {
			return 0, nil, conflictError("only a completed order can be sold back")
		}
		if order.GetString("recipient_id") != e.Auth.Id {
			return 0, nil, forbiddenError("only the recipient may sell this back")
		}
		good, err := txApp.FindRecordById(economyGoodsCollection, order.GetString("good_id"))
		if err != nil || good == nil {
			return 0, nil, notFoundError("good not found")
		}
		price := good.GetInt("sellback_price")
		if price <= 0 {
			return 0, nil, validationError("this good cannot be sold back")
		}
		if until := good.GetDateTime("sellback_until"); !until.IsZero() && time.Now().After(until.Time()) {
			return 0, nil, conflictError("the sell-back window has closed")
		}
		if err := revokeGoodDelivery(txApp, good, order); err != nil {
			return 0, nil, err
		}
		leg, err := applyLedgerLeg(txApp, ledgerLeg{
			Type: "shop_sellback", InitiatorID: e.Auth.Id, RecipientID: e.Auth.Id,
			WalletID: e.Auth.Id, Amount: price, CountsAsEarned: true,
			Source: economySourceShop, SourceID: order.Id, Reason: "shop sell-back",
			IdempotencyKey: fmt.Sprintf("sellback:%s", claim.Key),
		})
		if err != nil {
			return 0, nil, err
		}
		order.Set("status", economyOrderSoldBack)
		order.Set("refund_ledger_id", leg.Id)
		if err := txApp.Save(order); err != nil {
			return 0, nil, internalError("failed to close order", err)
		}
		if !good.GetBool("unlimited_stock") {
			good.Set("stock", good.GetInt("stock")+1)
			_ = txApp.Save(good)
		}
		return http.StatusOK, map[string]any{
			"order":      orderPayload(order, e.Auth.Id),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// refundOrderHandler serves POST /api/aerun/admin/shop/orders/{id}/refund:
// admin refund (§6 — только администрацией, с отзывом выданного).
func refundOrderHandler(e *core.RequestEvent) error {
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
		Reason string `json:"reason"`
	}
	if len(strings.TrimSpace(string(raw))) > 0 {
		if err := json.Unmarshal(raw, &form); err != nil {
			return validationError("invalid JSON body")
		}
	}
	reason, err := economy.ValidateReason(form.Reason)
	if err != nil {
		return validationError(err.Error())
	}
	orderID := e.Request.PathValue("id")
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if _, err := requireShopEnabled(txApp); err != nil {
			return 0, nil, err
		}
		order, err := txApp.FindRecordById(economyOrdersCollection, orderID)
		if err != nil || order == nil {
			return 0, nil, notFoundError("order not found")
		}
		if order.GetString("status") != economyOrderCompleted {
			return 0, nil, conflictError("only a completed order can be refunded")
		}
		good, err := txApp.FindRecordById(economyGoodsCollection, order.GetString("good_id"))
		if err != nil || good == nil {
			return 0, nil, notFoundError("good not found")
		}
		if err := revokeGoodDelivery(txApp, good, order); err != nil {
			return 0, nil, err
		}
		price := order.GetInt("price")
		buyerID := order.GetString("buyer_id")
		var credit *core.Record
		if price > 0 {
			var err error
			credit, err = applyLedgerLeg(txApp, ledgerLeg{
				Type: "shop_refund", InitiatorID: e.Auth.Id, RecipientID: buyerID,
				WalletID: buyerID, Amount: price, CountsAsEarned: true,
				Source: economySourceShop, SourceID: order.Id, Reason: reason,
				IdempotencyKey: fmt.Sprintf("refund:%s", claim.Key),
			})
			if err != nil {
				return 0, nil, err
			}
			if beneficiary := shopBeneficiary(txApp, good); beneficiary != "" {
				if _, err := applyLedgerLeg(txApp, ledgerLeg{
					Type: "shop_refund", InitiatorID: e.Auth.Id, SenderID: beneficiary,
					WalletID: beneficiary, Amount: -price, Source: economySourceShop,
					SourceID: order.Id, Reason: reason,
					IdempotencyKey: fmt.Sprintf("refund-beneficiary:%s", claim.Key),
				}); err != nil {
					return 0, nil, err
				}
			}
		}
		order.Set("status", economyOrderRefunded)
		if credit != nil {
			order.Set("refund_ledger_id", credit.Id)
		}
		if err := txApp.Save(order); err != nil {
			return 0, nil, internalError("failed to close refunded order", err)
		}
		if !good.GetBool("unlimited_stock") {
			good.Set("stock", good.GetInt("stock")+1)
			_ = txApp.Save(good)
		}
		return http.StatusOK, map[string]any{
			"order":      orderPayload(order, e.Auth.Id),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// revokeGoodDelivery undoes a delivery: entitlement deactivated and the
// worn profile-field value cleared (only when it still matches the
// purchased value — a later re-wear by another purchase must survive).
func revokeGoodDelivery(txApp core.App, good *core.Record, order *core.Record) error {
	recipientID := order.GetString("recipient_id")
	kind := good.GetString("kind")
	switch kind {
	case economyGoodProfileField:
		fieldKey := good.GetString("profile_field_key")
		if err := deactivateEntitlement(txApp, recipientID, kind, fieldKey); err != nil {
			return err
		}
		defs := loadProfileFieldDefinitions(txApp)
		for _, def := range defs {
			if def.Key == fieldKey {
				current := profileFieldValuesForUser(txApp, recipientID, defs)[def.ID]
				if current == good.GetString("profile_field_value") {
					if _, err := applyProfileFieldValue(txApp, recipientID, def, ""); err != nil {
						return err
					}
				}
				return nil
			}
		}
		return nil
	case economyGoodNicknameColor:
		return deactivateEntitlement(txApp, recipientID, kind, "nickname_color")
	case economyGoodMaskSlot, economyGoodNicknameToken, economyGoodStatusStyle:
		key := strings.TrimSpace(good.GetString("token_key"))
		if key == "" {
			key = kind
		}
		return deactivateEntitlement(txApp, recipientID, kind, key)
	case economyGoodItem:
		return revokeItemFromUser(txApp, recipientID, good.GetString("item_def_id"), order.Id)
	case economyGoodAward:
		return revokeAwardFromUser(txApp, recipientID, good.GetString("award_def_id"), order.Id)
	default:
		return nil
	}
}

// ---- Admin CRUD: categories & goods --------------------------------------

type shopGoodForm struct {
	CategoryID           string         `json:"category_id"`
	Title                map[string]any `json:"title"`
	Description          map[string]any `json:"description"`
	ImageURL             string         `json:"image_url"`
	Price                int            `json:"price"`
	Stock                int            `json:"stock"`
	UnlimitedStock       bool           `json:"unlimited_stock"`
	PerUserLimit         int            `json:"per_user_limit"`
	RequiredRole         string         `json:"required_role"`
	MinPosts             int            `json:"min_posts"`
	RequiredAwardID      string         `json:"required_award_id"`
	VisibleRoles         []string       `json:"visible_roles"`
	SortOrder            int            `json:"sort_order"`
	Enabled              bool           `json:"enabled"`
	Kind                 string         `json:"kind"`
	ProfileFieldKey      string         `json:"profile_field_key"`
	ProfileFieldValue    string         `json:"profile_field_value"`
	ItemDefID            string         `json:"item_def_id"`
	AwardDefID           string         `json:"award_def_id"`
	StyleValue           string         `json:"style_value"`
	TokenKey             string         `json:"token_key"`
	SellbackPrice        int            `json:"sellback_price"`
	RestockIntervalHours int            `json:"restock_interval_hours"`
	RestockAmount        int            `json:"restock_amount"`
}

func applyGoodForm(row *core.Record, f *shopGoodForm) {
	row.Set("category_id", strings.TrimSpace(f.CategoryID))
	row.Set("title", f.Title)
	row.Set("description", f.Description)
	row.Set("image_url", strings.TrimSpace(f.ImageURL))
	row.Set("price", f.Price)
	row.Set("stock", f.Stock)
	row.Set("unlimited_stock", f.UnlimitedStock)
	row.Set("per_user_limit", f.PerUserLimit)
	row.Set("required_role", strings.TrimSpace(f.RequiredRole))
	row.Set("min_posts", f.MinPosts)
	row.Set("required_award_id", strings.TrimSpace(f.RequiredAwardID))
	if f.VisibleRoles != nil {
		row.Set("visible_roles", f.VisibleRoles)
	}
	row.Set("sort_order", f.SortOrder)
	row.Set("enabled", f.Enabled)
	row.Set("kind", strings.TrimSpace(f.Kind))
	row.Set("profile_field_key", strings.TrimSpace(f.ProfileFieldKey))
	row.Set("profile_field_value", f.ProfileFieldValue)
	row.Set("item_def_id", strings.TrimSpace(f.ItemDefID))
	row.Set("award_def_id", strings.TrimSpace(f.AwardDefID))
	row.Set("style_value", f.StyleValue)
	row.Set("token_key", strings.TrimSpace(f.TokenKey))
	row.Set("sellback_price", f.SellbackPrice)
	row.Set("restock_interval_hours", f.RestockIntervalHours)
	row.Set("restock_amount", f.RestockAmount)
}

// createGoodHandler serves POST /api/aerun/admin/shop/goods.
func createGoodHandler(e *core.RequestEvent) error {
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
	var f shopGoodForm
	if err := json.Unmarshal(raw, &f); err != nil {
		return validationError("invalid JSON body")
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		col, err := txApp.FindCollectionByNameOrId(economyGoodsCollection)
		if err != nil {
			return 0, nil, internalError("goods collection unavailable", err)
		}
		row := core.NewRecord(col)
		applyGoodForm(row, &f)
		if err := txApp.Save(row); err != nil {
			return 0, nil, internalError("failed to create good", err)
		}
		_ = recordAuditLog(txApp, "economy_good_created", e.Auth.Id, map[string]any{"good_id": row.Id})
		return http.StatusCreated, map[string]any{
			"good":       goodsPayload(row),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// updateGoodHandler serves PATCH /api/aerun/admin/shop/goods/{id}.
func updateGoodHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	id := e.Request.PathValue("id")
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return err
	}
	var f shopGoodForm
	if err := json.Unmarshal(raw, &f); err != nil {
		return validationError("invalid JSON body")
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		row, err := txApp.FindRecordById(economyGoodsCollection, id)
		if err != nil || row == nil {
			return 0, nil, notFoundError("good not found")
		}
		applyGoodForm(row, &f)
		if err := txApp.Save(row); err != nil {
			return 0, nil, internalError("failed to update good", err)
		}
		_ = recordAuditLog(txApp, "economy_good_updated", e.Auth.Id, map[string]any{"good_id": row.Id})
		return http.StatusOK, map[string]any{
			"good":       goodsPayload(row),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// listAdminGoodsHandler serves GET /api/aerun/admin/shop/goods.
func listAdminGoodsHandler(e *core.RequestEvent) error {
	var rows []*core.Record
	if err := e.App.RecordQuery(economyGoodsCollection).
		OrderBy("sort_order ASC", "created ASC").
		All(&rows); err != nil {
		return internalError("failed to list goods", err)
	}
	items := make([]map[string]any, len(rows))
	for i, row := range rows {
		items[i] = goodsPayload(row)
	}
	return e.JSON(http.StatusOK, map[string]any{"items": items, "request_id": requestIDFrom(e)})
}

// grantItemToUser / revokeItemFromUser and grantAwardToUser /
// revokeAwardFromUser are the phase-4/6 seams. Until those tables land
// they are no-ops returning an error only when a delivery was actually
// requested against a missing definition — a shop good configured
// before its phase must not silently eat money.

// createCategoryHandler serves POST /api/aerun/admin/shop/categories.
func createShopCategoryHandler(e *core.RequestEvent) error {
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
		Slug          string         `json:"slug"`
		Title         map[string]any `json:"title"`
		BeneficiaryID string         `json:"beneficiary_id"`
		SortOrder     int            `json:"sort_order"`
		Enabled       bool           `json:"enabled"`
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		return validationError("invalid JSON body")
	}
	if strings.TrimSpace(f.Slug) == "" {
		return validationError("slug is required")
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		col, err := txApp.FindCollectionByNameOrId(economyCategoriesCollection)
		if err != nil {
			return 0, nil, internalError("categories collection unavailable", err)
		}
		row := core.NewRecord(col)
		row.Set("slug", strings.TrimSpace(f.Slug))
		row.Set("title", f.Title)
		row.Set("beneficiary_id", strings.TrimSpace(f.BeneficiaryID))
		row.Set("sort_order", f.SortOrder)
		row.Set("enabled", f.Enabled)
		if err := txApp.Save(row); err != nil {
			return 0, nil, internalError("failed to create category", err)
		}
		_ = recordAuditLog(txApp, "economy_category_created", e.Auth.Id, map[string]any{"category_id": row.Id})
		return http.StatusCreated, map[string]any{
			"category":   categoryPayload(row),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// listCategoriesHandler serves GET /api/aerun/shop/categories. A shop
// surface: empty while economy or the shop sub-toggle is off (admin
// category creation stays available for configure-before-enable).
func listShopCategoriesHandler(e *core.RequestEvent) error {
	if !loadEconomySettings(e.App).shopEnabled() {
		return e.JSON(http.StatusOK, map[string]any{"items": []any{}, "enabled": false, "request_id": requestIDFrom(e)})
	}
	var rows []*core.Record
	if err := e.App.RecordQuery(economyCategoriesCollection).
		AndWhere(dbx.HashExp{"enabled": true}).
		OrderBy("sort_order ASC", "created ASC").
		All(&rows); err != nil {
		return internalError("failed to list categories", err)
	}
	items := make([]map[string]any, len(rows))
	for i, row := range rows {
		items[i] = categoryPayload(row)
	}
	return e.JSON(http.StatusOK, map[string]any{"items": items, "enabled": true, "request_id": requestIDFrom(e)})
}

// myOrdersHandler serves GET /api/aerun/me/shop/orders: the caller's own
// purchases (as buyer) and gifts received.
func myOrdersHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	if !loadEconomySettings(e.App).shopEnabled() {
		return e.JSON(http.StatusOK, map[string]any{"items": []any{}, "enabled": false, "request_id": requestIDFrom(e)})
	}
	var rows []*core.Record
	if err := e.App.RecordQuery(economyOrdersCollection).
		AndWhere(dbx.Or(
			dbx.HashExp{"buyer_id": e.Auth.Id},
			dbx.HashExp{"recipient_id": e.Auth.Id},
		)).
		OrderBy("created DESC", "id DESC").
		Limit(200).
		All(&rows); err != nil {
		return internalError("failed to list orders", err)
	}
	items := make([]map[string]any, len(rows))
	for i, row := range rows {
		items[i] = orderPayload(row, e.Auth.Id)
	}
	return e.JSON(http.StatusOK, map[string]any{"items": items, "enabled": true, "request_id": requestIDFrom(e)})
}

// wearProfileFieldHandler serves POST /api/aerun/me/economy/wear
// {field_key, value}: re-wear an OWNED entitlement value (§6: потом можно
// переодевать купленное бесплатно). The server validates ownership —
// writing an unowned value is refused here even though the field is
// owner-locked from the profile form.
func wearProfileFieldHandler(e *core.RequestEvent) error {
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
		FieldKey string `json:"field_key"`
		Value    string `json:"value"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	fieldKey := strings.TrimSpace(form.FieldKey)
	if fieldKey == "" {
		return validationError("field_key is required")
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if _, err := requireShopEnabled(txApp); err != nil {
			return 0, nil, err
		}
		if !ownsProfileFieldValue(txApp, e.Auth.Id, fieldKey, form.Value) {
			return 0, nil, forbiddenError("you do not own this value")
		}
		if err := wearProfileFieldValue(txApp, e.Auth.Id, fieldKey, form.Value); err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"request_id": requestIDFrom(e)}, nil
	})
	return writeCommandResult(e, outcome, err)
}

func ownsProfileFieldValue(txApp core.App, userID, fieldKey, value string) bool {
	rows, err := txApp.FindAllRecords(economyEntitlementsCollection,
		dbx.HashExp{"user_id": userID, "kind": economyGoodProfileField, "key": fieldKey, "active": true})
	if err == nil {
		for _, row := range rows {
			if row.GetString("value") == value {
				return true
			}
		}
	}
	var orders []*core.Record
	orders, _ = txApp.FindAllRecords(economyOrdersCollection,
		dbx.HashExp{"recipient_id": userID, "status": economyOrderCompleted})
	for _, order := range orders {
		good, err := txApp.FindRecordById(economyGoodsCollection, order.GetString("good_id"))
		if err == nil && good != nil && good.GetString("kind") == economyGoodProfileField &&
			good.GetString("profile_field_key") == fieldKey && good.GetString("profile_field_value") == value {
			return true
		}
	}
	return false
}

// grantItemToUser is the phase-4 seam: mint an inventory instance.
// Implemented inside economy_inventory.go once item definitions exist.
func grantItemToUser(txApp core.App, userID, itemDefID, orderID string) error {
	return grantInventoryItem(txApp, userID, itemDefID, "shop", orderID)
}

// revokeItemFromUser is the phase-4 seam for sell-back/refund.
func revokeItemFromUser(txApp core.App, userID, itemDefID, orderID string) error {
	return revokeInventoryItem(txApp, userID, itemDefID, orderID)
}

// grantAwardToUser is the phase-6 seam.
func grantAwardToUser(txApp core.App, userID, awardDefID, source, sourceID, reason string) error {
	return grantAward(txApp, userID, awardDefID, source, sourceID, reason)
}

// revokeAwardFromUser is the phase-6 seam.
func revokeAwardFromUser(txApp core.App, userID, awardDefID, orderID string) error {
	return revokeAward(txApp, userID, awardDefID, "shop_refund", orderID)
}
