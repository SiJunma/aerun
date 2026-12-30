package pocketbase

// Economy module, phase 1 core (CONCEPT_ECONOMY.md §12 phase 1):
// settings, the ledger engine, manual grants/debits and the journal.
//
// THE LEDGER IS THE SOURCE OF TRUTH (§1, §4). `users.economy_balance` and
// `users.economy_earned_total` are cached projections — exactly like
// posts_count and reputation — and the ONLY writer of them is
// applyLedgerLeg below, inside the caller's runCommand transaction. No
// handler edits a balance directly: a grant, a clawback, a purchase and a
// reversal all land as ledger rows first, and the projection moves in the
// same transaction or not at all.
//
// Double-spend safety is structural, not hopeful: command transactions
// are serialised by forumCommandMu (one SQLite writer), and every
// spender checks (balance − active holds) and writes its hold/row inside
// that same transaction. Two parallel purchases therefore cannot both
// pass — the second one reads the projection the first one already moved.
//
// Loads: loadEconomySettings reads the singleton economy_settings row
// (migration 1799300000) and clamps it the way loadForumSettings clamps
// forum_settings; a missing row or collection yields the seeded defaults
// (a forum whose economy row was lost serves the defaults instead of
// erroring every money surface). The master toggles live on
// forum_settings (`enable_economy`, since the gamification split
// 1800800000 `enable_rewards` for awards, and since the inventory
// split 1801800000 `enable_inventory` for items — written through
// the generic admin settings write); loadEconomySettings combines both
// rows, so "which systems are on" is one answer every surface agrees
// on. The shop is not a system of its own: it lives only while the
// economy is on AND its `enable_shop` sub-toggle is on.

import (
	"encoding/csv"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/router"

	"github.com/SiJunma/aerun/backend/internal/auth"
	"github.com/SiJunma/aerun/backend/internal/economy"
)

const (
	economySettingsCollection = "economy_settings"
	economyLedgerCollection   = "economy_ledger"
	economyHoldsCollection    = "economy_holds"
	economySettingsRowID      = "economyconfig01"

	economyLedgerStatusPending   = "pending"
	economyLedgerStatusCompleted = "completed"
	economyLedgerStatusRejected  = "rejected"
	economyLedgerStatusCancelled = "cancelled"
	economyLedgerStatusExpired   = "expired"
	economyLedgerStatusReversed  = "reversed"

	economyHoldStatusActive   = "active"
	economyHoldStatusReleased = "released"
	economyHoldStatusSettled  = "settled"
	economyHoldStatusExpired  = "expired"

	economySourceAdmin    = "admin"
	economySourceTransfer = "transfer"
	economySourceShop     = "shop"
	economySourceRule     = "rule"
	economySourceAward    = "award"
	economySourceGift     = "gift"
	economySourceTrade    = "trade"

	// economyWelcomeIdempotencyPrefix keys the starting-balance grant of
	// one account, so a retried registration hook or a second activation
	// pass can never mint it twice.
	economyWelcomeIdempotencyPrefix = "welcome:"
	// economyBulkGrantPrefix keys the one-off bulk issue to existing
	// accounts (§3): one logical operation, one key per account.
	economyBulkGrantPrefix = "bulk:"
)

// economySettings is the effective, clamped economy configuration.
type economySettings struct {
	// Enabled is the economy master toggle from
	// forum_settings.enable_economy. False freezes the economy's public
	// surfaces and mutations (currency, wallet, journal mutations,
	// transfers/widgets, redeem codes, the shop); the data (ledger,
	// balances, holds) is untouched and the admin section stays
	// visible for configuration.
	Enabled bool
	// RewardsEnabled is the rewards master toggle from
	// forum_settings.enable_rewards: AWARDS only. Independent of
	// Enabled and InventoryEnabled in both directions — manual award
	// grants and the profile awards card work with the economy and
	// the inventory off, and they work with rewards off.
	RewardsEnabled bool
	// InventoryEnabled is the inventory master toggle from
	// forum_settings.enable_inventory (migration 1801800000): item
	// definitions, inventories, gifts, equipment and the equipped
	// showcase, independent of the economy and of rewards. Seeded
	// from enable_rewards by the migration, so an upgrade never
	// freezes a live inventory.
	InventoryEnabled bool
	// AchievementsEnabled is the achievements master toggle from
	// forum_settings.enable_achievements (migration 1800900000):
	// badges, independent of both other systems. It rides this
	// loader so "which gamification systems are on" stays one answer
	// every surface agrees on.
	AchievementsEnabled bool

	Names  economy.CurrencyNames
	Symbol string
	// IconMode is "text" or "image" (owner, 2026-12-30); IconPosition
	// is "before" or "after" the number. IconEmoji/IconColor are legacy
	// columns, read only so old rows derive a sensible mode/text.
	IconMode      string
	IconPosition  string
	IconEmoji     string
	IconURL       string
	IconColor     string
	ShowInPosts   bool
	ShowInMembers bool
	ShowInNavbar  bool

	BalanceVisibility  economy.BalanceVisibility
	StartingBalance    int
	MaxTransferAmount  int // 0 = unlimited
	DailyTransferLimit int // 0 = unlimited

	EnableTransfers bool
	// EnableShop is a sub-toggle OF THE ECONOMY: the shop is active
	// only while Enabled && EnableShop (see shopEnabled).
	EnableShop bool
	// EnableAutomation gates the shared rules engine — neither the
	// economy's nor the rewards' own toggle. A rule fires while
	// automation is on and at least one of its reward legs belongs to
	// an enabled system; legs of a disabled system are skipped.
	EnableAutomation bool

	// ForumTimezone is the general forum timezone (PLAN_TOP_PAGE.md
	// §2), read from forum_settings — it used to live in
	// economy_settings while only economy day boundaries consumed
	// it. The old column is dormant and unread.
	ForumTimezone string
}

// forumLocation resolves the configured forum timezone, falling back to
// UTC for an unknown name (a broken setting must degrade the day
// boundary, never crash a rule evaluation).
func (s economySettings) forumLocation() *time.Location {
	if s.ForumTimezone == "" {
		return time.UTC
	}
	if loc, err := time.LoadLocation(s.ForumTimezone); err == nil {
		return loc
	}
	return time.UTC
}

// loadEconomySettings reads the economy singleton and the master toggle,
// clamped. A pre-migration database (no economy_settings collection, no
// enable_economy column) reads as feature-off with seeded defaults — the
// feature simply does not exist there yet, which is the correct answer.
func loadEconomySettings(app core.App) economySettings {
	settings := economySettings{
		Names:             economy.DefaultCurrencyNames(),
		BalanceVisibility: economy.BalanceVisibilityMembers,
		ShowInPosts:       true,
		EnableTransfers:   true,
		EnableShop:        true,
		EnableAutomation:  true,
		ForumTimezone:     "UTC",
	}
	forum := loadForumSettings(app)
	settings.ForumTimezone = forum.ForumTimezone
	settings.Enabled = forum.EnableEconomy
	settings.RewardsEnabled = forum.EnableRewards
	settings.InventoryEnabled = forum.EnableInventory
	settings.AchievementsEnabled = forum.EnableAchievements
	record, err := app.FindRecordById(economySettingsCollection, economySettingsRowID)
	if err != nil || record == nil {
		return settings
	}
	settings.Names = economy.CurrencyNames{
		RUOne:   record.GetString("name_ru_one"),
		RUfew:   record.GetString("name_ru_few"),
		RUMany:  record.GetString("name_ru_many"),
		ENOne:   record.GetString("name_en_one"),
		ENOther: record.GetString("name_en_other"),
	}
	settings.Symbol = strings.TrimSpace(record.GetString("symbol"))
	settings.IconEmoji = strings.TrimSpace(record.GetString("icon_emoji"))
	settings.IconURL = strings.TrimSpace(record.GetString("icon_url"))
	settings.IconColor = strings.TrimSpace(record.GetString("icon_color"))
	settings.IconMode = strings.TrimSpace(record.GetString("icon_mode"))
	if settings.IconMode != "text" && settings.IconMode != "image" {
		// Pre-1802000000 row: derive from what was configured.
		if settings.IconURL != "" {
			settings.IconMode = "image"
		} else {
			settings.IconMode = "text"
			if settings.Symbol == "" {
				settings.Symbol = settings.IconEmoji
			}
		}
	}
	settings.IconPosition = strings.TrimSpace(record.GetString("icon_position"))
	if settings.IconPosition != "after" {
		settings.IconPosition = "before"
	}
	settings.ShowInPosts = record.GetBool("show_in_posts")
	settings.ShowInMembers = record.GetBool("show_in_members")
	settings.ShowInNavbar = record.GetBool("show_in_navbar")
	if v := economy.BalanceVisibility(strings.TrimSpace(record.GetString("balance_visibility"))); v.IsValid() {
		settings.BalanceVisibility = v
	}
	if n := record.GetInt("starting_balance"); n > 0 {
		settings.StartingBalance = min(n, economy.HardMaxAmount)
	}
	if n := record.GetInt("max_transfer_amount"); n > 0 && n <= economy.HardMaxAmount {
		settings.MaxTransferAmount = n
	}
	if n := record.GetInt("daily_transfer_limit"); n > 0 && n <= economy.HardMaxAmount {
		settings.DailyTransferLimit = n
	}
	// enable_inventory / enable_awards columns still exist in THIS row
	// but are deliberately NOT read any more (1800800000): the master
	// toggles live on forum_settings (enable_rewards / the same-named
	// enable_inventory there is a different column, 1801800000).
	settings.EnableTransfers = record.GetBool("enable_transfers")
	settings.EnableShop = record.GetBool("enable_shop")
	settings.EnableAutomation = record.GetBool("enable_automation")
	return settings
}

