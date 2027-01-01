package pocketbase

// Achievements: a gamification system beside the economy (currency),
// rewards (awards) and the inventory (items). Its native reward is
// the badge itself — proof of unlocking, shown on the profile card,
// never in the inventory, never giftable. Optional payload legs ride
// along: an item (inventory system), an award (rewards system),
// currency (economy
// system). A leg whose system is off is SKIPPED at unlock time,
// recorded on the unlock row (skipped_legs, the rule-grant pattern),
// and never backfilled when the system returns.
//
// Payload-leg placement (recorded decision): in levels mode each
// level carries its OWN payload legs (payload_item_def_id /
// payload_award_def_id / payload_currency inside the level entry);
// the top-level fields of the same names serve single mode and read
// as defaults an admin form may copy into a level. Evaluation never
// merges the two: a level pays exactly its own legs.
//
// NO retroactive unlock: enabling the system or creating a definition
// grants nothing by itself. Existing members claim what they already
// earned through POST /me/achievements/check (idempotent, may unlock
// several levels at once, one summary notification); new events after
// enablement unlock automatically through the seams that already move
// the underlying counters (post publication incl. premoderation
// approval, reputation votes, ledger earnings, shop purchase, visit
// day change, registration). Progress is computed from existing
// counters/metrics — there is no progress table.

import (
	"encoding/json"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/router"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/SiJunma/aerun/backend/internal/auth"
	"github.com/SiJunma/aerun/backend/internal/economy"
)

const (
	achievementCategoriesCollection = "achievement_categories"
	achievementDefsCollection       = "achievement_defs"
	achievementUnlocksCollection    = "achievement_unlocks"

	achievementModeSingle = "single"
	achievementModeLevels = "levels"

	achievementSourceAuto   = "auto"
	achievementSourceClaim  = "claim"
	achievementSourceManual = "manual"
	// achievementSourceConverted marks unlocks that arrived by
	// converting an award into this achievement (owner, 2026-12-31):
	// the holder already had the badge, so no notification and no
	// payload are paid for the transfer.
	achievementSourceConverted = "converted"

	// economySourceAchievement tags ledger/item/award provenance of a
	// payload leg paid by an unlock.
	economySourceAchievement = "achievement"
)

// achievementConditionTypes is the closed v1 condition vocabulary.
// Every value reads data that already exists; no new metric is
// invented for achievements.
var achievementConditionTypes = map[string]bool{
	"registered":       true, // the account exists
	"posts":            true, // users.posts_count (approved posts)
	"game_posts":       true, // users.game_post_count
	"topics":           true, // users.topics_count
	"account_age_days": true, // days since users.created
	"streak_days":      true, // economy_user_metrics.current_streak
	"post_in_topic":    true, // approved post in condition_target topic
	"post_in_category": true, // approved post in condition_target category
	"reputation":       true, // users.reputation
	"currency_earned":  true, // users.economy_earned_total
	"first_purchase":   true, // a shop order with buyer = user
	// Date-window conditions (owner, 2026-12-31): the event badge.
	// registered_between reads users.created; visited_between is
	// earned by being present (visit seam or claim) while the forum
	// date is inside the window — after it closes, no new unlocks.
	"registered_between": true,
	"visited_between":    true,
}

// achievementRangeConditions carry condition_from/condition_to
// (forum-local YYYY-MM-DD, inclusive) instead of a target id.
var achievementRangeConditions = map[string]bool{
	"registered_between": true,
	"visited_between":    true,
}

// achievementDateInRange compares forum-local dates lexically
// (YYYY-MM-DD sorts chronologically); an unset bound is open.
func achievementDateInRange(day, from, to string) bool {
	if from != "" && day < from {
		return false
	}
	if to != "" && day > to {
		return false
	}
	return true
}

// achievementLevel is one rung of a levels-mode definition. Title and
// Icon are optional overrides of the definition's own; the payload
// legs are this level's alone (see the package comment).
type achievementLevel struct {
	Level             int               `json:"level"`
	Threshold         int               `json:"threshold"`
	Title             map[string]string `json:"title,omitempty"`
	Description       map[string]string `json:"description,omitempty"`
	ShortText         map[string]string `json:"short_text,omitempty"`
	Icon              string            `json:"icon,omitempty"`
	ImageURL          string            `json:"image_url,omitempty"`
	PayloadItemDefID  string            `json:"payload_item_def_id"`
	PayloadAwardDefID string            `json:"payload_award_def_id"`
	PayloadCurrency   int               `json:"payload_currency"`
}

// decodeAchievementLevels reads the levels JSON column defensively: a
// malformed stored value reads as no levels, never as garbage the
// evaluator would have to guess at.
func decodeAchievementLevels(raw any) []achievementLevel {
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
	var levels []achievementLevel
	if err := json.Unmarshal(data, &levels); err != nil {
		return nil
	}
	sort.Slice(levels, func(i, j int) bool { return levels[i].Level < levels[j].Level })
	return levels
}

// bilingualPayload renders a stored {ru,en} leaf with both keys always
// present, so the client never distinguishes "missing" from "empty".
func bilingualPayload(raw any) map[string]string {
	decoded := decodeBilingual(raw)
	return map[string]string{"ru": decoded["ru"], "en": decoded["en"]}
}

func achievementDefPayload(row *core.Record) map[string]any {
	levels := decodeAchievementLevels(row.Get("levels"))
	levelPayloads := make([]map[string]any, 0, len(levels))
	for _, lv := range levels {
		payload := map[string]any{
			"level":                lv.Level,
			"threshold":            lv.Threshold,
			"payload_item_def_id":  lv.PayloadItemDefID,
			"payload_award_def_id": lv.PayloadAwardDefID,
			"payload_currency":     lv.PayloadCurrency,
		}
		if len(lv.Title) > 0 {
			payload["title"] = map[string]string{"ru": lv.Title["ru"], "en": lv.Title["en"]}
		}
		if len(lv.Description) > 0 {
			payload["description"] = map[string]string{"ru": lv.Description["ru"], "en": lv.Description["en"]}
		}
		if len(lv.ShortText) > 0 {
			payload["short_text"] = map[string]string{"ru": lv.ShortText["ru"], "en": lv.ShortText["en"]}
		}
		if lv.Icon != "" {
			payload["icon"] = lv.Icon
		}
		if lv.ImageURL != "" {
			payload["image_url"] = lv.ImageURL
		}
		levelPayloads = append(levelPayloads, payload)
	}
	mode := row.GetString("mode")
	if mode == "" {
		mode = achievementModeSingle
	}
	return map[string]any{
		"id":                   row.Id,
		"title":                bilingualPayload(row.Get("title")),
		"description":          bilingualPayload(row.Get("description")),
		"short_text":           bilingualPayload(row.Get("short_text")),
		"icon":                 row.GetString("icon"),
		"image_url":            row.GetString("image_url"),
		"color":                row.GetString("color"),
		"category_id":          row.GetString("category_id"),
		"secret":               row.GetBool("secret"),
		"enabled":              row.GetBool("enabled"),
		"sort_order":           row.GetInt("sort_order"),
		"condition_type":       row.GetString("condition_type"),
		"condition_target":     row.GetString("condition_target"),
		"condition_from":       row.GetString("condition_from"),
		"condition_to":         row.GetString("condition_to"),
		"mode":                 mode,
		"threshold":            row.GetInt("threshold"),
		"levels":               levelPayloads,
		"payload_item_def_id":  row.GetString("payload_item_def_id"),
		"payload_award_def_id": row.GetString("payload_award_def_id"),
		"payload_currency":     row.GetInt("payload_currency"),
	}
}

// achievementCategoryPayload renders a category. The legacy enabled
// column is deliberately not exposed: it was written false by the old
// create form and read nowhere (owner, 2026-12-31: remove the dead
// flag, keep the column).
func achievementCategoryPayload(row *core.Record) map[string]any {
	return map[string]any{
		"id":         row.Id,
		"slug":       row.GetString("slug"),
		"title":      bilingualPayload(row.Get("title")),
		"sort_order": row.GetInt("sort_order"),
	}
}

