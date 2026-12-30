package pocketbase

// Economy inventory (CONCEPT_ECONOMY.md §7, phase 4): item definitions
// with rarity tiers, instances (stackable quantities / unique serials),
// provenance + ownership history, one-way gifts with notification,
// equipment shown in the profile (and in posts when the owner opts in).
// Trade is NOT built (owner ruling §13 п.6) — the `tradeable` flag on
// the definition is the reserved seam.

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

const (
	economyItemDefsCollection    = "economy_item_defs"
	economyRarityTiersCollection = "economy_rarity_tiers"
	economyItemsCollection       = "economy_items"
	economyItemHistoryCollection = "economy_item_history"

	economyItemOriginShop   = "shop"
	economyItemOriginGift   = "gift"
	economyItemOriginAdmin  = "admin"
	economyItemOriginRaffle = "raffle"
	economyItemOriginRule   = "rule"
)

func itemDefPayload(row *core.Record) map[string]any {
	return map[string]any{
		"id":            row.Id,
		"name":          decodeBilingual(row.Get("name")),
		"description":   decodeBilingual(row.Get("description")),
		"icon":          row.GetString("icon"),
		"image_url":     row.GetString("image_url"),
		"rarity_tier":   row.GetString("rarity_tier"),
		"attributes":    row.Get("attributes"),
		"stackable":     row.GetBool("stackable"),
		"can_gift":      row.GetBool("can_gift"),
		"tradeable":     row.GetBool("tradeable"),
		"sellable_back": row.GetBool("sellable_back"),
		"destructible":  row.GetBool("destructible"),
		"account_bound": row.GetBool("account_bound"),
		"equip_slot":    row.GetString("equip_slot"),
		"enabled":       row.GetBool("enabled"),
		"sort_order":    row.GetInt("sort_order"),
	}
}

func itemPayload(row *core.Record, def *core.Record) map[string]any {
	payload := map[string]any{
		"id":            row.Id,
		"item_def_id":   row.GetString("item_def_id"),
		"quantity":      row.GetInt("quantity"),
		"serial":        row.GetString("serial"),
		"origin":        row.GetString("origin"),
		"equipped_slot": row.GetString("equipped_slot"),
		"created":       row.GetDateTime("created").String(),
	}
	if def != nil {
		payload["def"] = itemDefPayload(def)
	}
	return payload
}

func rarityTierPayload(row *core.Record) map[string]any {
	return map[string]any{
		"id":         row.Id,
		"key":        row.GetString("key"),
		"label":      decodeBilingual(row.Get("label")),
		"color":      row.GetString("color"),
		"sort_order": row.GetInt("sort_order"),
	}
}

func appendItemHistory(txApp core.App, item *core.Record, fromUserID, toUserID string, quantity int, reason, originID string) error {
	col, err := txApp.FindCollectionByNameOrId(economyItemHistoryCollection)
	if err != nil {
		return internalError("item history collection unavailable", err)
	}
	row := core.NewRecord(col)
	row.Set("item_id", item.Id)
	row.Set("item_def_id", item.GetString("item_def_id"))
	row.Set("from_user_id", fromUserID)
	row.Set("to_user_id", toUserID)
	row.Set("quantity", quantity)
	row.Set("reason", reason)
	row.Set("origin_id", originID)
	return txApp.Save(row)
}

// loadItemDef loads one definition or nil when it does not exist.
func loadItemDef(app core.App, defID string) *core.Record {
	if defID == "" {
		return nil
	}
	def, err := app.FindRecordById(economyItemDefsCollection, defID)
	if err != nil || def == nil {
		return nil
	}
	return def
}

// loadItemDefsByIDs resolves a batch of definitions in one query so a
// page of items never pays one lookup per row.
func loadItemDefsByIDs(app core.App, ids []string) map[string]*core.Record {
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
	if err := app.RecordQuery(economyItemDefsCollection).
		AndWhere(dbx.In("id", inArgs...)).All(&rows); err != nil {
		return out
	}
	for _, row := range rows {
		out[row.Id] = row
	}
	return out
}