// economyReaderOf builds the visibility reader for one wallet owner from
// the caller's access context. IsStaff is the gamification-staff
// question (either of the pair of keys); owner compares
// the caller id to the wallet owner. A guest answers false everywhere
// except visibility=all, which CanViewBalance handles itself.
func economyReaderOf(acc AccessContext, callerID, ownerID string) economy.Reader {
	isOwner := callerID != "" && ownerID != "" && callerID == ownerID
	isStaff := isEconomyAdmin(acc)
	return economy.Reader{
		Authenticated: callerID != "",
		IsOwner:       isOwner,
		IsStaff:       isStaff,
	}
}

// ledgerLeg is one wallet movement inside a command transaction. The
// writer (applyLedgerLeg) is the single place a balance projection moves.
//
// Amount is signed from the wallet's point of view (positive = this
// wallet gains). For a two-wallet movement the caller writes two legs
// (sender −X, recipient +X) sharing source/source_id; each leg snapshots
// its own wallet's balance_after/earned_after (§15.8 п.2).
type ledgerLeg struct {
	Type           string
	InitiatorID    string
	SenderID       string
	RecipientID    string
	WalletID       string // whose projection moves (must be sender or recipient; empty sender leg = mint)
	Amount         int    // signed, from WalletID's point of view
	CountsAsEarned bool   // credit is income for earned_total (§15.8 п.1)
	Source         string
	SourceID       string
	Reason         string
	IdempotencyKey string
	ReversesID     string
	Status         string // default completed
	ExpiresAt      time.Time
	HoldID         string
	RuleSnapshot   string
	Force          bool // admin force below zero (§4) — the only negative path
}

// applyLedgerLeg writes ONE ledger row and moves the wallet projection in
// the same transaction. Idempotent keys: when IdempotencyKey is set and a
// completed row already carries it, that row is returned unchanged and no
// projection moves — a repeated logical mutation replays its original
// result (brief invariant), never a second mint.
//
// The balance check happens HERE, against the projection row just loaded
// inside the serialised command transaction, so "check + debit" is one
// atomic operation by construction. A failed check returns an error and
// rolls the whole caller transaction back.
func applyLedgerLeg(txApp core.App, leg ledgerLeg) (*core.Record, error) {
	if leg.WalletID == "" {
		return nil, internalError("ledger leg without a wallet", nil)
	}
	if leg.Status == "" {
		leg.Status = economyLedgerStatusCompleted
	}
	wallet, err := txApp.FindRecordById(usersCollectionName, leg.WalletID)
	if err != nil || wallet == nil {
		return nil, internalError("economy wallet owner not found", err)
	}
	if leg.IdempotencyKey != "" {
		if existing, err := findLedgerByIdempotencyKey(txApp, leg.IdempotencyKey); err == nil && existing != nil {
			return existing, nil
		}
	}
	before := wallet.GetInt("economy_balance")
	earnedBefore := wallet.GetInt("economy_earned_total")
	next, err := economy.ApplyDelta(before, leg.Amount, leg.Force)
	if err != nil {
		if err == economy.ErrNegativeBalance {
			return nil, conflictError("insufficient funds")
		}
		return nil, validationError(err.Error())
	}
	earnedNext := earnedBefore
	if leg.Amount > 0 && leg.CountsAsEarned {
		earnedNext += leg.Amount
	}

	col, err := txApp.FindCollectionByNameOrId(economyLedgerCollection)
	if err != nil {
		return nil, internalError("economy_ledger collection unavailable", err)
	}
	row := core.NewRecord(col)
	row.Set("owner_id", leg.WalletID)
	row.Set("type", leg.Type)
	row.Set("status", leg.Status)
	row.Set("currency_id", economy.CurrencyIDMain)
	row.Set("initiator_id", leg.InitiatorID)
	row.Set("sender_id", leg.SenderID)
	row.Set("recipient_id", leg.RecipientID)
	row.Set("amount", leg.Amount)
	row.Set("balance_after", next)
	row.Set("earned_after", earnedNext)
	row.Set("source", leg.Source)
	row.Set("source_id", leg.SourceID)
	row.Set("reason", leg.Reason)
	row.Set("idempotency_key", leg.IdempotencyKey)
	row.Set("reverses_id", leg.ReversesID)
	row.Set("hold_id", leg.HoldID)
	row.Set("rule_snapshot", leg.RuleSnapshot)
	if !leg.ExpiresAt.IsZero() {
		row.Set("expires_at", leg.ExpiresAt)
	}
	if err := txApp.Save(row); err != nil {
		if leg.IdempotencyKey != "" {
			// Lost the unique race: the winner's row is the answer.
			if existing, ferr := findLedgerByIdempotencyKey(txApp, leg.IdempotencyKey); ferr == nil && existing != nil {
				return existing, nil
			}
		}
		return nil, internalError("failed to write ledger row", err)
	}

	wallet.Set("economy_balance", next)
	wallet.Set("economy_earned_total", earnedNext)
	if err := txApp.Save(wallet); err != nil {
		return nil, internalError("failed to update wallet projection", err)
	}
	// ACHIEVEMENTS SEAM: an earned credit is the currency_earned
	// event. Best-effort (an unlock failure never rolls the ledger
	// back); the payload currency leg of an unlock re-enters here and
	// may chain further currency_earned rungs — finite, because each
	// rung's unlock row is inserted before its payload pays.
	if leg.Amount > 0 && leg.CountsAsEarned && loadForumSettings(txApp).EnableAchievements {
		if err := evaluateAchievementsBestEffort(txApp, leg.WalletID, achievementChanges{"currency_earned": {delta: earnedNext - earnedBefore}}); err != nil {
			return nil, err
		}
	}
	return row, nil
}

// Compensation must match the original wallet, source and amount. A prior
// manual reversal must not be repeated by a refund or post deletion.
func requireReversibleLeg(tx core.App, id, owner, source, sourceID string, amount int) error {
	row, err := tx.FindRecordById(economyLedgerCollection, id)
	if err != nil || row.GetString("status") != economyLedgerStatusCompleted ||
		row.GetString("owner_id") != owner || row.GetString("source") != source ||
		row.GetString("source_id") != sourceID || row.GetInt("amount") != amount {
		return conflictError("original ledger entry is missing, changed or reversed")
	}
	n, err := tx.CountRecords(economyLedgerCollection, dbx.HashExp{"reverses_id": id})
	if err != nil {
		return err
	}
	if n != 0 {
		return conflictError("original ledger entry was already reversed")
	}
	return nil
}

// findLedgerByIdempotencyKey loads the row a domain key already minted.
func findLedgerByIdempotencyKey(app core.App, key string) (*core.Record, error) {
	if key == "" {
		return nil, nil
	}
	rec, err := app.FindFirstRecordByData(economyLedgerCollection, "idempotency_key", key)
	if err != nil || rec == nil {
		return nil, nil
	}
	return rec, nil
}