// achievementLookForLevel resolves the image and emoji icon a badge
// shows at one level: the rung's own where defined, the definition's
// otherwise (mirrors awardLookForLevel). Single mode's level 0 and an
// unknown level read the definition's own.
func achievementLookForLevel(def *core.Record, level int) (imageURL, icon string) {
	imageURL = def.GetString("image_url")
	icon = def.GetString("icon")
	for _, rung := range decodeAchievementLevels(def.Get("levels")) {
		if rung.Level == level {
			if rung.ImageURL != "" {
				imageURL = rung.ImageURL
			}
			if rung.Icon != "" {
				icon = rung.Icon
			}
		}
	}
	return imageURL, icon
}

// achievementTargets resolves a definition to its unlockable rungs:
// one level-0 rung in single mode (top-level payload legs), the
// stored levels in levels mode (per-level payload legs).
func achievementTargets(def *core.Record) []achievementLevel {
	if def.GetString("mode") == achievementModeLevels {
		return decodeAchievementLevels(def.Get("levels"))
	}
	threshold := def.GetInt("threshold")
	if threshold < 1 {
		threshold = 1
	}
	return []achievementLevel{{
		Level:             0,
		Threshold:         threshold,
		PayloadItemDefID:  def.GetString("payload_item_def_id"),
		PayloadAwardDefID: def.GetString("payload_award_def_id"),
		PayloadCurrency:   def.GetInt("payload_currency"),
	}}
}

// ---- Progress -----------------------------------------------------------------

// achievementProgress reads one account's condition values from the
// existing counters. The metrics row is read, never created, on this
// path: a member who never posted has streak 0, not a fresh row.
type achievementProgress struct {
	app     core.App
	user    *core.Record
	metrics *core.Record
	loaded  bool
}

func newAchievementProgress(app core.App, user *core.Record) *achievementProgress {
	return &achievementProgress{app: app, user: user}
}

func (p *achievementProgress) streak() int {
	if !p.loaded {
		p.loaded = true
		if row, err := p.app.FindFirstRecordByData(economyUserMetricsCollection, "user_id", p.user.Id); err == nil {
			p.metrics = row
		}
	}
	if p.metrics == nil {
		return 0
	}
	return p.metrics.GetInt("current_streak")
}

// value returns the current condition value for one definition.
// Post-existence conditions count APPROVED, non-draft posts only —
// the premoderation seam: a pending post moves nothing until approval
// publishes it (the same predicate the feed and counters use).
func (p *achievementProgress) value(def *core.Record) int {
	v := p.count(def)
	switch def.GetString("condition_type") {
	case "post_in_topic", "post_in_category", "first_purchase":
		return min(v, 1)
	}
	return v
}

// Keep exact counts for the automatic 0 -> 1 transition.
func (p *achievementProgress) count(def *core.Record) int {
	switch def.GetString("condition_type") {
	case "registered":
		return 1
	case "registered_between":
		created := p.user.GetDateTime("created").Time()
		if created.IsZero() {
			return 0
		}
		loc := loadEconomySettings(p.app).forumLocation()
		day := created.In(loc).Format("2006-01-02")
		if achievementDateInRange(day, def.GetString("condition_from"), def.GetString("condition_to")) {
			return 1
		}
		return 0
	case "visited_between":
		// Presence inside the window: the visit seam and the claim
		// button both run while the member is here, so "today is in
		// the window" is the whole condition. After the window
		// closes the value is 0 and the badge can no longer be
		// claimed — that is the point of a claim period.
		loc := loadEconomySettings(p.app).forumLocation()
		today := time.Now().In(loc).Format("2006-01-02")
		if achievementDateInRange(today, def.GetString("condition_from"), def.GetString("condition_to")) {
			return 1
		}
		return 0
	case "posts":
		return p.user.GetInt("posts_count")
	case "game_posts":
		return p.user.GetInt("game_post_count")
	case "topics":
		return p.user.GetInt("topics_count")
	case "account_age_days":
		created := p.user.GetDateTime("created").Time()
		if created.IsZero() {
			return 0
		}
		days := int(time.Since(created) / (24 * time.Hour))
		if days < 0 {
			return 0
		}
		return days
	case "streak_days":
		return p.streak()
	case "reputation":
		return p.user.GetInt("reputation")
	case "currency_earned":
		return p.user.GetInt("economy_earned_total")
	case "post_in_topic":
		target := def.GetString("condition_target")
		if target == "" {
			return 0
		}
		n, err := p.app.CountRecords(postsCollectionName,
			dbx.HashExp{"author_id": p.user.Id, "topic_id": target}, approvedPostsExpr())
		if err != nil {
			return 0
		}
		return int(n)
	case "post_in_category":
		target := def.GetString("condition_target")
		if target == "" {
			return 0
		}
		var row struct {
			Cnt int `db:"cnt"`
		}
		err := p.app.DB().NewQuery(
			"SELECT COUNT(*) AS cnt FROM " + postsCollectionName + " p" +
				" JOIN " + topicsCollectionName + " t ON t.id = p.topic_id" +
				" WHERE p.author_id = {:user} AND t.category_id = {:cat}" +
				" AND (p.is_draft = {:no} OR p.is_draft IS NULL)" +
				" AND (p.moderation_state = {:approved} OR p.moderation_state IS NULL OR p.moderation_state = '')",
		).Bind(dbx.Params{
			"user": p.user.Id, "cat": target, "no": false, "approved": moderationApproved,
		}).One(&row)
		if err != nil {
			return 0
		}
		return row.Cnt
	case "first_purchase":
		// Any shop order where the user is the buyer counts. Orders
		// are born "completed"; a later refund/sell-back changes the
		// status but not the fact that the first purchase happened,
		// so status is deliberately not filtered here.
		n, err := p.app.CountRecords(economyOrdersCollection,
			dbx.HashExp{"buyer_id": p.user.Id})
		if err != nil {
			return 0
		}
		return int(n)
	}
	return 0
}

// ---- Unlocking ----------------------------------------------------------------

// achievementUnlocked is one newly unlocked rung, the shape the check
// endpoint answers with and the notification payload carries.
type achievementUnlocked struct {
	DefID string            `json:"def_id"`
	Level int               `json:"level"`
	Title map[string]string `json:"title"`
	Icon  string            `json:"icon"`
}

func unlockedPayload(def *core.Record, target achievementLevel) achievementUnlocked {
	title := bilingualPayload(def.Get("title"))
	if len(target.Title) > 0 && (target.Title["ru"] != "" || target.Title["en"] != "") {
		title = map[string]string{"ru": target.Title["ru"], "en": target.Title["en"]}
	}
	icon := def.GetString("icon")
	if target.Icon != "" {
		icon = target.Icon
	}
	return achievementUnlocked{DefID: def.Id, Level: target.Level, Title: title, Icon: icon}
}

// payAchievementPayload pays the payload legs of one rung whose
// systems are on and reports the skipped leg names. A leg is skipped
// when its system is disabled OR its definition is missing/disabled
// (an admin may retire an item after configuring the badge; the badge
// still unlocks, the skip is recorded, nothing is deferred). The
// caller inserts the unlock row BEFORE paying, so a unique-index race
// can never double-pay: the loser never reaches this function.
func payAchievementPayload(txApp core.App, settings economySettings, userID, unlockID string, target achievementLevel) ([]string, error) {
	skipped := []string{}
	if target.PayloadItemDefID != "" {
		def := loadItemDef(txApp, target.PayloadItemDefID)
		if !settings.InventoryEnabled || def == nil || !def.GetBool("enabled") {
			skipped = append(skipped, "item")
		} else if err := grantInventoryItem(txApp, userID, target.PayloadItemDefID, economySourceAchievement, unlockID); err != nil {
			return skipped, err
		}
	}
	if target.PayloadAwardDefID != "" {
		def, err := txApp.FindRecordById(economyAwardDefsCollection, target.PayloadAwardDefID)
		if !settings.RewardsEnabled || err != nil || def == nil || !def.GetBool("enabled") {
			skipped = append(skipped, "award")
		} else if err := grantAward(txApp, userID, target.PayloadAwardDefID, economySourceAchievement, unlockID, ""); err != nil {
			return skipped, err
		}
	}
	if target.PayloadCurrency > 0 {
		if !settings.Enabled {
			skipped = append(skipped, "currency")
		} else if _, err := applyLedgerLeg(txApp, ledgerLeg{
			Type:           economySourceAchievement,
			InitiatorID:    userID,
			RecipientID:    userID,
			WalletID:       userID,
			Amount:         target.PayloadCurrency,
			CountsAsEarned: true,
			Source:         economySourceAchievement,
			SourceID:       unlockID,
			Reason:         "achievement reward",
			IdempotencyKey: "achievement:" + unlockID,
		}); err != nil {
			return skipped, err
		}
	}
	return skipped, nil
}