// grantInventoryItem mints (or tops up) an instance for an account.
// Stackables merge into one row by quantity; uniques get a fresh serial.
// Every grant appends a history row (provenance §7).
func grantInventoryItem(txApp core.App, userID, itemDefID, origin, originID string) error {
	def := loadItemDef(txApp, itemDefID)
	if def == nil {
		return validationError("unknown item definition")
	}
	if !def.GetBool("enabled") {
		return validationError("item definition is disabled")
	}
	col, err := txApp.FindCollectionByNameOrId(economyItemsCollection)
	if err != nil {
		return internalError("items collection unavailable", err)
	}
	if def.GetBool("stackable") {
		existing, ferr := txApp.FindFirstRecordByFilter(economyItemsCollection,
			"owner_id = {:u} && item_def_id = {:d} && destroyed = false",
			dbx.Params{"u": userID, "d": itemDefID})
		if ferr == nil && existing != nil {
			existing.Set("quantity", existing.GetInt("quantity")+1)
			if err := txApp.Save(existing); err != nil {
				return internalError("failed to top up item stack", err)
			}
			return appendItemHistory(txApp, existing, "", userID, 1, origin, originID)
		}
	}
	row := core.NewRecord(col)
	row.Set("owner_id", userID)
	row.Set("item_def_id", itemDefID)
	row.Set("quantity", 1)
	row.Set("origin", origin)
	row.Set("origin_id", originID)
	if err := txApp.Save(row); err != nil {
		return internalError("failed to grant item", err)
	}
	if !def.GetBool("stackable") {
		row.Set("serial", fmt.Sprintf("%s-%s", itemDefID, row.Id))
		if err := txApp.Save(row); err != nil {
			return internalError("failed to stamp item serial", err)
		}
	}
	return appendItemHistory(txApp, row, "", userID, 1, origin, originID)
}

// One origin can issue several items, including multiple units of the
// same stack. The history records the actual instance even for top-ups.
func deliveredItems(tx core.App, userID, origin, originID string) ([]string, error) {
	rows, err := tx.FindAllRecords(economyItemHistoryCollection, dbx.HashExp{"origin_id": originID, "reason": origin, "to_user_id": userID})
	if err != nil {
		return nil, err
	}
	var ids []string
	for _, row := range rows {
		ids = append(ids, row.GetString("item_id"))
	}
	return ids, nil
}

func revokeInventoryItems(tx core.App, userID, origin, originID string, ids []string) error {
	history, err := deliveredItems(tx, userID, origin, originID)
	if err != nil {
		return err
	}
	remaining := map[string]int{}
	for _, id := range history {
		remaining[id]++
	}
	if len(ids) == 0 || len(ids) != len(history) {
		return conflictError("missing item delivery history")
	}
	for _, id := range ids {
		if remaining[id] == 0 {
			return conflictError("item delivery does not match its origin")
		}
		remaining[id]--
		item, err := tx.FindRecordById(economyItemsCollection, id)
		if err != nil || item.GetString("owner_id") != userID || item.GetBool("destroyed") || item.GetInt("quantity") < 1 {
			return conflictError("delivered item is no longer owned")
		}
		left := item.GetInt("quantity") - 1
		item.Set("quantity", left)
		if left == 0 {
			item.Set("destroyed", true)
			item.Set("equipped_slot", "")
		}
		if err := tx.Save(item); err != nil {
			return err
		}
		if err := appendItemHistory(tx, item, userID, userID, 1, "revoke", originID); err != nil {
			return err
		}
	}
	return nil
}

// ---- Inventory reads -------------------------------------------------------

// itemDefsOf resolves the definitions for a slice of item rows.
func itemDefsOf(app core.App, rows []*core.Record) map[string]*core.Record {
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.GetString("item_def_id"))
	}
	return loadItemDefsByIDs(app, ids)
}

// inventoryEnabled gate: on-fetch sub-toggle + live account.
func finishedItemsQuery(app core.App, userID string) ([]*core.Record, error) {
	var rows []*core.Record
	err := app.RecordQuery(economyItemsCollection).
		AndWhere(dbx.HashExp{"owner_id": userID, "destroyed": false}).
		OrderBy("created ASC", "id ASC").
		All(&rows)
	return rows, err
}