// activeHoldsTotal sums a wallet's ACTIVE reservations in the main
// currency. Available balance for any new promise is
// economy_balance − activeHoldsTotal; the sum runs inside the spender's
// transaction, so a hold created by a concurrent command is already
// visible — that is what makes "the same coins promised twice"
// impossible (§1).
func activeHoldsTotal(app core.App, userID string) (int, error) {
	type holdTotal struct {
		Total int `db:"total"`
	}
	var res holdTotal
	if err := app.DB().NewQuery(
		"SELECT COALESCE(SUM(amount), 0) AS total FROM " + economyHoldsCollection +
			" WHERE user_id = {:user} AND currency_id = {:cur} AND status = {:st}",
	).Bind(dbx.Params{
		"user": userID,
		"cur":  economy.CurrencyIDMain,
		"st":   economyHoldStatusActive,
	}).One(&res); err != nil {
		return 0, internalError("failed to sum economy holds", err)
	}
	return res.Total, nil
}

// createHold reserves `amount` of a wallet inside the caller's
// transaction. The caller must already have verified available balance;
// the hold row is the promise the ledger's pending row points at.
func createHold(txApp core.App, userID string, amount int, source, sourceID string, expiresAt time.Time) (*core.Record, error) {
	col, err := txApp.FindCollectionByNameOrId(economyHoldsCollection)
	if err != nil {
		return nil, internalError("economy_holds collection unavailable", err)
	}
	row := core.NewRecord(col)
	row.Set("user_id", userID)
	row.Set("currency_id", economy.CurrencyIDMain)
	row.Set("amount", amount)
	row.Set("status", economyHoldStatusActive)
	row.Set("source", source)
	row.Set("source_id", sourceID)
	if !expiresAt.IsZero() {
		row.Set("expires_at", expiresAt)
	}
	if err := txApp.Save(row); err != nil {
		return nil, internalError("failed to create economy hold", err)
	}
	return row, nil
}

// setHoldStatus moves a reservation to released/settled/expired. A hold
// that already left `active` is left alone — releasing twice must be a
// no-op, because expiry sweeps and explicit cancels race by design.
func setHoldStatus(txApp core.App, holdID, status string) error {
	if holdID == "" {
		return nil
	}
	hold, err := txApp.FindRecordById(economyHoldsCollection, holdID)
	if err != nil || hold == nil || hold.GetString("status") != economyHoldStatusActive {
		return nil
	}
	hold.Set("status", status)
	if err := txApp.Save(hold); err != nil {
		return internalError("failed to update economy hold", err)
	}
	return nil
}

// availableBalance is balance − active holds: what a new promise may use.
func availableBalance(app core.App, userID string, balance int) (int, error) {
	held, err := activeHoldsTotal(app, userID)
	if err != nil {
		return 0, err
	}
	return balance - held, nil
}

// walletView is the public projection of one wallet for one reader: the
// balance is present ONLY when the reader may see it (visibility decides
// on the server, §11). `visible=false` means the DTO must omit the key
// entirely — never send 0, which would read as "broke" instead of "hidden".
type walletView struct {
	Balance     int
	EarnedTotal int
	Visible     bool
	Held        int
	Available   int
}

// loadWalletView resolves one wallet for display to `reader`. The caller
// decides whether the SURFACE is on (profile tile / posts / members /
// navbar toggles); this function decides whether the READER may see it.
func loadWalletView(app core.App, settings economySettings, ownerID string, reader economy.Reader) walletView {
	record, err := app.FindRecordById(usersCollectionName, ownerID)
	if err != nil || record == nil || isUserDeleted(record) {
		return walletView{}
	}
	balance := record.GetInt("economy_balance")
	earned := record.GetInt("economy_earned_total")
	view := walletView{Balance: balance, EarnedTotal: earned}
	if !settings.Enabled {
		return view
	}
	if !economy.CanViewBalance(settings.BalanceVisibility, reader) {
		return walletView{Visible: false, Balance: balance, EarnedTotal: earned}
	}
	held, err := activeHoldsTotal(app, ownerID)
	if err == nil {
		view.Held = held
		view.Available = balance - held
	}
	view.Visible = true
	return view
}

// currencyPayload is the descriptor every surface renders the currency
// from: names in both languages (the client pluralises), symbol, icon
// and the display toggles — so the client never hardcodes a coin name.
func currencyPayload(s economySettings) map[string]any {
	return map[string]any{
		"enabled":              s.Enabled,
		"names":                s.Names,
		"symbol":               s.Symbol,
		"icon_mode":            s.IconMode,
		"icon_position":        s.IconPosition,
		"icon_text":            s.Symbol,
		"icon_image":           s.IconURL,
		"icon_emoji":           s.IconEmoji,
		"icon_url":             s.IconURL,
		"icon_color":           s.IconColor,
		"show_in_posts":        s.ShowInPosts,
		"show_in_members":      s.ShowInMembers,
		"show_in_navbar":       s.ShowInNavbar,
		"balance_visibility":   string(s.BalanceVisibility),
		"starting_balance":     s.StartingBalance,
		"max_transfer_amount":  s.MaxTransferAmount,
		"daily_transfer_limit": s.DailyTransferLimit,
		"enable_transfers":     s.EnableTransfers,
		"enable_shop":          s.EnableShop,
		"enable_automation":    s.EnableAutomation,
	}
}

// attachAuthorEconomy fills each display's wallet visibility for the
// post card — the twin of attachAuthorCustomFields, but the VALUES ride
// the displays already (loadAuthorDisplays reads the cached projection
// columns in its one batched query), so this pass only decides, per
// author, whether THIS reader may see them. It runs only when the
// economy is on AND the posts surface toggle is on (§3). The owner arm
// compares against reader.UserID (the caller's account id, carried on
// profileFieldReader since the economy module needed it).
func attachAuthorEconomy(app core.App, displays map[string]authorDisplay, reader profileFieldReader) {
	if len(displays) == 0 {
		return
	}
	settings := loadEconomySettings(app)
	if !settings.Enabled || !settings.ShowInPosts {
		return
	}
	for userID, display := range displays {
		if display.IsDeleted || display.EconomyVisible {
			continue
		}
		ecoReader := economy.Reader{
			Authenticated: reader.Authenticated,
			IsOwner:       reader.UserID != "" && reader.UserID == userID,
			IsStaff:       reader.EconomyStaff,
		}
		if !economy.CanViewBalance(settings.BalanceVisibility, ecoReader) {
			continue
		}
		display.EconomyVisible = true
		displays[userID] = display
	}
}

// attachAuthorEquipment fills each display's equipped inventory for the
// post card (phase 4, §7): ONLY for authors who opted into showing
// equipped items in posts. One query over items for the whole page plus
// one batched definitions lookup — never per author. Deleted accounts
// contribute nothing, and the whole surface belongs to the INVENTORY
// system: it renders while the inventory is on, economy/rewards or not.
func attachAuthorEquipment(app core.App, displays map[string]authorDisplay) {
	if len(displays) == 0 {
		return
	}
	settings := loadEconomySettings(app)
	if !settings.InventoryEnabled {
		return
	}
	eligible := make([]string, 0, len(displays))
	for userID, display := range displays {
		if display.IsDeleted {
			continue
		}
		if showEquippedInPosts(app, userID) {
			eligible = append(eligible, userID)
		}
	}
	if len(eligible) == 0 {
		return
	}
	inArgs := make([]any, len(eligible))
	for i, id := range eligible {
		inArgs[i] = id
	}
	var rows []*core.Record
	if err := app.RecordQuery(economyItemsCollection).
		AndWhere(dbx.In("owner_id", inArgs...)).
		AndWhere(dbx.HashExp{"destroyed": false}).
		OrderBy("created ASC", "id ASC").All(&rows); err != nil {
		return
	}
	defs := itemDefsOf(app, rows)
	for _, row := range rows {
		if row.GetString("equipped_slot") == "" {
			continue
		}
		userID := row.GetString("owner_id")
		display := displays[userID]
		display.EquippedItems = append(display.EquippedItems, itemPayload(row, defs[row.GetString("item_def_id")]))
		displays[userID] = display
	}
}