// unlockAchievementRung inserts the unlock row and pays its payload.
// Already-unlocked (including a lost unique race) is a quiet
// (false, nil): evaluation is idempotent by construction.
func unlockAchievementRung(txApp core.App, settings economySettings, userID string, def *core.Record, target achievementLevel, source string) (bool, error) {
	col, err := txApp.FindCollectionByNameOrId(achievementUnlocksCollection)
	if err != nil {
		return false, internalError("achievement unlocks collection unavailable", err)
	}
	row := core.NewRecord(col)
	row.Set("user_id", userID)
	row.Set("def_id", def.Id)
	row.Set("level", target.Level)
	row.Set("source", source)
	row.Set("skipped_legs", "[]")
	if err := txApp.Save(row); err != nil {
		// Unique (user, def, level): somebody already unlocked this
		// rung. That is the answer, not an error.
		if existing := findAchievementUnlock(txApp, userID, def.Id, target.Level); existing != nil {
			return false, nil
		}
		return false, internalError("failed to record achievement unlock", err)
	}
	skipped, err := payAchievementPayload(txApp, settings, userID, row.Id, target)
	if err != nil {
		return false, err
	}
	if len(skipped) > 0 {
		if raw, merr := json.Marshal(skipped); merr == nil {
			row.Set("skipped_legs", string(raw))
			if err := txApp.Save(row); err != nil {
				return false, internalError("failed to record skipped achievement legs", err)
			}
		}
	}
	return true, nil
}

func findAchievementUnlock(app core.App, userID, defID string, level int) *core.Record {
	var rows []*core.Record
	if err := app.RecordQuery(achievementUnlocksCollection).
		AndWhere(dbx.HashExp{"user_id": userID, "def_id": defID, "level": level}).
		Limit(1).All(&rows); err != nil || len(rows) == 0 {
		return nil
	}
	return rows[0]
}

// userAchievementUnlocks loads every unlock row of one account,
// grouped by definition id.
func userAchievementUnlocks(app core.App, userID string) map[string][]*core.Record {
	out := map[string][]*core.Record{}
	var rows []*core.Record
	if err := app.RecordQuery(achievementUnlocksCollection).
		AndWhere(dbx.HashExp{"user_id": userID}).
		OrderBy("level ASC", "created ASC", "id ASC").All(&rows); err != nil {
		return out
	}
	for _, row := range rows {
		out[row.GetString("def_id")] = append(out[row.GetString("def_id")], row)
	}
	return out
}

// notifyAchievementsUnlocked posts ONE summary notification for a
// batch of newly unlocked rungs (a claim that unlocks ten badges is
// one notice, not ten). Best-effort: the unlock rows are the truth.
func notifyAchievementsUnlocked(txApp core.App, userID string, unlocked []achievementUnlocked) {
	if len(unlocked) == 0 {
		return
	}
	title := "Achievement unlocked"
	if len(unlocked) > 1 {
		title = "Achievements unlocked"
	}
	_, _ = createNotification(txApp, userID, "", "achievement_unlocked", title,
		map[string]any{"items": unlocked, "count": len(unlocked)})
}

// evaluateAchievements unlocks every enabled definition rung the
// account currently satisfies. changes nil means all types
// (the claim button); event seams pass only the types their event can
// move, keeping evaluation cheap. Disabled definitions never unlock.
// While the system is off this is a no-op — enabling later grants
// nothing retroactively; the claim button is the catch-up path.
func evaluateAchievements(txApp core.App, userID, source string, changes achievementChanges, notify bool) ([]achievementUnlocked, error) {
	settings := loadEconomySettings(txApp)
	if !settings.AchievementsEnabled || userID == "" {
		return nil, nil
	}
	user, err := txApp.FindRecordById(usersCollectionName, userID)
	if err != nil || user == nil || isUserDeleted(user) {
		return nil, nil
	}
	query := txApp.RecordQuery(achievementDefsCollection).
		AndWhere(dbx.HashExp{"enabled": true})
	if changes != nil {
		args := make([]any, 0, len(changes))
		for conditionType := range changes {
			args = append(args, conditionType)
		}
		query = query.AndWhere(dbx.In("condition_type", args...))
	}
	var defs []*core.Record
	if err := query.OrderBy("sort_order ASC", "created ASC").All(&defs); err != nil {
		return nil, internalError("failed to list achievement definitions", err)
	}
	existing := userAchievementUnlocks(txApp, userID)
	progress := newAchievementProgress(txApp, user)
	var unlocked []achievementUnlocked
	for _, def := range defs {
		kind := def.GetString("condition_type")
		change, changed := changes[kind]
		if source == achievementSourceAuto && (!changed || (change.target != "" && change.target != def.GetString("condition_target"))) {
			continue
		}
		have := map[int]bool{}
		for _, row := range existing[def.Id] {
			have[row.GetInt("level")] = true
		}
		value := progress.count(def)
		before := value - change.delta
		switch kind {
		case "first_purchase", "post_in_topic", "post_in_category":
			before, value = min(before, 1), min(value, 1)
		case "account_age_days":
			// A visit can only mark today's anniversary, and only for
			// definitions that were already live when the threshold passed.
			crossed := user.GetDateTime("created").Time().Add(time.Duration(value) * 24 * time.Hour)
			if crossed.After(change.since) && crossed.After(def.GetDateTime("updated").Time()) {
				before = value - 1
			}
		}
		for _, target := range achievementTargets(def) {
			if have[target.Level] || value < target.Threshold || (source == achievementSourceAuto && !economy.MilestoneReached(before, value, target.Threshold)) {
				continue
			}
			fresh, err := unlockAchievementRung(txApp, settings, userID, def, target, source)
			if err != nil {
				return unlocked, err
			}
			if fresh {
				unlocked = append(unlocked, unlockedPayload(def, target))
			}
		}
	}
	if notify {
		notifyAchievementsUnlocked(txApp, userID, unlocked)
	}
	return unlocked, nil
}

// evaluateAchievementsBestEffort is the event-seam form: an unlock
// failure must never roll back the post/vote/purchase that triggered
// it (the same rule the automation outbox lives by). The claim button
// remains the repair path for anything skipped here.
func evaluateAchievementsBestEffort(txApp core.App, userID string, changes achievementChanges) error {
	// PocketBase reuses the outer transaction for nested RunInTransaction.
	// A SQLite savepoint keeps badge and payload atomic without cancelling
	// the triggering action. Nested earned-currency evaluations get their own
	// innermost savepoint with the same name.
	if _, err := txApp.DB().NewQuery("SAVEPOINT achievement_event").Execute(); err != nil {
		return err
	}
	if _, err := evaluateAchievements(txApp, userID, achievementSourceAuto, changes, true); err != nil {
		if _, rollbackErr := txApp.DB().NewQuery("ROLLBACK TO achievement_event").Execute(); rollbackErr != nil {
			return rollbackErr
		}
		txApp.Logger().Warn("achievement evaluation failed", "error", err, "user_id", userID)
	}
	_, err := txApp.DB().NewQuery("RELEASE achievement_event").Execute()
	return err
}

type achievementChange struct {
	delta  int
	target string
	since  time.Time
}
type achievementChanges map[string]achievementChange

// achievementsFeatureOff is the frozen-system refusal, the twin of
// economyFeatureOff / rewardsFeatureOff.
func achievementsFeatureOff() error {
	return forbiddenError("achievements are disabled")
}

func requireAchievementsEnabled(app core.App) (economySettings, error) {
	settings := loadEconomySettings(app)
	if !settings.AchievementsEnabled {
		return settings, achievementsFeatureOff()
	}
	return settings, nil
}