// myInventoryHandler serves GET /api/aerun/me/economy/inventory.
func myInventoryHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	settings := loadEconomySettings(e.App)
	if !settings.InventoryEnabled {
		return e.JSON(http.StatusOK, map[string]any{"items": []any{}, "enabled": false, "request_id": requestIDFrom(e)})
	}
	rows, err := finishedItemsQuery(e.App, e.Auth.Id)
	if err != nil {
		return internalError("failed to list inventory", err)
	}
	defs := itemDefsOf(e.App, rows)
	items := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		items = append(items, itemPayload(row, defs[row.GetString("item_def_id")]))
	}
	return e.JSON(http.StatusOK, map[string]any{
		"items": items, "enabled": true, "request_id": requestIDFrom(e),
	})
}

// userInventoryHandler serves GET /api/aerun/users/{id}/economy/inventory:
// the public twin — every NON-destroyed item of an account (inventory is
// a public showcase §7; the balance stays separately visibility-gated).
func userInventoryHandler(e *core.RequestEvent) error {
	userID := strings.TrimSpace(e.Request.PathValue("id"))
	if userID == "" {
		return validationError("user identifier is required")
	}
	settings := loadEconomySettings(e.App)
	if !settings.InventoryEnabled {
		return e.JSON(http.StatusOK, map[string]any{"items": []any{}, "enabled": false, "request_id": requestIDFrom(e)})
	}
	owner, err := e.App.FindRecordById(usersCollectionName, userID)
	if err != nil || owner == nil || isUserDeleted(owner) {
		return notFoundError("user not found")
	}
	rows, err := finishedItemsQuery(e.App, userID)
	if err != nil {
		return internalError("failed to list inventory", err)
	}
	defs := itemDefsOf(e.App, rows)
	items := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		items = append(items, itemPayload(row, defs[row.GetString("item_def_id")]))
	}
	return e.JSON(http.StatusOK, map[string]any{
		"items": items, "enabled": true, "request_id": requestIDFrom(e),
	})
}

// listRarityTiersHandler serves GET /api/aerun/economy/rarity-tiers.
// Rarity tiers belong to the inventory system: while it is off the
// public list is empty (admin creation stays available for
// configure-before-enable).
func listRarityTiersHandler(e *core.RequestEvent) error {
	if !loadEconomySettings(e.App).InventoryEnabled {
		return e.JSON(http.StatusOK, map[string]any{"items": []any{}, "enabled": false, "request_id": requestIDFrom(e)})
	}
	var rows []*core.Record
	if err := e.App.RecordQuery(economyRarityTiersCollection).
		OrderBy("sort_order ASC", "created ASC").All(&rows); err != nil {
		return internalError("failed to list rarity tiers", err)
	}
	items := make([]map[string]any, len(rows))
	for i, row := range rows {
		items[i] = rarityTierPayload(row)
	}
	return e.JSON(http.StatusOK, map[string]any{"items": items, "enabled": true, "request_id": requestIDFrom(e)})
}

// ---- Gift ------------------------------------------------------------------

// resolveAccountByNickname resolves an account id from a nickname (for
// the shop gift prompt, which asks for a nickname but the API takes an
// id). Normalized server-side, deleted accounts excluded.
func resolveAccountByNickname(app core.App, nickname string) string {
	key := auth.NormalizeNickname(nickname)
	if key == "" {
		return ""
	}
	var rows []*core.Record
	if err := app.RecordQuery(usersCollectionName).
		AndWhere(dbx.HashExp{"nickname_normalized": key}).
		AndWhere(notDeletedUsersExpr()).
		Limit(1).All(&rows); err != nil || len(rows) == 0 {
		return ""
	}
	return rows[0].Id
}