// welcomeGrant mints the configured starting balance for one new account
// (§3). It is called from the registration transaction and from profile
// reads for accounts that predate the feature's first activation, and is
// idempotent by construction: the domain key `welcome:<user_id>` makes a
// second pass return the original row without minting again. A zero
// starting balance or a disabled feature mints nothing.
func welcomeGrant(txApp core.App, settings economySettings, userID string) (*core.Record, error) {
	if !settings.Enabled || settings.StartingBalance <= 0 || userID == "" {
		return nil, nil
	}
	return applyLedgerLeg(txApp, ledgerLeg{
		Type:           "welcome",
		InitiatorID:    userID,
		RecipientID:    userID,
		WalletID:       userID,
		Amount:         settings.StartingBalance,
		CountsAsEarned: true,
		Source:         economySourceRule,
		Reason:         "starting balance",
		IdempotencyKey: economyWelcomeIdempotencyPrefix + userID,
	})
}

// ensureWelcomeGrant is the lazy twin of welcomeGrant for accounts that
// reached the wallet without passing registration (OAuth signup, import):
// it mints the starting balance exactly once, inside the caller's
// transaction, when the feature is on and the account has no welcome row.
func ensureWelcomeGrant(txApp core.App, settings economySettings, userID string) error {
	if !settings.Enabled || settings.StartingBalance <= 0 || userID == "" {
		return nil
	}
	_, err := welcomeGrant(txApp, settings, userID)
	return err
}

// ledgerPayload renders one ledger row for the journal/history DTOs.
func ledgerPayload(rec *core.Record) map[string]any {
	payload := map[string]any{
		"id":            rec.Id,
		"type":          rec.GetString("type"),
		"status":        rec.GetString("status"),
		"currency_id":   rec.GetString("currency_id"),
		"initiator_id":  rec.GetString("initiator_id"),
		"sender_id":     rec.GetString("sender_id"),
		"recipient_id":  rec.GetString("recipient_id"),
		"amount":        rec.GetInt("amount"),
		"balance_after": rec.GetInt("balance_after"),
		"earned_after":  rec.GetInt("earned_after"),
		"source":        rec.GetString("source"),
		"source_id":     rec.GetString("source_id"),
		"reason":        rec.GetString("reason"),
		"reverses_id":   rec.GetString("reverses_id"),
		"hold_id":       rec.GetString("hold_id"),
		"created":       rec.GetDateTime("created").String(),
		"request_id":    "",
	}
	if exp := rec.GetDateTime("expires_at"); !exp.IsZero() {
		payload["expires_at"] = exp.String()
	}
	return payload
}

// economyFeatureOff answers a frozen-feature refusal in the contract
// envelope. A master toggle off freezes that system's mutations and
// public surfaces; the admin sections stay reachable because their
// config handlers never consult these gates (configure-before-enable).
func economyFeatureOff() error {
	return forbiddenError("economy is disabled")
}

func rewardsFeatureOff() error {
	return forbiddenError("rewards are disabled")
}

func inventoryFeatureOff() error {
	return forbiddenError("inventory is disabled")
}

// shopEnabled is the shop's effective state: a sub-toggle of the
// economy, never a system of its own.
func (s economySettings) shopEnabled() bool {
	return s.Enabled && s.EnableShop
}

// requireEconomyEnabled is the ECONOMY mutation gate: currency, wallet,
// journal mutations, transfers/widgets, redeem codes, accruals.
func requireEconomyEnabled(app core.App) (economySettings, error) {
	settings := loadEconomySettings(app)
	if !settings.Enabled {
		return settings, economyFeatureOff()
	}
	return settings, nil
}

// requireRewardsEnabled is the REWARDS mutation gate: award grants
// and revokes and the public award surfaces. Items are NOT here any
// more — they answer to requireInventoryEnabled.
func requireRewardsEnabled(app core.App) (economySettings, error) {
	settings := loadEconomySettings(app)
	if !settings.RewardsEnabled {
		return settings, rewardsFeatureOff()
	}
	return settings, nil
}

// requireInventoryEnabled is the INVENTORY mutation gate: item
// grants, gifts, equipment and the public inventory surfaces.
// Definition CRUD stays ungated (configure-before-enable), exactly
// like the other systems' admin sections.
func requireInventoryEnabled(app core.App) (economySettings, error) {
	settings := loadEconomySettings(app)
	if !settings.InventoryEnabled {
		return settings, inventoryFeatureOff()
	}
	return settings, nil
}

// requireShopEnabled is the SHOP gate: economy on AND the shop
// sub-toggle on. The refusal names which half is off.
func requireShopEnabled(app core.App) (economySettings, error) {
	settings := loadEconomySettings(app)
	if !settings.Enabled {
		return settings, economyFeatureOff()
	}
	if !settings.EnableShop {
		return settings, forbiddenError("the shop is disabled")
	}
	return settings, nil
}

// requireLiveEconomyAccount refuses guests and deleted accounts on any
// economy mutation (§11: guests never buy or transfer; a deleted account
// is out of circulation). Banned accounts lose every permission through
// status narrowing, so route gates already refuse them; this is the
// belt-and-braces check for handlers without a route permission.
func requireLiveEconomyAccount(e *core.RequestEvent) error {
	if e.Auth == nil {
		return forbiddenError("authentication is required")
	}
	if e.Auth.Collection().Name != usersCollectionName {
		return forbiddenError("this endpoint serves forum accounts only")
	}
	acc := AccessFrom(e)
	if acc.Status == auth.StatusBanned {
		return forbiddenError("banned accounts cannot use the economy")
	}
	if isUserDeleted(e.Auth) {
		return forbiddenError("deleted accounts cannot use the economy")
	}
	return nil
}

// notifyEconomyGrant posts the base economy notification (§4, "уведомления-
// база"): a credit the recipient did not initiate themselves. The notice
// is best-effort — the ledger row is the truth and it already committed;
// a failed notice is logged by the caller, never rolled back.
func notifyEconomyGrant(txApp core.App, senderID, recipientID string, leg ledgerLeg, row *core.Record) {
	if recipientID == "" || recipientID == senderID {
		return
	}
	payload := map[string]any{
		"amount":        leg.Amount,
		"balance_after": row.GetInt("balance_after"),
		"source":        leg.Source,
		"source_id":     leg.SourceID,
		"reason":        leg.Reason,
		"ledger_id":     row.Id,
	}
	_, _ = createNotification(txApp, recipientID, senderID, "economy_grant", "Economy: balance changed", payload)
}