// requireLiveAchievementAccount refuses guests, banned and deleted
// accounts on achievement mutations (the requireLiveEconomyAccount
// twin, naming this system).
func requireLiveAchievementAccount(e *core.RequestEvent) error {
	if e.Auth == nil {
		return forbiddenError("authentication is required")
	}
	if e.Auth.Collection().Name != usersCollectionName {
		return forbiddenError("this endpoint serves forum accounts only")
	}
	if AccessFrom(e).Status == auth.StatusBanned {
		return forbiddenError("banned accounts cannot use achievements")
	}
	if isUserDeleted(e.Auth) {
		return forbiddenError("deleted accounts cannot use achievements")
	}
	return nil
}

// ---- Own profile ---------------------------------------------------------------

// myAchievementsHandler serves GET /api/aerun/me/achievements: every
// definition the caller may see with their unlocks and progress to
// the next rung. Secret definitions the caller has not unlocked are
// EXCLUDED entirely (no list entry, no progress, no count). Disabled
// definitions appear only when already unlocked — shown as earned,
// with progress_target null (nothing more can be earned from them).
// current_level is the highest unlocked level (0 = none yet; single
// mode's only rung IS level 0, so maxed carries the earned signal).
// progress_target is the next locked rung's threshold, null when
// maxed or disabled.
func myAchievementsHandler(e *core.RequestEvent) error {
	if err := requireLiveAchievementAccount(e); err != nil {
		return err
	}
	if !loadEconomySettings(e.App).AchievementsEnabled {
		return e.JSON(http.StatusOK, map[string]any{
			"categories": []any{}, "items": []any{}, "enabled": false,
			"request_id": requestIDFrom(e),
		})
	}
	user, err := e.App.FindRecordById(usersCollectionName, e.Auth.Id)
	if err != nil || user == nil {
		return notFoundError("account not found")
	}
	var categories []*core.Record
	if err := e.App.RecordQuery(achievementCategoriesCollection).
		OrderBy("sort_order ASC", "created ASC").All(&categories); err != nil {
		return internalError("failed to list achievement categories", err)
	}
	categoryPayloads := make([]map[string]any, 0, len(categories))
	for _, row := range categories {
		categoryPayloads = append(categoryPayloads, achievementCategoryPayload(row))
	}
	var defs []*core.Record
	if err := e.App.RecordQuery(achievementDefsCollection).
		OrderBy("sort_order ASC", "created ASC").All(&defs); err != nil {
		return internalError("failed to list achievement definitions", err)
	}
	unlocks := userAchievementUnlocks(e.App, e.Auth.Id)
	progress := newAchievementProgress(e.App, user)
	items := make([]map[string]any, 0, len(defs))
	for _, def := range defs {
		rows := unlocks[def.Id]
		if def.GetBool("secret") && len(rows) == 0 {
			continue
		}
		if !def.GetBool("enabled") && len(rows) == 0 {
			continue
		}
		have := map[int]bool{}
		currentLevel := 0
		unlockedPayloads := make([]map[string]any, 0, len(rows))
		for _, row := range rows {
			have[row.GetInt("level")] = true
			if row.GetInt("level") > currentLevel {
				currentLevel = row.GetInt("level")
			}
			unlockedPayloads = append(unlockedPayloads, map[string]any{
				"level":       row.GetInt("level"),
				"unlocked_at": row.GetDateTime("created").String(),
				"source":      row.GetString("source"),
			})
		}
		var progressTarget any
		maxed := true
		for _, target := range achievementTargets(def) {
			if have[target.Level] {
				continue
			}
			maxed = false
			if def.GetBool("enabled") && progressTarget == nil {
				progressTarget = target.Threshold
			}
		}
		items = append(items, map[string]any{
			"def":              achievementDefPayload(def),
			"unlocked":         unlockedPayloads,
			"current_level":    currentLevel,
			"progress_current": progress.value(def),
			"progress_target":  progressTarget,
			"maxed":            maxed,
		})
	}
	return e.JSON(http.StatusOK, map[string]any{
		"categories": categoryPayloads,
		"items":      items,
		"enabled":    true,
		"request_id": requestIDFrom(e),
	})
}