// giftItemHandler serves POST /api/aerun/me/economy/items/{id}/gift
// {recipient_id, quantity?, message?}: one-way transfer (§7). Stackables
// move N units (split or merge); uniques move whole. History + a
// notification to the recipient are written in the same transaction.
func giftItemHandler(e *core.RequestEvent) error {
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
		RecipientID string `json:"recipient_id"`
		Quantity    int    `json:"quantity"`
		Message     string `json:"message"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	itemID := e.Request.PathValue("id")
	recipientID := strings.TrimSpace(form.RecipientID)
	if recipientID == "" {
		return validationError("recipient_id is required")
	}
	if recipientID == e.Auth.Id {
		return validationError("you cannot gift an item to yourself")
	}
	quantity := form.Quantity
	if quantity <= 0 {
		quantity = 1
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if _, err := requireInventoryEnabled(txApp); err != nil {
			return 0, nil, err
		}
		item, err := txApp.FindRecordById(economyItemsCollection, itemID)
		if err != nil || item == nil || item.GetBool("destroyed") {
			return 0, nil, notFoundError("item not found")
		}
		if item.GetString("owner_id") != e.Auth.Id {
			return 0, nil, forbiddenError("this item is not yours")
		}
		def := loadItemDef(txApp, item.GetString("item_def_id"))
		if def == nil {
			return 0, nil, validationError("unknown item definition")
		}
		if !def.GetBool("can_gift") {
			return 0, nil, validationError("this item cannot be gifted")
		}
		if def.GetBool("account_bound") {
			return 0, nil, validationError("this item is bound to your account")
		}
		recipient, err := txApp.FindRecordById(usersCollectionName, recipientID)
		if err != nil || recipient == nil {
			// The UI asks for a nickname; accept it here too.
			if resolved := resolveAccountByNickname(txApp, recipientID); resolved != "" {
				recipientID = resolved
				recipient, err = txApp.FindRecordById(usersCollectionName, recipientID)
			}
		}
		if err != nil || recipient == nil || isUserDeleted(recipient) {
			return 0, nil, notFoundError("recipient not found")
		}
		if recipientID == e.Auth.Id {
			return 0, nil, validationError("you cannot gift an item to yourself")
		}
		if recipient.GetString("status") == "banned" {
			return 0, nil, forbiddenError("a banned account cannot receive items")
		}
		owned := item.GetInt("quantity")
		if quantity > owned {
			return 0, nil, validationError("you do not own that many units")
		}
		col, err := txApp.FindCollectionByNameOrId(economyItemsCollection)
		if err != nil {
			return 0, nil, internalError("items collection unavailable", err)
		}
		giftedRow := item
		if def.GetBool("stackable") {
			// Split: the sender keeps the remainder; the recipient gets a
			// fresh row (merged into their own stack when they have one).
			left := owned - quantity
			if left <= 0 {
				item.Set("quantity", 0)
				item.Set("destroyed", true)
				item.Set("equipped_slot", "")
			} else {
				item.Set("quantity", left)
			}
			if err := txApp.Save(item); err != nil {
				return 0, nil, internalError("failed to debit the item stack", err)
			}
			existing, ferr := txApp.FindFirstRecordByFilter(economyItemsCollection,
				"owner_id = {:u} && item_def_id = {:d} && destroyed = false",
				dbx.Params{"u": recipientID, "d": item.GetString("item_def_id")})
			if ferr == nil && existing != nil {
				existing.Set("quantity", existing.GetInt("quantity")+quantity)
				if err := txApp.Save(existing); err != nil {
					return 0, nil, internalError("failed to credit the item stack", err)
				}
				giftedRow = existing
			} else {
				giftedRow = core.NewRecord(col)
				giftedRow.Set("owner_id", recipientID)
				giftedRow.Set("item_def_id", item.GetString("item_def_id"))
				giftedRow.Set("quantity", quantity)
				giftedRow.Set("origin", economyItemOriginGift)
				giftedRow.Set("origin_id", e.Auth.Id)
				if err := txApp.Save(giftedRow); err != nil {
					return 0, nil, internalError("failed to credit the gift", err)
				}
			}
		} else {
			if quantity != 1 {
				return 0, nil, validationError("a unique item moves whole")
			}
			item.Set("owner_id", recipientID)
			item.Set("equipped_slot", "")
			if err := txApp.Save(item); err != nil {
				return 0, nil, internalError("failed to transfer the item", err)
			}
		}
		if err := appendItemHistory(txApp, giftedRow, e.Auth.Id, recipientID, quantity, economyItemOriginGift, e.Auth.Id); err != nil {
			return 0, nil, err
		}
		_, _ = createNotification(txApp, recipientID, e.Auth.Id, "economy_item_gift", "Economy: you received an item",
			map[string]any{
				"item_id":     giftedRow.Id,
				"item_def_id": item.GetString("item_def_id"),
				"item_name":   bilingualPayload(def.Get("name")),
				"quantity":    quantity,
				"message":     strings.TrimSpace(form.Message),
			})
		return http.StatusOK, map[string]any{
			"item":       itemPayload(giftedRow, def),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// ---- Equip + show-in-posts opt-in -------------------------------------------

// economyShowEquippedKey is the users.settings key of the owner's
// opt-in: equipped items appear in posts only when this is true (§7).
const economyShowEquippedKey = "economy_show_equipped_in_posts"

// equippedItemsOf returns an account's equipped instances with their
// definitions (one query over items, one batched look-up of defs).
func equippedItemsOf(app core.App, userID string) []map[string]any {
	var rows []*core.Record
	if err := app.RecordQuery(economyItemsCollection).
		AndWhere(dbx.HashExp{"owner_id": userID, "destroyed": false}).
		OrderBy("created ASC", "id ASC").All(&rows); err != nil {
		return nil
	}
	worn := rows[:0]
	for _, row := range rows {
		if row.GetString("equipped_slot") != "" {
			worn = append(worn, row)
		}
	}
	if len(worn) == 0 {
		return nil
	}
	defs := itemDefsOf(app, worn)
	out := make([]map[string]any, 0, len(worn))
	for _, row := range worn {
		out = append(out, itemPayload(row, defs[row.GetString("item_def_id")]))
	}
	return out
}

// showEquippedInPosts reads the owner's opt-in from users.settings
// (default false — equipped items stay profile-only until opted in).
func showEquippedInPosts(app core.App, userID string) bool {
	rec, err := app.FindRecordById(usersCollectionName, userID)
	if err != nil || rec == nil {
		return false
	}
	settings, err := decodeSettings(rec)
	if err != nil {
		return false
	}
	v, _ := settings[economyShowEquippedKey].(bool)
	return v
}

// equipItemHandler serves POST /api/aerun/me/economy/items/{id}/equip
// {slot?}: equips into the definition's slot. One equipped item per
// slot per account — equipping evicts the current holder.
func equipItemHandler(e *core.RequestEvent) error {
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
		Slot string `json:"slot"`
	}
	if len(strings.TrimSpace(string(raw))) > 0 {
		if err := json.Unmarshal(raw, &form); err != nil {
			return validationError("invalid JSON body")
		}
	}
	itemID := e.Request.PathValue("id")
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if _, err := requireInventoryEnabled(txApp); err != nil {
			return 0, nil, err
		}
		item, err := txApp.FindRecordById(economyItemsCollection, itemID)
		if err != nil || item == nil || item.GetBool("destroyed") {
			return 0, nil, notFoundError("item not found")
		}
		if item.GetString("owner_id") != e.Auth.Id {
			return 0, nil, forbiddenError("this item is not yours")
		}
		def := loadItemDef(txApp, item.GetString("item_def_id"))
		slot := strings.TrimSpace(form.Slot)
		if slot == "" && def != nil {
			slot = def.GetString("equip_slot")
		}
		if slot == "" {
			return 0, nil, validationError("this item has no equip slot")
		}
		if def != nil && def.GetString("equip_slot") != "" && slot != def.GetString("equip_slot") {
			return 0, nil, validationError("slot does not match the item definition")
		}
		var holders []*core.Record
		_ = txApp.RecordQuery(economyItemsCollection).
			AndWhere(dbx.HashExp{"owner_id": e.Auth.Id, "equipped_slot": slot, "destroyed": false}).
			All(&holders)
		for _, holder := range holders {
			if holder.Id != item.Id {
				holder.Set("equipped_slot", "")
				if err := txApp.Save(holder); err != nil {
					return 0, nil, internalError("failed to unequip the previous holder", err)
				}
			}
		}
		item.Set("equipped_slot", slot)
		if err := txApp.Save(item); err != nil {
			return 0, nil, internalError("failed to equip the item", err)
		}
		return http.StatusOK, map[string]any{
			"item":       itemPayload(item, def),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// unequipItemHandler serves POST /api/aerun/me/economy/items/{id}/unequip.
func unequipItemHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	itemID := e.Request.PathValue("id")
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if _, err := requireInventoryEnabled(txApp); err != nil {
			return 0, nil, err
		}
		item, err := txApp.FindRecordById(economyItemsCollection, itemID)
		if err != nil || item == nil {
			return 0, nil, notFoundError("item not found")
		}
		if item.GetString("owner_id") != e.Auth.Id {
			return 0, nil, forbiddenError("this item is not yours")
		}
		item.Set("equipped_slot", "")
		if err := txApp.Save(item); err != nil {
			return 0, nil, internalError("failed to unequip the item", err)
		}
		return http.StatusOK, map[string]any{
			"item":       itemPayload(item, loadItemDef(txApp, item.GetString("item_def_id"))),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// setShowEquippedHandler serves POST /api/aerun/me/economy/show-equipped
// {show: bool}: the owner's opt-in. Written by MERGE — the generic
// settings write replaces the object wholesale and must not clobber it.
func setShowEquippedHandler(e *core.RequestEvent) error {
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
		Show bool `json:"show"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if _, err := requireInventoryEnabled(txApp); err != nil {
			return 0, nil, err
		}
		rec, err := txApp.FindRecordById(usersCollectionName, e.Auth.Id)
		if err != nil || rec == nil {
			return 0, nil, notFoundError("account not found")
		}
		settings, err := decodeSettings(rec)
		if err != nil || settings == nil {
			settings = map[string]any{}
		}
		settings[economyShowEquippedKey] = form.Show
		serialized, err := json.Marshal(settings)
		if err != nil {
			return 0, nil, internalError("settings could not be serialised", err)
		}
		rec.Set("settings", serialized)
		if err := txApp.Save(rec); err != nil {
			return 0, nil, internalError("failed to save the setting", err)
		}
		return http.StatusOK, map[string]any{
			"show_equipped_in_posts": form.Show,
			"request_id":             requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// ---- Admin CRUD: item definitions & rarity tiers ----------------------------

type itemDefForm struct {
	Name         map[string]any `json:"name"`
	Description  map[string]any `json:"description"`
	Icon         string         `json:"icon"`
	ImageURL     string         `json:"image_url"`
	RarityTier   string         `json:"rarity_tier"`
	Attributes   any            `json:"attributes"`
	Stackable    bool           `json:"stackable"`
	CanGift      bool           `json:"can_gift"`
	Tradeable    bool           `json:"tradeable"`
	SellableBack bool           `json:"sellable_back"`
	Destructible bool           `json:"destructible"`
	AccountBound bool           `json:"account_bound"`
	EquipSlot    string         `json:"equip_slot"`
	Enabled      bool           `json:"enabled"`
	SortOrder    int            `json:"sort_order"`
}

func applyItemDefForm(row *core.Record, f *itemDefForm) {
	row.Set("name", f.Name)
	row.Set("description", f.Description)
	row.Set("icon", strings.TrimSpace(f.Icon))
	row.Set("image_url", strings.TrimSpace(f.ImageURL))
	row.Set("rarity_tier", strings.TrimSpace(f.RarityTier))
	if f.Attributes != nil {
		row.Set("attributes", f.Attributes)
	}
	row.Set("stackable", f.Stackable)
	row.Set("can_gift", f.CanGift)
	row.Set("tradeable", f.Tradeable)
	row.Set("sellable_back", f.SellableBack)
	row.Set("destructible", f.Destructible)
	row.Set("account_bound", f.AccountBound)
	row.Set("equip_slot", strings.TrimSpace(f.EquipSlot))
	row.Set("enabled", f.Enabled)
	row.Set("sort_order", f.SortOrder)
}

func readItemDefForm(e *core.RequestEvent) (itemDefForm, error) {
	var f itemDefForm
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return f, err
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		return f, validationError("invalid JSON body")
	}
	if len(f.Name) == 0 {
		return f, validationError("name is required")
	}
	return f, nil
}

// createItemDefHandler serves POST /api/aerun/admin/economy/items.
func createItemDefHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	f, err := readItemDefForm(e)
	if err != nil {
		return err
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		col, err := txApp.FindCollectionByNameOrId(economyItemDefsCollection)
		if err != nil {
			return 0, nil, internalError("item definitions collection unavailable", err)
		}
		row := core.NewRecord(col)
		applyItemDefForm(row, &f)
		if err := txApp.Save(row); err != nil {
			return 0, nil, internalError("failed to create item definition", err)
		}
		_ = recordAuditLog(txApp, "economy_item_created", e.Auth.Id, map[string]any{"item_def_id": row.Id})
		return http.StatusCreated, map[string]any{
			"item_def":   itemDefPayload(row),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// updateItemDefHandler serves PATCH /api/aerun/admin/economy/items/{id}.
func updateItemDefHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	f, err := readItemDefForm(e)
	if err != nil {
		return err
	}
	id := e.Request.PathValue("id")
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		row, err := txApp.FindRecordById(economyItemDefsCollection, id)
		if err != nil || row == nil {
			return 0, nil, notFoundError("item definition not found")
		}
		applyItemDefForm(row, &f)
		if err := txApp.Save(row); err != nil {
			return 0, nil, internalError("failed to update item definition", err)
		}
		_ = recordAuditLog(txApp, "economy_item_updated", e.Auth.Id, map[string]any{"item_def_id": row.Id})
		return http.StatusOK, map[string]any{
			"item_def":   itemDefPayload(row),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// listItemDefsAdminHandler serves GET /api/aerun/admin/economy/items.
func listItemDefsAdminHandler(e *core.RequestEvent) error {
	var rows []*core.Record
	if err := e.App.RecordQuery(economyItemDefsCollection).
		OrderBy("sort_order ASC", "created ASC").All(&rows); err != nil {
		return internalError("failed to list item definitions", err)
	}
	items := make([]map[string]any, len(rows))
	for i, row := range rows {
		items[i] = itemDefPayload(row)
	}
	return e.JSON(http.StatusOK, map[string]any{"items": items, "request_id": requestIDFrom(e)})
}

// adminGrantItemHandler serves POST /api/aerun/admin/economy/items/grant
// {user_id, item_def_id, quantity?}: manual mint (§4-adjacent staff
// grant; audited, origin=admin).
func adminGrantItemHandler(e *core.RequestEvent) error {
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
		UserID    string `json:"user_id"`
		ItemDefID string `json:"item_def_id"`
		Quantity  int    `json:"quantity"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	if strings.TrimSpace(form.UserID) == "" || strings.TrimSpace(form.ItemDefID) == "" {
		return validationError("user_id and item_def_id are required")
	}
	quantity := form.Quantity
	if quantity <= 0 {
		quantity = 1
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if _, err := requireInventoryEnabled(txApp); err != nil {
			return 0, nil, err
		}
		target, err := txApp.FindRecordById(usersCollectionName, strings.TrimSpace(form.UserID))
		if err != nil || target == nil || isUserDeleted(target) {
			return 0, nil, notFoundError("user not found")
		}
		for i := 0; i < quantity; i++ {
			if err := grantInventoryItem(txApp, target.Id, form.ItemDefID, economyItemOriginAdmin, e.Auth.Id); err != nil {
				return 0, nil, err
			}
		}
		_ = recordAuditLog(txApp, "economy_item_granted", e.Auth.Id, map[string]any{
			"user_id": target.Id, "item_def_id": form.ItemDefID, "quantity": quantity,
		})
		itemName := map[string]string{}
		if def := loadItemDef(txApp, form.ItemDefID); def != nil {
			itemName = bilingualPayload(def.Get("name"))
		}
		_, _ = createNotification(txApp, target.Id, e.Auth.Id, "economy_item_gift", "Economy: you received an item",
			map[string]any{"item_def_id": form.ItemDefID, "item_name": itemName, "quantity": quantity, "message": ""})
		return http.StatusOK, map[string]any{"request_id": requestIDFrom(e)}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// createRarityTierHandler serves POST /api/aerun/admin/economy/rarity-tiers.
func createRarityTierHandler(e *core.RequestEvent) error {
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
		Key       string         `json:"key"`
		Label     map[string]any `json:"label"`
		Color     string         `json:"color"`
		SortOrder int            `json:"sort_order"`
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		return validationError("invalid JSON body")
	}
	if strings.TrimSpace(f.Key) == "" {
		return validationError("key is required")
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		col, err := txApp.FindCollectionByNameOrId(economyRarityTiersCollection)
		if err != nil {
			return 0, nil, internalError("rarity tiers collection unavailable", err)
		}
		row := core.NewRecord(col)
		row.Set("key", strings.TrimSpace(f.Key))
		row.Set("label", f.Label)
		row.Set("color", strings.TrimSpace(f.Color))
		row.Set("sort_order", f.SortOrder)
		if err := txApp.Save(row); err != nil {
			return 0, nil, internalError("failed to create rarity tier", err)
		}
		_ = recordAuditLog(txApp, "economy_rarity_tier_created", e.Auth.Id, map[string]any{"tier_id": row.Id})
		return http.StatusCreated, map[string]any{
			"tier":       rarityTierPayload(row),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}