// registerEconomyPhaseRoutes binds the phase 2–6 economy routes. Phase 1
// registers its own routes inline in run.go; later phases append theirs
// here so the route table stays one block per module.
func registerEconomyPhaseRoutes(group *router.RouterGroup[*core.RequestEvent]) {
	// Phase 2: widgets, donations, raffle, redeem codes, accrual queue.
	group.POST("/posts/{id}/economy-widgets", createWidgetOnPostHandler).BindFunc(enforceIdempotency)
	group.POST("/economy-widgets/{id}/cancel", cancelWidgetHandler).BindFunc(enforceIdempotency)
	group.POST("/economy-widgets/{id}/respond", respondWidgetHandler).BindFunc(enforceIdempotency)
	group.POST("/economy-widgets/{id}/donate", donateHandler).BindFunc(enforceIdempotency)
	group.POST("/economy-widgets/{id}/pull", pullRaffleTicketHandler).BindFunc(enforceIdempotency)
	group.POST("/me/economy/redeem", redeemCodeHandler).BindFunc(enforceIdempotency)
	group.POST("/admin/economy/redeem-codes", createRedeemCodeHandler).BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.GET("/admin/economy/requests", adminAccrualRequestsHandler).BindFunc(RequirePermission(auth.PermEconomyGrant))
	// Phase 3: shop.
	group.GET("/shop", listShopGoodsHandler).BindFunc(requireAdmitted)
	group.GET("/shop/categories", listShopCategoriesHandler).BindFunc(requireAdmitted)
	group.POST("/shop/buy", buyGoodHandler).BindFunc(enforceIdempotency)
	group.POST("/shop/sell-back", sellBackGoodHandler).BindFunc(enforceIdempotency)
	group.GET("/me/shop/orders", myOrdersHandler)
	group.POST("/me/economy/wear", wearProfileFieldHandler).BindFunc(enforceIdempotency)
	group.GET("/admin/shop/goods", listAdminGoodsHandler).BindFunc(RequirePermission(auth.PermManageEconomy))
	group.POST("/admin/shop/goods", createGoodHandler).BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.PATCH("/admin/shop/goods/{id}", updateGoodHandler).BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.POST("/admin/shop/categories", createShopCategoryHandler).BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.POST("/admin/shop/orders/{id}/refund", refundOrderHandler).BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	// Phase 4: inventory (item definitions, tiers, gifts, equipment).
	group.GET("/me/economy/inventory", myInventoryHandler)
	group.GET("/users/{id}/economy/inventory", userInventoryHandler).BindFunc(requireAdmitted)
	group.GET("/economy/rarity-tiers", listRarityTiersHandler).BindFunc(requireAdmitted)
	group.POST("/me/economy/items/{id}/gift", giftItemHandler).BindFunc(enforceIdempotency)
	group.POST("/me/economy/items/{id}/equip", equipItemHandler).BindFunc(enforceIdempotency)
	group.POST("/me/economy/items/{id}/unequip", unequipItemHandler).BindFunc(enforceIdempotency)
	group.POST("/me/economy/show-equipped", setShowEquippedHandler).BindFunc(enforceIdempotency)
	group.GET("/admin/economy/items", listItemDefsAdminHandler).BindFunc(RequirePermission(auth.PermManageEconomy))
	group.POST("/admin/economy/items", createItemDefHandler).BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.PATCH("/admin/economy/items/{id}", updateItemDefHandler).BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.POST("/admin/economy/items/grant", adminGrantItemHandler).BindFunc(RequirePermission(auth.PermEconomyGrant)).BindFunc(enforceIdempotency)
	group.POST("/admin/economy/rarity-tiers", createRarityTierHandler).BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	// Phase 5: automation (rules, retroactive, clawback preview).
	group.GET("/admin/economy/rules", listRulesAdminHandler).BindFunc(RequirePermission(auth.PermManageEconomy))
	group.POST("/admin/economy/rules", createRuleHandler).BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.PATCH("/admin/economy/rules/{id}", updateRuleHandler).BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.GET("/admin/economy/rules/{id}/retro-preview", retroPreviewHandler).BindFunc(RequirePermission(auth.PermManageEconomy))
	group.POST("/admin/economy/rules/{id}/retroactive", retroRunHandler).BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.GET("/posts/{id}/economy-clawback-preview", postClawbackPreviewHandler).BindFunc(RequirePermission(auth.PermManageEconomy))
	// Phase 6: awards (definitions, grants, post-menu award, badge grid).
	group.GET("/economy/awards", listAwardDefsPublicHandler).BindFunc(requireAdmitted)
	group.GET("/users/{id}/economy/awards", userAwardsHandler).BindFunc(requireAdmitted)
	group.GET("/economy/awards/{id}/holders", listAwardHoldersPublicHandler).BindFunc(requireAdmitted)
	group.POST("/posts/{id}/economy/grant-award", postAwardGrantHandler).BindFunc(RequirePermission(auth.PermEconomyGrant)).BindFunc(enforceIdempotency)
	group.GET("/admin/economy/awards", listAwardDefsAdminHandler).BindFunc(RequirePermission(auth.PermManageEconomy))
	group.POST("/admin/economy/awards", createAwardDefHandler).BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.PATCH("/admin/economy/awards/{id}", updateAwardDefHandler).BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.DELETE("/admin/economy/awards/{id}", deleteAwardDefHandler).BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.POST("/admin/economy/awards/grant", adminGrantAwardHandler).BindFunc(RequirePermission(auth.PermEconomyGrant)).BindFunc(enforceIdempotency)
	group.GET("/admin/economy/awards/{id}/holders", listAwardHoldersAdminHandler).BindFunc(RequirePermission(auth.PermEconomyGrant))
	group.POST("/admin/economy/awards/revoke", adminRevokeAwardHandler).BindFunc(RequirePermission(auth.PermEconomyGrant)).BindFunc(enforceIdempotency)
	group.POST("/admin/economy/award-categories", createAwardCategoryHandler).BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	// Achievements (third gamification system, migration 1800900000).
	registerAchievementRoutes(group)
}

// ---- Phase 1 handlers ----------------------------------------------------

// getEconomyWalletHandler serves GET /api/aerun/me/economy — the caller's
// own wallet (balance, held, available, earned) plus the currency
// descriptor. Always visible to the owner: the visibility mode governs
// OTHER readers, never the wallet's owner (§3, "свой баланс в навбаре").
func getMyEconomyHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	settings := loadEconomySettings(e.App)
	if !settings.Enabled {
		return e.JSON(http.StatusOK, map[string]any{
			"enabled":    false,
			"currency":   currencyPayload(settings),
			"request_id": requestIDFrom(e),
		})
	}
	outcome, err := runCommand(e.App, mustClaimForRead(e), func(txApp core.App) (int, any, error) {
		if err := ensureWelcomeGrant(txApp, settings, e.Auth.Id); err != nil {
			return 0, nil, err
		}
		wallet, err := txApp.FindRecordById(usersCollectionName, e.Auth.Id)
		if err != nil || wallet == nil {
			return 0, nil, notFoundError("account not found")
		}
		balance := wallet.GetInt("economy_balance")
		held, herr := activeHoldsTotal(txApp, e.Auth.Id)
		if herr != nil {
			return 0, nil, herr
		}
		return http.StatusOK, map[string]any{
			"enabled":      true,
			"balance":      balance,
			"earned_total": wallet.GetInt("economy_earned_total"),
			"held":         held,
			"available":    balance - held,
			"currency":     currencyPayload(settings),
			"currency_id":  economy.CurrencyIDMain,
			"request_id":   requestIDFrom(e),
		}, nil
	})
	if err != nil {
		return err
	}
	return writeCommandResult(e, outcome, nil)
}

// mustClaimForRead synthesises a read claim for wallet endpoints that
// lazily mint the starting balance. The wallet read is a GET, so the
// idempotency middleware (mutations only) never bound a claim; the
// domain key on the welcome leg is what actually dedupes the mint.
// runCommand needs a non-empty claim, hence the synthetic one keyed to
// the actor: two concurrent reads still serialise on forumCommandMu and
// the second replays by domain key, minting nothing twice.
func mustClaimForRead(e *core.RequestEvent) idemClaim {
	actor := "guest"
	if e.Auth != nil {
		actor = e.Auth.Id
	}
	return idemClaim{Actor: actor, Key: "economy-wallet:" + actor, Hash: "read"}
}

// manualGrantForm is the body of POST /api/aerun/admin/economy/grant and
// of the post-menu quick grant. Amount is signed: positive credits,
// negative debits. Force is explicit and required to go below zero (§4).
type manualGrantForm struct {
	UserID   string `json:"user_id"`
	Amount   int    `json:"amount"`
	Reason   string `json:"reason"`
	Force    bool   `json:"force"`
	SourceID string `json:"source_id"`
	PostID   string `json:"post_id"`
}