// checkAchievementsHandler serves POST /api/aerun/me/achievements/check:
// the claim button. Evaluates every enabled definition, unlocks all
// earned-but-unclaimed rungs (several levels of one definition at
// once), answers with the newly unlocked only, and posts ONE summary
// notification. Idempotent: a repeat call unlocks nothing new.
func checkAchievementsHandler(e *core.RequestEvent) error {
	if err := requireLiveAchievementAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if _, err := requireAchievementsEnabled(txApp); err != nil {
			return 0, nil, err
		}
		unlocked, err := evaluateAchievements(txApp, e.Auth.Id, achievementSourceClaim, nil, true)
		if err != nil {
			return 0, nil, err
		}
		if unlocked == nil {
			unlocked = []achievementUnlocked{}
		}
		return http.StatusOK, map[string]any{
			"unlocked":   unlocked,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// userAchievementsHandler serves GET /api/aerun/users/{id}/achievements:
// the public badge showcase — unlocked rungs only, no progress.
// Secret badges show once unlocked (the reveal is the point); a
// locked secret never leaks, in the list or in any count.
func userAchievementsHandler(e *core.RequestEvent) error {
	userID := strings.TrimSpace(e.Request.PathValue("id"))
	if userID == "" {
		return validationError("user identifier is required")
	}
	if !loadEconomySettings(e.App).AchievementsEnabled {
		return e.JSON(http.StatusOK, map[string]any{
			"items": []any{}, "enabled": false, "request_id": requestIDFrom(e),
		})
	}
	owner, err := e.App.FindRecordById(usersCollectionName, userID)
	if err != nil || owner == nil || isUserDeleted(owner) {
		return notFoundError("user not found")
	}
	var rows []*core.Record
	if err := e.App.RecordQuery(achievementUnlocksCollection).
		AndWhere(dbx.HashExp{"user_id": userID}).
		OrderBy("created ASC", "id ASC").All(&rows); err != nil {
		return internalError("failed to list achievements", err)
	}
	defs := map[string]*core.Record{}
	for _, row := range rows {
		defID := row.GetString("def_id")
		if _, seen := defs[defID]; seen {
			continue
		}
		if def, err := e.App.FindRecordById(achievementDefsCollection, defID); err == nil && def != nil {
			defs[defID] = def
		}
	}
	items := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		def := defs[row.GetString("def_id")]
		if def == nil {
			continue
		}
		items = append(items, map[string]any{
			"def":         achievementDefPayload(def),
			"level":       row.GetInt("level"),
			"unlocked_at": row.GetDateTime("created").String(),
		})
	}
	return e.JSON(http.StatusOK, map[string]any{
		"items": items, "enabled": true, "request_id": requestIDFrom(e),
	})
}

// ---- Admin: definitions & categories -------------------------------------------
// Config read/write stays available while the system is off
// (configure-before-enable, like every gamification section). The
// definitions list opens to either gamification key — the grant key
// needs it to pick a badge for a manual unlock — while mutations
// split: definitions/categories are manage, grant/revoke are grant.

type achievementLevelForm struct {
	Level             int            `json:"level"`
	Threshold         int            `json:"threshold"`
	Title             map[string]any `json:"title"`
	Description       map[string]any `json:"description"`
	ShortText         map[string]any `json:"short_text"`
	Icon              string         `json:"icon"`
	ImageURL          string         `json:"image_url"`
	PayloadItemDefID  string         `json:"payload_item_def_id"`
	PayloadAwardDefID string         `json:"payload_award_def_id"`
	PayloadCurrency   int            `json:"payload_currency"`
}

type achievementDefForm struct {
	Title             map[string]any         `json:"title"`
	Description       map[string]any         `json:"description"`
	ShortText         map[string]any         `json:"short_text"`
	Icon              string                 `json:"icon"`
	ImageURL          string                 `json:"image_url"`
	Color             string                 `json:"color"`
	CategoryID        string                 `json:"category_id"`
	Secret            bool                   `json:"secret"`
	Enabled           bool                   `json:"enabled"`
	SortOrder         int                    `json:"sort_order"`
	ConditionType     string                 `json:"condition_type"`
	ConditionTarget   string                 `json:"condition_target"`
	ConditionFrom     string                 `json:"condition_from"`
	ConditionTo       string                 `json:"condition_to"`
	Mode              string                 `json:"mode"`
	Threshold         int                    `json:"threshold"`
	Levels            []achievementLevelForm `json:"levels"`
	PayloadItemDefID  string                 `json:"payload_item_def_id"`
	PayloadAwardDefID string                 `json:"payload_award_def_id"`
	PayloadCurrency   int                    `json:"payload_currency"`
}

func validateAchievementPayloadLegs(app core.App, itemDefID, awardDefID string, currency int) error {
	if currency < 0 || currency > economy.HardMaxAmount {
		return validationError("payload_currency is out of range")
	}
	if itemDefID != "" && loadItemDef(app, itemDefID) == nil {
		return validationError("unknown payload item definition")
	}
	if awardDefID != "" {
		if def, err := app.FindRecordById(economyAwardDefsCollection, awardDefID); err != nil || def == nil {
			return validationError("unknown payload award definition")
		}
	}
	return nil
}

// validateAchievementDefForm checks the form against the condition
// vocabulary and resolves references. It normalises in place: mode
// default, target cleared for untargeted conditions, threshold
// floored at 1 for the boolean conditions, levels sorted by level.
func validateAchievementDefForm(app core.App, f *achievementDefForm) error {
	if len(f.Title) == 0 {
		return validationError("title is required")
	}
	if !achievementConditionTypes[f.ConditionType] {
		return validationError("unknown condition_type")
	}
	if f.Mode == "" {
		f.Mode = achievementModeSingle
	}
	if f.Mode != achievementModeSingle && f.Mode != achievementModeLevels {
		return validationError("mode must be single or levels")
	}
	switch f.ConditionType {
	case "post_in_topic":
		if strings.TrimSpace(f.ConditionTarget) == "" {
			return validationError("condition_target (topic id) is required for post_in_topic")
		}
		if topic, err := app.FindRecordById(topicsCollectionName, strings.TrimSpace(f.ConditionTarget)); err != nil || topic == nil {
			return validationError("condition_target topic not found")
		}
	case "post_in_category":
		if strings.TrimSpace(f.ConditionTarget) == "" {
			return validationError("condition_target (category id) is required for post_in_category")
		}
		if cat, err := app.FindRecordById(categoriesCollectionName, strings.TrimSpace(f.ConditionTarget)); err != nil || cat == nil {
			return validationError("condition_target category not found")
		}
	default:
		f.ConditionTarget = ""
	}
	if achievementRangeConditions[f.ConditionType] {
		f.ConditionFrom = strings.TrimSpace(f.ConditionFrom)
		f.ConditionTo = strings.TrimSpace(f.ConditionTo)
		for _, day := range []string{f.ConditionFrom, f.ConditionTo} {
			if day == "" {
				return validationError("condition_from and condition_to are required for date-range conditions")
			}
			if _, err := time.Parse("2006-01-02", day); err != nil {
				return validationError("condition dates must be YYYY-MM-DD")
			}
		}
		if f.ConditionFrom > f.ConditionTo {
			return validationError("condition_from must not be after condition_to")
		}
	} else {
		f.ConditionFrom = ""
		f.ConditionTo = ""
	}
	if f.CategoryID != "" {
		if cat, err := app.FindRecordById(achievementCategoriesCollection, strings.TrimSpace(f.CategoryID)); err != nil || cat == nil {
			return validationError("category_id not found")
		}
	}
	if f.Mode == achievementModeSingle {
		switch f.ConditionType {
		case "registered", "post_in_topic", "post_in_category", "first_purchase", "registered_between", "visited_between":
			if f.Threshold < 1 {
				f.Threshold = 1
			}
		default:
			if f.Threshold < 1 {
				return validationError("threshold must be at least 1")
			}
		}
		f.Levels = nil
		return validateAchievementPayloadLegs(app, strings.TrimSpace(f.PayloadItemDefID), strings.TrimSpace(f.PayloadAwardDefID), f.PayloadCurrency)
	}
	if len(f.Levels) == 0 {
		return validationError("levels mode requires at least one level")
	}
	seen := map[int]bool{}
	for i := range f.Levels {
		lv := &f.Levels[i]
		if lv.Level < 1 {
			return validationError("level numbers must be at least 1")
		}
		if seen[lv.Level] {
			return validationError("level numbers must be unique")
		}
		seen[lv.Level] = true
		if lv.Threshold < 1 {
			return validationError("level thresholds must be at least 1")
		}
		if err := validateAchievementPayloadLegs(app, strings.TrimSpace(lv.PayloadItemDefID), strings.TrimSpace(lv.PayloadAwardDefID), lv.PayloadCurrency); err != nil {
			return err
		}
	}
	sort.Slice(f.Levels, func(i, j int) bool { return f.Levels[i].Level < f.Levels[j].Level })
	for i := 1; i < len(f.Levels); i++ {
		if f.Levels[i].Threshold <= f.Levels[i-1].Threshold {
			return validationError("level thresholds must strictly increase with level")
		}
	}
	return nil
}

func applyAchievementDefForm(row *core.Record, f *achievementDefForm) {
	row.Set("title", f.Title)
	row.Set("description", f.Description)
	row.Set("short_text", f.ShortText)
	row.Set("icon", strings.TrimSpace(f.Icon))
	row.Set("image_url", strings.TrimSpace(f.ImageURL))
	row.Set("color", strings.TrimSpace(f.Color))
	row.Set("category_id", strings.TrimSpace(f.CategoryID))
	row.Set("secret", f.Secret)
	row.Set("enabled", f.Enabled)
	row.Set("sort_order", f.SortOrder)
	row.Set("condition_type", f.ConditionType)
	row.Set("condition_target", strings.TrimSpace(f.ConditionTarget))
	row.Set("condition_from", f.ConditionFrom)
	row.Set("condition_to", f.ConditionTo)
	row.Set("mode", f.Mode)
	row.Set("threshold", f.Threshold)
	levels := make([]achievementLevel, 0, len(f.Levels))
	for _, lv := range f.Levels {
		level := achievementLevel{
			Level:             lv.Level,
			Threshold:         lv.Threshold,
			Icon:              strings.TrimSpace(lv.Icon),
			ImageURL:          strings.TrimSpace(lv.ImageURL),
			PayloadItemDefID:  strings.TrimSpace(lv.PayloadItemDefID),
			PayloadAwardDefID: strings.TrimSpace(lv.PayloadAwardDefID),
			PayloadCurrency:   lv.PayloadCurrency,
		}
		if title := bilingualStrings(lv.Title); title != nil {
			level.Title = title
		}
		if description := bilingualStrings(lv.Description); description != nil {
			level.Description = description
		}
		if shortText := bilingualStrings(lv.ShortText); shortText != nil {
			level.ShortText = shortText
		}
		levels = append(levels, level)
	}
	row.Set("levels", levels)
	row.Set("payload_item_def_id", strings.TrimSpace(f.PayloadItemDefID))
	row.Set("payload_award_def_id", strings.TrimSpace(f.PayloadAwardDefID))
	row.Set("payload_currency", f.PayloadCurrency)
}

func readAchievementDefForm(e *core.RequestEvent) (achievementDefForm, error) {
	var f achievementDefForm
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return f, err
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		return f, validationError("invalid JSON body")
	}
	if err := validateAchievementDefForm(e.App, &f); err != nil {
		return f, err
	}
	return f, nil
}

// listAchievementDefsAdminHandler serves GET /api/aerun/admin/achievements/defs.
func listAchievementDefsAdminHandler(e *core.RequestEvent) error {
	var defs []*core.Record
	if err := e.App.RecordQuery(achievementDefsCollection).
		OrderBy("sort_order ASC", "created ASC").All(&defs); err != nil {
		return internalError("failed to list achievement definitions", err)
	}
	defPayloads := make([]map[string]any, 0, len(defs))
	for _, row := range defs {
		defPayloads = append(defPayloads, achievementDefPayload(row))
	}
	var categories []*core.Record
	if err := e.App.RecordQuery(achievementCategoriesCollection).
		OrderBy("sort_order ASC", "created ASC").All(&categories); err != nil {
		return internalError("failed to list achievement categories", err)
	}
	categoryPayloads := make([]map[string]any, 0, len(categories))
	for _, row := range categories {
		categoryPayloads = append(categoryPayloads, achievementCategoryPayload(row))
	}
	return e.JSON(http.StatusOK, map[string]any{
		"defs": defPayloads, "categories": categoryPayloads, "request_id": requestIDFrom(e),
	})
}

// createAchievementDefHandler serves POST /api/aerun/admin/achievements/defs.
// Creating a definition grants nothing: no retroactive unlock.
func createAchievementDefHandler(e *core.RequestEvent) error {
	if err := requireLiveAchievementAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	f, err := readAchievementDefForm(e)
	if err != nil {
		return err
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		col, err := txApp.FindCollectionByNameOrId(achievementDefsCollection)
		if err != nil {
			return 0, nil, internalError("achievement definitions collection unavailable", err)
		}
		row := core.NewRecord(col)
		applyAchievementDefForm(row, &f)
		if err := txApp.Save(row); err != nil {
			return 0, nil, internalError("failed to create achievement definition", err)
		}
		_ = recordAuditLog(txApp, "achievement_def_created", e.Auth.Id, map[string]any{"def_id": row.Id})
		return http.StatusCreated, map[string]any{
			"def": achievementDefPayload(row), "request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// updateAchievementDefHandler serves PATCH /api/aerun/admin/achievements/defs/{id}.
// Only the single-field toggle is sparse ({enabled: boolean} changes
// nothing else, so a card toggle can never overwrite another admin's
// concurrent edit — the awards defect of 2026-12-31); full editor
// submissions pass the same validation as creation.
func updateAchievementDefHandler(e *core.RequestEvent) error {
	if err := requireLiveAchievementAccount(e); err != nil {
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
	var patch map[string]json.RawMessage
	if json.Unmarshal(raw, &patch) != nil {
		return validationError("invalid JSON body")
	}
	var enabled *bool
	var f achievementDefForm
	if len(patch) == 1 && patch["enabled"] != nil {
		if json.Unmarshal(patch["enabled"], &enabled) != nil || enabled == nil {
			return validationError("enabled must be a boolean")
		}
	} else {
		if err := json.Unmarshal(raw, &f); err != nil {
			return validationError("invalid JSON body")
		}
		if err := validateAchievementDefForm(e.App, &f); err != nil {
			return err
		}
	}
	id := e.Request.PathValue("id")
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		row, err := txApp.FindRecordById(achievementDefsCollection, id)
		if err != nil || row == nil {
			return 0, nil, notFoundError("achievement definition not found")
		}
		if enabled != nil {
			row.Set("enabled", *enabled)
		} else {
			applyAchievementDefForm(row, &f)
		}
		if err := txApp.Save(row); err != nil {
			return 0, nil, internalError("failed to update achievement definition", err)
		}
		_ = recordAuditLog(txApp, "achievement_def_updated", e.Auth.Id, map[string]any{"def_id": row.Id})
		return http.StatusOK, map[string]any{
			"def": achievementDefPayload(row), "request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// createAchievementCategoryHandler serves POST /api/aerun/admin/achievements/categories.
func createAchievementCategoryHandler(e *core.RequestEvent) error {
	if err := requireLiveAchievementAccount(e); err != nil {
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
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		return validationError("invalid JSON body")
	}
	if strings.TrimSpace(f.Slug) == "" {
		return validationError("slug is required")
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		col, err := txApp.FindCollectionByNameOrId(achievementCategoriesCollection)
		if err != nil {
			return 0, nil, internalError("achievement categories collection unavailable", err)
		}
		row := core.NewRecord(col)
		row.Set("slug", strings.TrimSpace(f.Slug))
		row.Set("title", f.Title)
		row.Set("sort_order", f.SortOrder)
		if err := txApp.Save(row); err != nil {
			return 0, nil, internalError("failed to create achievement category", err)
		}
		_ = recordAuditLog(txApp, "achievement_category_created", e.Auth.Id, map[string]any{"category_id": row.Id})
		return http.StatusCreated, map[string]any{
			"category": achievementCategoryPayload(row), "request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// ---- Admin: manual grant / revoke ----------------------------------------------

type achievementGrantForm struct {
	UserID string `json:"user_id"`
	DefID  string `json:"def_id"`
	Level  int    `json:"level"`
}

func readAchievementGrantForm(e *core.RequestEvent) (achievementGrantForm, error) {
	var f achievementGrantForm
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return f, err
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		return f, validationError("invalid JSON body")
	}
	if strings.TrimSpace(f.UserID) == "" || strings.TrimSpace(f.DefID) == "" {
		return f, validationError("user_id and def_id are required")
	}
	return f, nil
}

// achievementRungFor resolves a manual grant/revoke level to its rung.
func achievementRungFor(def *core.Record, level int) (achievementLevel, bool) {
	for _, target := range achievementTargets(def) {
		if target.Level == level {
			return target, true
		}
	}
	return achievementLevel{}, false
}

// adminGrantAchievementHandler serves POST /api/aerun/admin/achievements/grant.
// The payload legs pay under the same system gating as an automatic
// unlock (skipped legs recorded, no backfill). Frozen while the
// system is off. Already unlocked is an idempotent success.
func adminGrantAchievementHandler(e *core.RequestEvent) error {
	if err := requireLiveAchievementAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	f, err := readAchievementGrantForm(e)
	if err != nil {
		return err
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		settings, err := requireAchievementsEnabled(txApp)
		if err != nil {
			return 0, nil, err
		}
		target, err := txApp.FindRecordById(usersCollectionName, strings.TrimSpace(f.UserID))
		if err != nil || target == nil || isUserDeleted(target) {
			return 0, nil, notFoundError("user not found")
		}
		def, err := txApp.FindRecordById(achievementDefsCollection, strings.TrimSpace(f.DefID))
		if err != nil || def == nil {
			return 0, nil, notFoundError("achievement definition not found")
		}
		if !def.GetBool("enabled") {
			return 0, nil, validationError("achievement definition is disabled")
		}
		rung, ok := achievementRungFor(def, f.Level)
		if !ok {
			return 0, nil, validationError("level does not exist for this definition")
		}
		fresh, err := unlockAchievementRung(txApp, settings, target.Id, def, rung, achievementSourceManual)
		if err != nil {
			return 0, nil, err
		}
		if fresh {
			_ = recordAuditLog(txApp, "achievement_granted", e.Auth.Id, map[string]any{
				"user_id": target.Id, "def_id": def.Id, "level": f.Level,
			})
			notifyAchievementsUnlocked(txApp, target.Id, []achievementUnlocked{unlockedPayload(def, rung)})
		}
		return http.StatusOK, map[string]any{
			"unlocked": fresh, "request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// adminRevokeAchievementHandler serves POST /api/aerun/admin/achievements/revoke.
// Revoke deletes the unlock row; payload legs already paid are NOT
// clawed back (the badge was earned/granted and its additions spent
// or worn — revoking the proof does not rewrite that history).
// Frozen while the system is off; a missing row is an idempotent
// success.
func adminRevokeAchievementHandler(e *core.RequestEvent) error {
	if err := requireLiveAchievementAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	f, err := readAchievementGrantForm(e)
	if err != nil {
		return err
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if _, err := requireAchievementsEnabled(txApp); err != nil {
			return 0, nil, err
		}
		row := findAchievementUnlock(txApp, strings.TrimSpace(f.UserID), strings.TrimSpace(f.DefID), f.Level)
		if row == nil {
			return http.StatusOK, map[string]any{
				"revoked": false, "request_id": requestIDFrom(e),
			}, nil
		}
		if err := txApp.Delete(row); err != nil {
			return 0, nil, internalError("failed to revoke achievement", err)
		}
		_ = recordAuditLog(txApp, "achievement_revoked", e.Auth.Id, map[string]any{
			"user_id": f.UserID, "def_id": f.DefID, "level": f.Level,
		})
		return http.StatusOK, map[string]any{
			"revoked": true, "request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// deleteAchievementDefHandler serves
// DELETE /api/aerun/admin/achievements/defs/{id}. Deleting a
// definition cascades its unlock rows: the badge disappears from
// every profile that held it (owner, 2026-12-31: cascade like
// awards; disable is the non-destructive alternative and the admin
// confirm names the holders count). Payload legs already paid are
// not clawed back. Recreating the same definition later lets members
// re-claim it through «Проверить условия», paying payload legs a
// second time — an admin decision, recorded in the audit count.
func deleteAchievementDefHandler(e *core.RequestEvent) error {
	if err := requireLiveAchievementAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	id := e.Request.PathValue("id")
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		row, err := txApp.FindRecordById(achievementDefsCollection, id)
		if err != nil || row == nil {
			return 0, nil, notFoundError("achievement definition not found")
		}
		var unlocks []*core.Record
		if err := txApp.RecordQuery(achievementUnlocksCollection).
			AndWhere(dbx.HashExp{"def_id": id}).All(&unlocks); err != nil {
			return 0, nil, internalError("failed to list achievement unlocks", err)
		}
		for _, unlock := range unlocks {
			if err := txApp.Delete(unlock); err != nil {
				return 0, nil, internalError("failed to delete achievement unlock", err)
			}
		}
		if err := txApp.Delete(row); err != nil {
			return 0, nil, internalError("failed to delete achievement definition", err)
		}
		_ = recordAuditLog(txApp, "achievement_def_deleted", e.Auth.Id, map[string]any{
			"def_id": id, "unlocks_removed": len(unlocks),
		})
		return http.StatusOK, map[string]any{
			"deleted": true, "unlocks_removed": len(unlocks), "request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// updateAchievementCategoryHandler serves
// PATCH /api/aerun/admin/achievements/categories/{id}.
func updateAchievementCategoryHandler(e *core.RequestEvent) error {
	if err := requireLiveAchievementAccount(e); err != nil {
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
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		return validationError("invalid JSON body")
	}
	if strings.TrimSpace(f.Slug) == "" {
		return validationError("slug is required")
	}
	id := e.Request.PathValue("id")
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		row, err := txApp.FindRecordById(achievementCategoriesCollection, id)
		if err != nil || row == nil {
			return 0, nil, notFoundError("achievement category not found")
		}
		row.Set("slug", strings.TrimSpace(f.Slug))
		row.Set("title", f.Title)
		row.Set("sort_order", f.SortOrder)
		if err := txApp.Save(row); err != nil {
			return 0, nil, internalError("failed to update achievement category", err)
		}
		_ = recordAuditLog(txApp, "achievement_category_updated", e.Auth.Id, map[string]any{"category_id": row.Id})
		return http.StatusOK, map[string]any{
			"category": achievementCategoryPayload(row), "request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// deleteAchievementCategoryHandler serves
// DELETE /api/aerun/admin/achievements/categories/{id}. Deleting a
// category unassigns its definitions (category_id cleared), never
// deletes them.
func deleteAchievementCategoryHandler(e *core.RequestEvent) error {
	if err := requireLiveAchievementAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	id := e.Request.PathValue("id")
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		row, err := txApp.FindRecordById(achievementCategoriesCollection, id)
		if err != nil || row == nil {
			return 0, nil, notFoundError("achievement category not found")
		}
		var defs []*core.Record
		if err := txApp.RecordQuery(achievementDefsCollection).
			AndWhere(dbx.HashExp{"category_id": id}).All(&defs); err != nil {
			return 0, nil, internalError("failed to list achievement definitions", err)
		}
		for _, def := range defs {
			def.Set("category_id", "")
			if err := txApp.Save(def); err != nil {
				return 0, nil, internalError("failed to unassign achievement definition", err)
			}
		}
		if err := txApp.Delete(row); err != nil {
			return 0, nil, internalError("failed to delete achievement category", err)
		}
		_ = recordAuditLog(txApp, "achievement_category_deleted", e.Auth.Id, map[string]any{
			"category_id": id, "defs_unassigned": len(defs),
		})
		return http.StatusOK, map[string]any{
			"deleted": true, "defs_unassigned": len(defs), "request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// achievementLevelStatsPayload splits current holders by the level
// they hold, mirroring awardLevelStatsPayload: distinct members at
// their highest unlocked level, rows sum to holders_count. Defined
// rungs appear even at zero; a holder past the last defined rung
// still gets their own row. Single mode returns an empty list.
func achievementLevelStatsPayload(def *core.Record, counts map[int]int, membersTotal int64) []map[string]any {
	out := []map[string]any{}
	if def == nil || def.GetString("mode") != achievementModeLevels {
		return out
	}
	seen := map[int]bool{}
	for _, rung := range decodeAchievementLevels(def.Get("levels")) {
		if rung.Level >= 1 {
			seen[rung.Level] = true
		}
	}
	for level := range counts {
		if level >= 1 {
			seen[level] = true
		}
	}
	levels := make([]int, 0, len(seen))
	for level := range seen {
		levels = append(levels, level)
	}
	sort.Ints(levels)
	for _, level := range levels {
		count := counts[level]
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

// achievementHolders reads the unlock rows of one definition and
// folds them into holder items. Admin items are per unlock row (the
// revoke surface); public items are one per member at their highest
// level. Soft-deleted accounts are excluded from the public list and
// from every count.
func achievementHolders(app core.App, def *core.Record, admin bool) (items []map[string]any, holdersCount int, levelCounts map[int]int, err error) {
	var rows []*core.Record
	if err := app.RecordQuery(achievementUnlocksCollection).
		AndWhere(dbx.HashExp{"def_id": def.Id}).
		OrderBy("created DESC", "id DESC").All(&rows); err != nil {
		return nil, 0, nil, err
	}
	highestByUser := map[string]int{}
	liveUser := map[string]bool{}
	for _, row := range rows {
		userID := row.GetString("user_id")
		if userID == "" {
			continue
		}
		if _, seen := liveUser[userID]; !seen {
			user, uerr := app.FindRecordById(usersCollectionName, userID)
			liveUser[userID] = uerr == nil && user != nil && !isUserDeleted(user)
		}
		if !liveUser[userID] {
			continue
		}
		if level := row.GetInt("level"); level > highestByUser[userID] {
			highestByUser[userID] = level
		} else if _, ok := highestByUser[userID]; !ok {
			highestByUser[userID] = level
		}
	}
	levelCounts = map[int]int{}
	for _, level := range highestByUser {
		levelCounts[level]++
	}
	items = []map[string]any{}
	if admin {
		for _, row := range rows {
			item := map[string]any{
				"id":      row.Id,
				"user_id": row.GetString("user_id"),
				"level":   row.GetInt("level"),
				"source":  row.GetString("source"),
				"created": row.GetDateTime("created").String(),
			}
			if user, uerr := app.FindRecordById(usersCollectionName, row.GetString("user_id")); uerr == nil && user != nil {
				item["nickname"] = user.GetString("nickname")
				item["avatar_url"] = user.GetString("avatar_url")
			}
			items = append(items, item)
		}
		return items, len(highestByUser), levelCounts, nil
	}
	seen := map[string]bool{}
	for _, row := range rows {
		userID := row.GetString("user_id")
		if userID == "" || seen[userID] || !liveUser[userID] {
			continue
		}
		seen[userID] = true
		user, uerr := app.FindRecordById(usersCollectionName, userID)
		if uerr != nil || user == nil {
			continue
		}
		items = append(items, map[string]any{
			"user_id":    userID,
			"nickname":   user.GetString("nickname"),
			"avatar_url": user.GetString("avatar_url"),
			"level":      highestByUser[userID],
			"created":    row.GetDateTime("created").String(),
		})
	}
	return items, len(items), levelCounts, nil
}

func achievementHoldersResponse(e *core.RequestEvent, def *core.Record, admin bool) error {
	items, holdersCount, levelCounts, err := achievementHolders(e.App, def, admin)
	if err != nil {
		return internalError("failed to list achievement holders", err)
	}
	membersTotal, err := e.App.CountRecords(usersCollectionName, notDeletedUsersExpr())
	if err != nil {
		return internalError("failed to count members", err)
	}
	percent := 0.0
	if membersTotal > 0 {
		percent = float64(holdersCount) * 100 / float64(membersTotal)
	}
	return e.JSON(http.StatusOK, map[string]any{
		"items": items, "enabled": true, "secret": def.GetBool("secret"),
		"holders_count": holdersCount, "members_total": membersTotal,
		"percent":     percent,
		"level_stats": achievementLevelStatsPayload(def, levelCounts, membersTotal),
		"request_id":  requestIDFrom(e),
	})
}

// listAchievementHoldersAdminHandler serves
// GET /api/aerun/admin/achievements/defs/{id}/holders: unlock rows
// newest first — the revoke surface lives here, not in the grant
// form. Either gamification key may read; revoke stays grant-only.
// Secret definitions show their holders here (admin surface); that
// does not change profile secrecy.
func listAchievementHoldersAdminHandler(e *core.RequestEvent) error {
	if err := requireLiveAchievementAccount(e); err != nil {
		return err
	}
	def, err := e.App.FindRecordById(achievementDefsCollection, strings.TrimSpace(e.Request.PathValue("id")))
	if err != nil || def == nil {
		return notFoundError("achievement definition not found")
	}
	return achievementHoldersResponse(e, def, true)
}

// listAchievementHoldersPublicHandler serves
// GET /api/aerun/achievements/{id}/holders: the profile modal's
// holders list + stats. A secret achievement reveals no holders,
// count or percent to anyone who has not unlocked it (owner,
// 2026-12-31: «каталог без секретных» — the same secrecy covers this
// endpoint); a member who holds it and staff see the list, because
// the badge is already public in every holder's profile.
func listAchievementHoldersPublicHandler(e *core.RequestEvent) error {
	if !loadEconomySettings(e.App).AchievementsEnabled {
		return e.JSON(http.StatusOK, map[string]any{
			"items": []any{}, "enabled": false, "secret": false,
			"holders_count": 0, "members_total": 0, "percent": 0,
			"level_stats": []map[string]any{},
			"request_id":  requestIDFrom(e),
		})
	}
	def, err := e.App.FindRecordById(achievementDefsCollection, strings.TrimSpace(e.Request.PathValue("id")))
	if err != nil || def == nil {
		return notFoundError("achievement definition not found")
	}
	if def.GetBool("secret") && !isEconomyAdmin(AccessFrom(e)) {
		holds := false
		if e.Auth != nil {
			var rows []*core.Record
			if err := e.App.RecordQuery(achievementUnlocksCollection).
				AndWhere(dbx.HashExp{"user_id": e.Auth.Id, "def_id": def.Id}).
				Limit(1).All(&rows); err == nil && len(rows) > 0 {
				holds = true
			}
		}
		if !holds {
			return e.JSON(http.StatusOK, map[string]any{
				"items": []any{}, "enabled": true, "secret": true,
				"request_id": requestIDFrom(e),
			})
		}
	}
	return achievementHoldersResponse(e, def, false)
}

// registerAchievementRoutes binds the achievements surface. Called
// from registerEconomyPhaseRoutes so the gamification route table
// stays one block.
func registerAchievementRoutes(group *router.RouterGroup[*core.RequestEvent]) {
	group.GET("/me/achievements", myAchievementsHandler)
	group.POST("/me/achievements/check", checkAchievementsHandler).BindFunc(enforceIdempotency)
	group.GET("/users/{id}/achievements", userAchievementsHandler).BindFunc(requireAdmitted)
	group.GET("/admin/achievements/defs", listAchievementDefsAdminHandler).
		BindFunc(RequireAnyPermission(auth.PermManageEconomy, auth.PermEconomyGrant))
	group.POST("/admin/achievements/defs", createAchievementDefHandler).
		BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.PATCH("/admin/achievements/defs/{id}", updateAchievementDefHandler).
		BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.DELETE("/admin/achievements/defs/{id}", deleteAchievementDefHandler).
		BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.GET("/admin/achievements/defs/{id}/holders", listAchievementHoldersAdminHandler).
		BindFunc(RequireAnyPermission(auth.PermManageEconomy, auth.PermEconomyGrant))
	group.GET("/achievements/{id}/holders", listAchievementHoldersPublicHandler).BindFunc(requireAdmitted)
	group.POST("/admin/achievements/categories", createAchievementCategoryHandler).
		BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.PATCH("/admin/achievements/categories/{id}", updateAchievementCategoryHandler).
		BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.DELETE("/admin/achievements/categories/{id}", deleteAchievementCategoryHandler).
		BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.POST("/admin/achievements/grant", adminGrantAchievementHandler).
		BindFunc(RequirePermission(auth.PermEconomyGrant)).BindFunc(enforceIdempotency)
	group.POST("/admin/achievements/revoke", adminRevokeAchievementHandler).
		BindFunc(RequirePermission(auth.PermEconomyGrant)).BindFunc(enforceIdempotency)
	group.POST("/admin/achievements/convert-from-award", convertAwardToAchievementHandler).
		BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
	group.POST("/admin/achievements/convert-to-award", convertAchievementToAwardHandler).
		BindFunc(RequirePermission(auth.PermManageEconomy)).BindFunc(enforceIdempotency)
}

// maybeRegisteredAchievements is the registration seam (email/password
// and OAuth sign-up alike): a brand-new account is the "registered"
// event. Best-effort in its own transaction — the account already
// exists and registration must not fail on a badge. Existing accounts
// get nothing retroactively; the claim button is theirs.
func maybeRegisteredAchievements(app core.App, userID string) {
	if userID == "" || !loadForumSettings(app).EnableAchievements {
		return
	}
	_ = app.RunInTransaction(func(txApp core.App) error {
		return evaluateAchievementsBestEffort(txApp, userID, achievementChanges{"registered": {delta: 1}, "registered_between": {delta: 1}, "visited_between": {delta: 1}})
	})
}

// recordVisitDay is the visit seam, called from the presence
// heartbeat. The streak metric is CORE since the Top page
// (PLAN_TOP_PAGE.md §3): the first beat of a new forum day advances
// it whether or not any gamification system is on, and achievements
// (when enabled) evaluate visit conditions on the same advance.
// Day-gated: while the metrics row already carries today's forum day
// it costs one settings read and one metrics lookup and writes
// nothing. A visit day is an active day — the same metric post
// activity advances, never double-counted: both paths check
// last_active_day. Best-effort throughout: presence must never fail
// on a streak.
func recordVisitDay(app core.App, userID string) {
	if userID == "" {
		return
	}
	settings := loadEconomySettings(app)
	today := economy.ForumDayOf(time.Now(), settings.forumLocation())
	if row, err := app.FindFirstRecordByData(economyUserMetricsCollection, "user_id", userID); err == nil && row != nil {
		if row.GetString("last_active_day") == today {
			// Already counted today — but a visited_between window
			// may have opened (or the definition been created or
			// converted) after the first beat: the badge must still
			// trigger on this visit, not tomorrow (owner,
			// 2026-12-31). One cheap existence check gates the
			// evaluation, so ordinary heartbeats stay cheap.
			maybeVisitedBetween(app, userID, settings, today)
			return
		}
	}
	_ = app.RunInTransaction(func(txApp core.App) error {
		m := loadOrCreateMetrics(txApp, userID)
		if m == nil || m.GetString("last_active_day") == today {
			return nil
		}
		before := m.GetInt("current_streak")
		last := m.GetDateTime("updated").Time()
		_, streak := advanceStreak(txApp, m, today, settings)
		m.Set("current_streak", streak)
		if err := txApp.Save(m); err != nil {
			return err
		}
		if settings.AchievementsEnabled {
			return evaluateAchievementsBestEffort(txApp, userID, achievementChanges{"streak_days": {delta: streak - before}, "account_age_days": {since: last}, "visited_between": {delta: 1}})
		}
		return nil
	})
}

// maybeVisitedBetween evaluates visited_between definitions whose
// window includes today, for a member whose visit day was already
// counted. No live window — no work beyond the count query.
func maybeVisitedBetween(app core.App, userID string, settings economySettings, today string) {
	if !settings.AchievementsEnabled {
		return
	}
	n, err := app.CountRecords(achievementDefsCollection,
		dbx.HashExp{"enabled": true, "condition_type": "visited_between"},
		dbx.NewExp("condition_from <= {:today} AND condition_to >= {:today}", dbx.Params{"today": today}))
	if err != nil || n == 0 {
		return
	}
	_ = app.RunInTransaction(func(txApp core.App) error {
		return evaluateAchievementsBestEffort(txApp, userID, achievementChanges{"visited_between": {delta: 1}})
	})
}