// postManualGrantHandler serves POST /api/aerun/posts/{id}/economy/grant
// (§15.8 п.5): manual currency from the post menu. The recipient is the
// post AUTHOR (account, not mask — §1); reason is mandatory; a debit
// below zero needs force. Notification goes to the author when actor !=
// author.
func postManualGrantHandler(e *core.RequestEvent) error {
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
	var form manualGrantForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	reason, err := economy.ValidateReason(form.Reason)
	if err != nil {
		return validationError(err.Error())
	}
	if form.Amount == 0 {
		return validationError(economy.ErrAmountRequired.Error())
	}
	if err := economy.ValidateAmount(absInt(form.Amount)); err != nil {
		return validationError(err.Error())
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		settings, err := requireEconomyEnabled(txApp)
		if err != nil {
			return 0, nil, err
		}
		_ = settings
		post := economyPost(txApp, e, postID)
		if post == nil {
			return 0, nil, notFoundError("post not found")
		}
		recipientID := post.GetString("author_id")
		if recipientID == "" {
			return 0, nil, validationError("a guest post has no wallet to grant to")
		}
		leg := ledgerLeg{
			Type:           "grant",
			InitiatorID:    e.Auth.Id,
			SenderID:       e.Auth.Id,
			RecipientID:    recipientID,
			WalletID:       recipientID,
			Amount:         form.Amount,
			CountsAsEarned: form.Amount > 0,
			Source:         economySourceAdmin,
			SourceID:       postID,
			Reason:         reason,
			Force:          form.Force,
		}
		row, err := applyLedgerLeg(txApp, leg)
		if err != nil {
			return 0, nil, err
		}
		if form.Amount > 0 {
			notifyEconomyGrant(txApp, e.Auth.Id, recipientID, leg, row)
		}
		return http.StatusOK, map[string]any{
			"ledger":     ledgerPayload(row),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

func absInt(v int) int {
	if v < 0 {
		return -v
	}
	return v
}

// adminManualGrantHandler serves POST /api/aerun/admin/economy/grant
// (§4): manual credit/debit in the profile and the admin user card.
// Reason is mandatory; a debit below zero requires force=true and is
// still fully audited. The notification fires only on a credit to
// someone else (§9 "уведомление" for grants; debits are visible in the
// recipient's own history).
func adminManualGrantHandler(e *core.RequestEvent) error {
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
	var form manualGrantForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	targetID := strings.TrimSpace(form.UserID)
	if targetID == "" {
		return validationError("user_id is required")
	}
	reason, err := economy.ValidateReason(form.Reason)
	if err != nil {
		return validationError(err.Error())
	}
	if form.Amount == 0 {
		return validationError(economy.ErrAmountRequired.Error())
	}
	if err := economy.ValidateAmount(absInt(form.Amount)); err != nil {
		return validationError(err.Error())
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		settings, err := requireEconomyEnabled(txApp)
		if err != nil {
			return 0, nil, err
		}
		_ = settings
		target, err := txApp.FindRecordById(usersCollectionName, targetID)
		if err != nil || target == nil || isUserDeleted(target) {
			return 0, nil, notFoundError("user not found")
		}
		if target.GetString("status") == string(auth.StatusBanned) {
			return 0, nil, forbiddenError("a banned account's wallet is frozen")
		}
		leg := ledgerLeg{
			Type:           "grant",
			InitiatorID:    e.Auth.Id,
			SenderID:       e.Auth.Id,
			RecipientID:    targetID,
			WalletID:       targetID,
			Amount:         form.Amount,
			CountsAsEarned: form.Amount > 0,
			Source:         economySourceAdmin,
			SourceID:       strings.TrimSpace(form.SourceID),
			Reason:         reason,
			Force:          form.Force,
		}
		row, err := applyLedgerLeg(txApp, leg)
		if err != nil {
			return 0, nil, err
		}
		if form.Amount > 0 {
			notifyEconomyGrant(txApp, e.Auth.Id, targetID, leg, row)
		}
		return http.StatusOK, map[string]any{
			"ledger":     ledgerPayload(row),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// adminReverseLedgerHandler serves POST /api/aerun/admin/economy/ledger/{id}/reverse
// (§4): a rollback is a compensating transaction with a link to the
// original, never an edit. Reversing an already-reversed row is refused;
// the reversal itself reverses with opposite sign and the same parties.
func adminReverseLedgerHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	ledgerID := e.Request.PathValue("id")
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
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if _, err := requireEconomyEnabled(txApp); err != nil {
			return 0, nil, err
		}
		original, err := txApp.FindRecordById(economyLedgerCollection, ledgerID)
		if err != nil || original == nil {
			return 0, nil, notFoundError("ledger row not found")
		}
		if original.GetString("status") != economyLedgerStatusCompleted {
			return 0, nil, conflictError("only a completed ledger row can be reversed")
		}
		// Already reversed? A compensating row pointing at it exists.
		var existing []*core.Record
		if err := txApp.DB().NewQuery(
			"SELECT id FROM " + economyLedgerCollection + " WHERE reverses_id = {:oid} LIMIT 1",
		).Bind(dbx.Params{"oid": ledgerID}).All(&existing); err == nil && len(existing) > 0 {
			return 0, nil, conflictError("this ledger row has already been reversed")
		}
		// The wallet that was credited is debited back (and vice versa).
		walletID := original.GetString("owner_id")
		amount := -original.GetInt("amount")
		leg := ledgerLeg{
			Type:           "reversal",
			InitiatorID:    e.Auth.Id,
			SenderID:       e.Auth.Id,
			RecipientID:    walletID,
			WalletID:       walletID,
			Amount:         amount,
			CountsAsEarned: false,
			Source:         original.GetString("source"),
			SourceID:       original.GetString("source_id"),
			Reason:         reason,
			ReversesID:     ledgerID,
		}
		row, err := applyLedgerLeg(txApp, leg)
		if err != nil {
			return 0, nil, err
		}
		original.Set("status", economyLedgerStatusReversed)
		if err := txApp.Save(original); err != nil {
			return 0, nil, internalError("failed to mark reversed row", err)
		}
		return http.StatusOK, map[string]any{
			"ledger":     ledgerPayload(row),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// ---- Settings (admin) ----------------------------------------------------

// economySettingsForm is the allowlisted body of
// PATCH /api/aerun/admin/economy/settings. Every key is a pointer: absent
// means untouched, exactly like the global settings write. The master
// toggle is NOT here — it lives on forum_settings (enable_economy) and
// is written through the generic admin settings endpoint (§2).
type economySettingsForm struct {
	NameRUOne          *string `json:"name_ru_one"`
	NameRUfew          *string `json:"name_ru_few"`
	NameRUMany         *string `json:"name_ru_many"`
	NameENOne          *string `json:"name_en_one"`
	NameENOther        *string `json:"name_en_other"`
	Symbol             *string `json:"symbol"`
	IconMode           *string `json:"icon_mode"`
	IconPosition       *string `json:"icon_position"`
	IconText           *string `json:"icon_text"`
	IconImage          *string `json:"icon_image"`
	IconEmoji          *string `json:"icon_emoji"`
	IconURL            *string `json:"icon_url"`
	IconColor          *string `json:"icon_color"`
	ShowInPosts        *bool   `json:"show_in_posts"`
	ShowInMembers      *bool   `json:"show_in_members"`
	ShowInNavbar       *bool   `json:"show_in_navbar"`
	BalanceVisibility  *string `json:"balance_visibility"`
	StartingBalance    *int    `json:"starting_balance"`
	MaxTransferAmount  *int    `json:"max_transfer_amount"`
	DailyTransferLimit *int    `json:"daily_transfer_limit"`
	EnableTransfers    *bool   `json:"enable_transfers"`
	EnableShop         *bool   `json:"enable_shop"`
	EnableAutomation   *bool   `json:"enable_automation"`
	// forum_timezone deliberately absent: the general forum timezone
	// moved to forum_settings (PLAN_TOP_PAGE.md §2) and is written
	// through the global settings endpoint. A stale client sending
	// the key is ignored, never resurrecting the dormant column.
}

// getEconomySettingsHandler serves GET /api/aerun/admin/economy/settings.
// It works with the feature OFF (§2: the section is visible to configure
// before enabling) — permission is the gate, not the toggle.
func getEconomySettingsHandler(e *core.RequestEvent) error {
	settings := loadEconomySettings(e.App)
	return e.JSON(http.StatusOK, map[string]any{
		"settings":   currencyPayload(settings),
		"request_id": requestIDFrom(e),
	})
}

// updateEconomySettingsHandler serves PATCH /api/aerun/admin/economy/settings.
// Config changes go to the common audit log (§4); movements never do.
func updateEconomySettingsHandler(e *core.RequestEvent) error {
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
	var form economySettingsForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	if form.NameRUOne != nil || form.NameRUfew != nil || form.NameRUMany != nil || form.NameENOne != nil || form.NameENOther != nil {
		names := economy.CurrencyNames{}
		if form.NameRUOne != nil {
			names.RUOne = *form.NameRUOne
		}
		if form.NameRUfew != nil {
			names.RUfew = *form.NameRUfew
		}
		if form.NameRUMany != nil {
			names.RUMany = *form.NameRUMany
		}
		if form.NameENOne != nil {
			names.ENOne = *form.NameENOne
		}
		if form.NameENOther != nil {
			names.ENOther = *form.NameENOther
		}
		if _, err := names.Validate(); err != nil {
			return validationError(err.Error())
		}
	}
	if form.Symbol != nil && len([]rune(*form.Symbol)) > economy.MaxCurrencySymbolLen {
		return validationError(economy.ErrCurrencySymbolTooLong.Error())
	}
	if form.IconEmoji != nil && len([]rune(*form.IconEmoji)) > economy.MaxIconEmojiLen {
		return validationError("icon_emoji is too long")
	}
	if form.IconText != nil && len([]rune(*form.IconText)) > economy.MaxCurrencySymbolLen {
		return validationError(economy.ErrCurrencySymbolTooLong.Error())
	}
	if form.IconMode != nil && *form.IconMode != "text" && *form.IconMode != "image" {
		return validationError("icon_mode must be text or image")
	}
	if form.IconPosition != nil && *form.IconPosition != "before" && *form.IconPosition != "after" {
		return validationError("icon_position must be before or after")
	}
	if form.BalanceVisibility != nil && !economy.BalanceVisibility(*form.BalanceVisibility).IsValid() {
		return validationError("balance_visibility must be all, members or owner_staff")
	}
	for _, n := range []struct {
		name  string
		value *int
	}{
		{"starting_balance", form.StartingBalance},
		{"max_transfer_amount", form.MaxTransferAmount},
		{"daily_transfer_limit", form.DailyTransferLimit},
	} {
		if n.value != nil && (*n.value < 0 || *n.value > economy.HardMaxAmount) {
			return validationError(n.name + " must be between 0 and " + strconv.Itoa(economy.HardMaxAmount))
		}
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		record, err := txApp.FindRecordById(economySettingsCollection, economySettingsRowID)
		if err != nil || record == nil {
			return 0, nil, internalError("economy settings row is missing", err)
		}
		changed := []string{}
		set := func(key string, write func()) {
			write()
			changed = append(changed, key)
		}
		if form.NameRUOne != nil {
			set("name_ru_one", func() { record.Set("name_ru_one", strings.TrimSpace(*form.NameRUOne)) })
		}
		if form.NameRUfew != nil {
			set("name_ru_few", func() { record.Set("name_ru_few", strings.TrimSpace(*form.NameRUfew)) })
		}
		if form.NameRUMany != nil {
			set("name_ru_many", func() { record.Set("name_ru_many", strings.TrimSpace(*form.NameRUMany)) })
		}
		if form.NameENOne != nil {
			set("name_en_one", func() { record.Set("name_en_one", strings.TrimSpace(*form.NameENOne)) })
		}
		if form.NameENOther != nil {
			set("name_en_other", func() { record.Set("name_en_other", strings.TrimSpace(*form.NameENOther)) })
		}
		if form.Symbol != nil {
			set("symbol", func() { record.Set("symbol", strings.TrimSpace(*form.Symbol)) })
		}
		if form.IconEmoji != nil {
			set("icon_emoji", func() { record.Set("icon_emoji", strings.TrimSpace(*form.IconEmoji)) })
		}
		if form.IconURL != nil {
			set("icon_url", func() { record.Set("icon_url", strings.TrimSpace(*form.IconURL)) })
		}
		if form.IconColor != nil {
			set("icon_color", func() { record.Set("icon_color", strings.TrimSpace(*form.IconColor)) })
		}
		// New simplified icon (2026-12-30): text rides `symbol`, the
		// uploaded image rides `icon_url`; saving through the new UI
		// clears the retired emoji/colour so they never resurrect.
		if form.IconMode != nil {
			set("icon_mode", func() { record.Set("icon_mode", *form.IconMode) })
			set("icon_emoji", func() { record.Set("icon_emoji", "") })
			set("icon_color", func() { record.Set("icon_color", "") })
		}
		if form.IconPosition != nil {
			set("icon_position", func() { record.Set("icon_position", *form.IconPosition) })
		}
		if form.IconText != nil {
			set("symbol", func() { record.Set("symbol", strings.TrimSpace(*form.IconText)) })
		}
		if form.IconImage != nil {
			set("icon_url", func() { record.Set("icon_url", strings.TrimSpace(*form.IconImage)) })
		}
		if form.ShowInPosts != nil {
			set("show_in_posts", func() { record.Set("show_in_posts", *form.ShowInPosts) })
		}
		if form.ShowInMembers != nil {
			set("show_in_members", func() { record.Set("show_in_members", *form.ShowInMembers) })
		}
		if form.ShowInNavbar != nil {
			set("show_in_navbar", func() { record.Set("show_in_navbar", *form.ShowInNavbar) })
		}
		if form.BalanceVisibility != nil {
			set("balance_visibility", func() { record.Set("balance_visibility", strings.TrimSpace(*form.BalanceVisibility)) })
		}
		if form.StartingBalance != nil {
			set("starting_balance", func() { record.Set("starting_balance", *form.StartingBalance) })
		}
		if form.MaxTransferAmount != nil {
			set("max_transfer_amount", func() { record.Set("max_transfer_amount", *form.MaxTransferAmount) })
		}
		if form.DailyTransferLimit != nil {
			set("daily_transfer_limit", func() { record.Set("daily_transfer_limit", *form.DailyTransferLimit) })
		}
		if form.EnableTransfers != nil {
			set("enable_transfers", func() { record.Set("enable_transfers", *form.EnableTransfers) })
		}
		if form.EnableShop != nil {
			set("enable_shop", func() { record.Set("enable_shop", *form.EnableShop) })
		}
		if form.EnableAutomation != nil {
			set("enable_automation", func() { record.Set("enable_automation", *form.EnableAutomation) })
		}
		if len(changed) > 0 {
			_ = recordAuditLog(txApp, "economy_settings_updated", e.Auth.Id, map[string]any{"keys": changed})
		}
		if err := txApp.Save(record); err != nil {
			return 0, nil, internalError("failed to save economy settings", err)
		}
		return http.StatusOK, map[string]any{
			"settings":   currencyPayload(loadEconomySettings(txApp)),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// ---- Journal (admin) and own history -------------------------------------

// ledgerFilterWhere builds the shared WHERE for the admin journal and the
// CSV export: member (by nickname fragment — nobody looks up raw ids —
// or by exact user_id), type, status, source, date range. A nickname
// that matches nobody yields an empty journal, never the unfiltered one.
func ledgerFilterWhere(app core.App, query map[string][]string) []dbx.Expression {
	var where []dbx.Expression
	if v := getParam(query, "nickname"); v != "" {
		key := auth.NormalizeNickname(v)
		var ids []any
		if key != "" {
			like := "%" + strings.NewReplacer(`\`, `\\`, "%", `\%`, "_", `\_`).Replace(key) + "%"
			var rows []*core.Record
			if err := app.RecordQuery(usersCollectionName).
				AndWhere(dbx.NewExp(`nickname_normalized LIKE {:like} ESCAPE '\'`, dbx.Params{"like": like})).
				Limit(50).All(&rows); err == nil {
				for _, row := range rows {
					ids = append(ids, row.Id)
				}
			}
		}
		if len(ids) == 0 {
			where = append(where, dbx.NewExp("1 = 0"))
		} else {
			where = append(where, dbx.Or(
				dbx.In("sender_id", ids...),
				dbx.In("recipient_id", ids...),
				dbx.In("initiator_id", ids...),
			))
		}
	}
	if v := getParam(query, "user_id"); v != "" {
		where = append(where, dbx.Or(
			dbx.HashExp{"sender_id": v},
			dbx.HashExp{"recipient_id": v},
			dbx.HashExp{"initiator_id": v},
		))
	}
	if v := getParam(query, "type"); v != "" && v != "all" {
		where = append(where, dbx.HashExp{"type": v})
	}
	if v := getParam(query, "status"); v != "" && v != "all" {
		where = append(where, dbx.HashExp{"status": v})
	}
	if v := getParam(query, "source"); v != "" && v != "all" {
		where = append(where, dbx.HashExp{"source": v})
	}
	if v := getParam(query, "from"); v != "" {
		where = append(where, dbx.NewExp("created >= {:from}", dbx.Params{"from": v}))
	}
	if v := getParam(query, "to"); v != "" {
		where = append(where, dbx.NewExp("created <= {:to}", dbx.Params{"to": v}))
	}
	return where
}

func getParam(query map[string][]string, key string) string {
	if vals, ok := query[key]; ok && len(vals) > 0 {
		return strings.TrimSpace(vals[0])
	}
	return ""
}

// adminLedgerHandler serves GET /api/aerun/admin/economy/ledger (§4):
// filters by user/type/status/date/source, offset-paginated, newest first.
func adminLedgerHandler(e *core.RequestEvent) error {
	query := e.Request.URL.Query()
	limit := clampLedgerLimit(query.Get("limit"))
	page := parseIntParam(query.Get("page"), 1)
	if page < 1 {
		page = 1
	}
	where := ledgerFilterWhere(e.App, query)
	total, err := e.App.CountRecords(economyLedgerCollection, where...)
	if err != nil {
		return internalError("failed to count ledger rows", err)
	}
	listQuery := e.App.RecordQuery(economyLedgerCollection)
	for _, expr := range where {
		listQuery.AndWhere(expr)
	}
	listQuery.OrderBy("created DESC", "id DESC").
		Limit(int64(limit)).
		Offset(int64((page - 1) * limit))
	var records []*core.Record
	if err := listQuery.All(&records); err != nil {
		return internalError("failed to query ledger", err)
	}
	items := make([]map[string]any, len(records))
	for i, rec := range records {
		items[i] = ledgerPayload(rec)
	}
	totalPages := (int(total) + limit - 1) / limit
	if totalPages < 1 {
		totalPages = 1
	}
	return e.JSON(http.StatusOK, map[string]any{
		"items":      items,
		"total":      int(total),
		"totalPages": totalPages,
		"page":       page,
		"request_id": requestIDFrom(e),
	})
}

// adminLedgerCSVHandler serves GET /api/aerun/admin/economy/ledger.csv —
// the same filters, streamed as CSV. Capped at 10k rows: an export is a
// report, not a dump of the whole journal.
func adminLedgerCSVHandler(e *core.RequestEvent) error {
	query := e.Request.URL.Query()
	where := ledgerFilterWhere(e.App, query)
	listQuery := e.App.RecordQuery(economyLedgerCollection)
	for _, expr := range where {
		listQuery.AndWhere(expr)
	}
	listQuery.OrderBy("created DESC", "id DESC").Limit(10000)
	var records []*core.Record
	if err := listQuery.All(&records); err != nil {
		return internalError("failed to query ledger for export", err)
	}
	e.Response.Header().Set("Content-Type", "text/csv; charset=utf-8")
	e.Response.Header().Set("Content-Disposition", "attachment; filename=\"economy-ledger.csv\"")
	writer := csv.NewWriter(e.Response)
	_ = writer.Write([]string{"id", "created", "type", "status", "currency_id", "initiator_id", "sender_id", "recipient_id", "amount", "balance_after", "earned_after", "source", "source_id", "reason", "reverses_id"})
	for _, rec := range records {
		_ = writer.Write([]string{
			rec.Id,
			rec.GetDateTime("created").String(),
			rec.GetString("type"),
			rec.GetString("status"),
			rec.GetString("currency_id"),
			rec.GetString("initiator_id"),
			rec.GetString("sender_id"),
			rec.GetString("recipient_id"),
			strconv.Itoa(rec.GetInt("amount")),
			strconv.Itoa(rec.GetInt("balance_after")),
			strconv.Itoa(rec.GetInt("earned_after")),
			rec.GetString("source"),
			rec.GetString("source_id"),
			rec.GetString("reason"),
			rec.GetString("reverses_id"),
		})
	}
	writer.Flush()
	return writer.Error()
}

func clampLedgerLimit(raw string) int {
	n := parseIntParam(raw, 50)
	if n < 1 {
		return 50
	}
	if n > 200 {
		return 200
	}
	return n
}

// myEconomyHistoryHandler serves GET /api/aerun/me/economy/history — the
// caller's own movements (§4). Public history of OTHERS is off by default
// and stays off; there is deliberately no {id} twin.
func myEconomyHistoryHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	if !loadEconomySettings(e.App).Enabled {
		return e.JSON(http.StatusOK, map[string]any{
			"items": []any{}, "total": 0, "totalPages": 1, "page": 1,
			"enabled": false, "request_id": requestIDFrom(e),
		})
	}
	query := e.Request.URL.Query()
	limit := clampLedgerLimit(query.Get("limit"))
	page := parseIntParam(query.Get("page"), 1)
	if page < 1 {
		page = 1
	}
	where := dbx.HashExp{"owner_id": e.Auth.Id}
	total, err := e.App.CountRecords(economyLedgerCollection, where)
	if err != nil {
		return internalError("failed to count economy history", err)
	}
	listQuery := e.App.RecordQuery(economyLedgerCollection).AndWhere(where)
	listQuery.OrderBy("created DESC", "id DESC").
		Limit(int64(limit)).
		Offset(int64((page - 1) * limit))
	var records []*core.Record
	if err := listQuery.All(&records); err != nil {
		return internalError("failed to query economy history", err)
	}
	items := make([]map[string]any, len(records))
	for i, rec := range records {
		items[i] = ledgerPayload(rec)
	}
	totalPages := (int(total) + limit - 1) / limit
	if totalPages < 1 {
		totalPages = 1
	}
	return e.JSON(http.StatusOK, map[string]any{
		"items":      items,
		"total":      int(total),
		"totalPages": totalPages,
		"page":       page,
		"request_id": requestIDFrom(e),
	})
}

// ---- Bulk starting-balance issue (§3) ------------------------------------

// bulkWelcomePreviewHandler serves GET /api/aerun/admin/economy/bulk-welcome/preview:
// how many accounts would receive the starting balance and what the total
// emission would be — shown BEFORE the admin confirms (§3).
func bulkWelcomePreviewHandler(e *core.RequestEvent) error {
	settings := loadEconomySettings(e.App)
	where := []dbx.Expression{notDeletedUsersExpr()}
	count, err := e.App.CountRecords(usersCollectionName, where...)
	if err != nil {
		return internalError("failed to count accounts", err)
	}
	// Accounts that already carry a welcome row are excluded from the
	// emission preview: the domain key makes the run idempotent, and the
	// preview must promise only what will actually be minted.
	type cntRow struct {
		Cnt int `db:"cnt"`
	}
	var row cntRow
	_ = e.App.DB().NewQuery(
		"SELECT COUNT(DISTINCT recipient_id) AS cnt FROM " + economyLedgerCollection + " WHERE type = 'welcome'",
	).One(&row)
	already := row.Cnt
	eligible := int(count) - already
	if eligible < 0 {
		eligible = 0
	}
	total := eligible * settings.StartingBalance
	return e.JSON(http.StatusOK, map[string]any{
		"accounts_total":  int(count),
		"already_granted": already,
		"eligible":        eligible,
		"per_account":     settings.StartingBalance,
		"total_emission":  total,
		"request_id":      requestIDFrom(e),
	})
}

// bulkWelcomeGrantHandler serves POST /api/aerun/admin/economy/bulk-welcome:
// the one-off issue of the starting balance to existing accounts (§3).
// Idempotent per account by domain key; banned accounts are skipped
// (frozen wallet), deleted ones never listed.
func bulkWelcomeGrantHandler(e *core.RequestEvent) error {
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
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		settings, err := requireEconomyEnabled(txApp)
		if err != nil {
			return 0, nil, err
		}
		if settings.StartingBalance <= 0 {
			return 0, nil, validationError("starting balance is zero; nothing to issue")
		}
		accounts, err := txApp.FindAllRecords(usersCollectionName, notDeletedUsersExpr())
		if err != nil {
			return 0, nil, internalError("failed to list accounts", err)
		}
		granted, skipped := 0, 0
		for _, account := range accounts {
			if account.GetString("status") == string(auth.StatusBanned) {
				skipped++
				continue
			}
			_, err := applyLedgerLeg(txApp, ledgerLeg{
				Type:           "welcome",
				InitiatorID:    e.Auth.Id,
				RecipientID:    account.Id,
				WalletID:       account.Id,
				Amount:         settings.StartingBalance,
				CountsAsEarned: true,
				Source:         economySourceAdmin,
				Reason:         reason,
				IdempotencyKey: economyBulkGrantPrefix + account.Id,
			})
			if err != nil {
				return 0, nil, err
			}
			granted++
		}
		_ = recordAuditLog(txApp, "economy_bulk_welcome", e.Auth.Id, map[string]any{
			"per_account": settings.StartingBalance,
			"granted":     granted,
			"skipped":     skipped,
			"reason":      reason,
		})
		return http.StatusOK, map[string]any{
			"granted":     granted,
			"skipped":     skipped,
			"per_account": settings.StartingBalance,
			"request_id":  requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}
