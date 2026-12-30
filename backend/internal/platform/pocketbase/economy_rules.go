package pocketbase

// Economy automation engine (CONCEPT_ECONOMY.md §8, phase 5): declarative
// rules (trigger + место/рубеж/тип conditions + rewards + limits) fed by
// an outbox of source events. The event is written INSIDE the publishing
// transaction; a cron worker applies rules asynchronously and
// idempotently (event + rule + user), so a broken rule never fails a
// post (§8). Application records a grant row per reward with the rule
// VERSION snapshot; edits never rewrite history. Retroactive runs and
// clawbacks reuse the same grant rows with domain idempotency keys.

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/SiJunma/aerun/backend/internal/economy"
)

const (
	economyRulesCollection       = "economy_rules"
	economyEventsCollection      = "economy_events"
	economyRuleGrantsCollection  = "economy_rule_grants"
	economyUserMetricsCollection = "economy_user_metrics"

	economyEventPending = "pending"
	economyEventDone    = "done"
	economyEventFailed  = "failed"

	economyGrantActive = "active"
	economyGrantClawed = "clawed_back"

	economyEventDailyVisit = "daily_visit"
)

// ruleConditions is the место/рубеж/тип condition bundle (§15.8 п.4).
type ruleConditions struct {
	CategoriesInclude []string `json:"categories_include,omitempty"`
	CategoriesExclude []string `json:"categories_exclude,omitempty"`
	GameTopicOnly     bool     `json:"game_topic_only,omitempty"`
	NonGameOnly       bool     `json:"non_game_only,omitempty"`
	MinSigns          int      `json:"min_signs,omitempty"`
	MinPosts          int      `json:"min_posts,omitempty"`
	AllowedRoles      []string `json:"allowed_roles,omitempty"`
	Threshold         int      `json:"threshold,omitempty"`
	TopicID           string   `json:"topic_id,omitempty"`
	Every             string   `json:"every,omitempty"` // first_post_of: day|week
}

// ruleRewards is the reward bundle: several may fire together (§8).
type ruleRewards struct {
	CurrencyFixed      int      `json:"currency_fixed,omitempty"`
	CurrencyMin        int      `json:"currency_min,omitempty"`
	CurrencyMax        int      `json:"currency_max,omitempty"`
	CurrencyPerSign    bool     `json:"currency_per_sign,omitempty"`
	PerSignBase        int      `json:"per_sign_base,omitempty"`
	PerSignPerThousand int      `json:"per_sign_per_thousand,omitempty"`
	PerSignCeiling     int      `json:"per_sign_ceiling,omitempty"`
	ItemDefs           []string `json:"item_defs,omitempty"`
	AwardDefID         string   `json:"award_def_id,omitempty"`
}

func decodeRuleConditions(raw any) *ruleConditions {
	var out ruleConditions
	switch v := raw.(type) {
	case types.JSONRaw:
		_ = json.Unmarshal([]byte(v), &out)
		return &out
	case []byte:
		if len(v) == 0 {
			return &out
		}
		_ = json.Unmarshal(v, &out)
		return &out
	case string:
		_ = json.Unmarshal([]byte(v), &out)
		return &out
	default:
		b, err := json.Marshal(raw)
		if err == nil {
			_ = json.Unmarshal(b, &out)
		}
		return &out
	}
}

func decodeRuleRewards(raw any) *ruleRewards {
	var out ruleRewards
	switch v := raw.(type) {
	case types.JSONRaw:
		_ = json.Unmarshal([]byte(v), &out)
		return &out
	case []byte:
		if len(v) == 0 {
			return &out
		}
		_ = json.Unmarshal(v, &out)
		return &out
	case string:
		_ = json.Unmarshal([]byte(v), &out)
		return &out
	default:
		b, err := json.Marshal(raw)
		if err == nil {
			_ = json.Unmarshal(b, &out)
		}
		return &out
	}
}

// ---- Events outbox ----------------------------------------------------------

type economyEvent struct {
	Type       string         `json:"type"`
	UserID     string         `json:"user_id,omitempty"`
	PostID     string         `json:"post_id,omitempty"`
	TopicID    string         `json:"topic_id,omitempty"`
	CategoryID string         `json:"category_id,omitempty"`
	Payload    map[string]any `json:"payload,omitempty"`
}

// Record exactly the directions and enabled rule revisions available at
// publication. An edited or newly enabled rule cannot pay for a past event.
func enqueueEconomyEvent(txApp core.App, ev economyEvent) error {
	settings := loadEconomySettings(txApp)
	rules, err := enabledRulesFor(txApp, ev.Type)
	if err != nil {
		return err
	}
	versions := map[string]int{}
	for _, rule := range rules {
		versions[rule.Id] = rule.GetInt("version")
	}
	if ev.Payload == nil {
		ev.Payload = map[string]any{}
	}
	ev.Payload["currency_enabled"] = settings.Enabled && settings.EnableAutomation
	ev.Payload["rewards_enabled"] = settings.RewardsEnabled && settings.EnableAutomation
	ev.Payload["inventory_enabled"] = settings.InventoryEnabled && settings.EnableAutomation
	ev.Payload["rule_versions"] = versions
	col, err := txApp.FindCollectionByNameOrId(economyEventsCollection)
	if err != nil {
		return err
	}
	row := core.NewRecord(col)
	row.Set("type", ev.Type)
	row.Set("user_id", ev.UserID)
	row.Set("post_id", ev.PostID)
	row.Set("topic_id", ev.TopicID)
	row.Set("category_id", ev.CategoryID)
	row.Set("payload", ev.Payload)
	row.Set("status", economyEventPending)
	return txApp.Save(row)
}

// postCreatedEvent builds the event for a freshly published post:
// sign count (the §8 raw trimmed count), game flag, and the counts
// AFTER this post (milestone checks read the post-increment metrics).
func postCreatedEvent(m, post, topic *core.Record, authorID string, opening bool) economyEvent {
	content := post.GetString("content")
	signs := economy.SignCount(content)
	ev := economyEvent{
		Type:       economy.TriggerPostCreated,
		UserID:     authorID,
		PostID:     post.Id,
		TopicID:    topic.Id,
		CategoryID: topic.GetString("category_id"),
		Payload: map[string]any{
			"signs":         signs,
			"is_game_topic": topic.GetBool("is_game_topic"),
			"is_opening":    opening,
			"exclude_game":  post.GetBool("exclude_from_game_count"),
			"posts_count":   m.GetInt("posts_count"),
			"game_posts":    m.GetInt("game_posts_count"),
			"topics_count":  m.GetInt("topics_count"),
		},
	}
	return ev
}

// ---- Metrics ----------------------------------------------------------------

// loadOrCreateMetrics returns the account's metrics row, creating a
// zero row on first touch. Metrics are derived counters (§9): written
// only by the automation engine, never by handlers directly.
func loadOrCreateMetrics(app core.App, userID string) *core.Record {
	if userID == "" {
		return nil
	}
	row, err := app.FindFirstRecordByData(economyUserMetricsCollection, "user_id", userID)
	if err == nil && row != nil {
		return row
	}
	col, err := app.FindCollectionByNameOrId(economyUserMetricsCollection)
	if err != nil {
		return nil
	}
	row = core.NewRecord(col)
	row.Set("user_id", userID)
	if err := app.Save(row); err != nil {
		return nil
	}
	return row
}

// recordPostActivity folds one published post into the metrics: posts,
// game posts, signs, active forum day and streak advance (§8).
func recordPostActivity(txApp core.App, settings economySettings, m *core.Record, signs int, isGame, opening bool, now time.Time) error {
	if opening {
		m.Set("topics_count", m.GetInt("topics_count")+1)
	}
	loc := settings.forumLocation()
	today := economy.ForumDayOf(now, loc)
	_, streak := advanceStreak(txApp, m, today, settings)
	m.Set("posts_count", m.GetInt("posts_count")+1)
	if isGame {
		m.Set("game_posts_count", m.GetInt("game_posts_count")+1)
	}
	if signs > 0 {
		m.Set("total_signs", m.GetInt("total_signs")+signs)
	}
	m.Set("current_streak", streak)
	return txApp.Save(m)
}

// advanceStreak moves the streak for `today` (forum day): same day =
// unchanged, consecutive = +1, allowed miss = +1 (survives), bigger
// gap = reset to 1. Returns (activeDaysDelta, newStreak).
func advanceStreak(txApp core.App, m *core.Record, today string, settings economySettings) (int, int) {
	last := m.GetString("last_active_day")
	current := m.GetInt("current_streak")
	if last == today && last != "" {
		return 0, current
	}
	// The allowed-miss is a rule-level concept (§8); the metric keeps the
	// strict streak and rules may soften it via their own threshold.
	next := economy.NextStreakValue(current, last, today, 0, settings.forumLocation())
	m.Set("last_active_day", today)
	if next > current || last == "" {
		m.Set("active_days", m.GetInt("active_days")+1)
		return 1, next
	}
	return 0, next
}

// ---- Rule application -------------------------------------------------------

// rulePayload renders one rule for the admin DTO.
func rulePayload(row *core.Record) map[string]any {
	return map[string]any{
		"id":                   row.Id,
		"title":                decodeBilingual(row.Get("title")),
		"trigger":              row.GetString("trigger"),
		"conditions":           row.Get("conditions"),
		"rewards":              row.Get("rewards"),
		"frequency_every":      row.GetInt("frequency_every"),
		"cap_total_per_user":   row.GetInt("cap_total_per_user"),
		"cap_per_day_per_user": row.GetInt("cap_per_day_per_user"),
		"cooldown_hours":       row.GetInt("cooldown_hours"),
		"chance_bps":           row.GetInt("chance_bps"),
		"once_per":             row.GetString("once_per"),
		"mode":                 row.GetString("mode"),
		"moderated":            row.GetBool("moderated"),
		"enabled":              row.GetBool("enabled"),
		"version":              row.GetInt("version"),
		"sort_order":           row.GetInt("sort_order"),
		"created":              row.GetDateTime("created").String(),
	}
}

// enabledRulesFor loads every enabled rule for a trigger (one query).
func enabledRulesFor(app core.App, trigger string) ([]*core.Record, error) {
	var rows []*core.Record
	if err := app.RecordQuery(economyRulesCollection).
		AndWhere(dbx.HashExp{"trigger": trigger, "enabled": true, "moderated": false}).
		OrderBy("sort_order ASC", "created ASC", "id ASC").All(&rows); err != nil {
		return nil, err
	}
	return rows, nil
}

// grantCountFor counts a rule's ACTIVE grants for one user (caps read
// it; clawed-back grants no longer count against the cap — the common
// reading of «сбросить триггер» in §13 п.7).
func grantCountFor(txApp core.App, ruleID, userID string, since *time.Time) (int, error) {
	wheres := []dbx.Expression{dbx.HashExp{"rule_id": ruleID, "user_id": userID, "status": economyGrantActive}}
	if since != nil {
		wheres = append(wheres, dbx.NewExp("created >= {:from}", dbx.Params{"from": since.UTC().Format("2006-01-02 15:04:05.000Z")}))
	}
	n, err := txApp.CountRecords(economyRuleGrantsCollection, wheres...)
	return int(n), err
}

// lastGrantAt returns the newest active grant time for cooldown checks.
func lastGrantAt(txApp core.App, ruleID, userID string) (time.Time, error) {
	var rows []*core.Record
	if err := txApp.RecordQuery(economyRuleGrantsCollection).
		AndWhere(dbx.HashExp{"rule_id": ruleID, "user_id": userID, "status": economyGrantActive}).
		OrderBy("created DESC").Limit(1).All(&rows); err != nil || len(rows) == 0 {
		return time.Time{}, err
	}
	return rows[0].GetDateTime("created").Time(), nil
}

// oncePerFired reports whether the once-per scope already consumed
// this rule for the user (same topic / forum day / week / ever).
func oncePerFired(txApp core.App, rule *core.Record, ev economyEvent, now time.Time) (bool, error) {
	scope := rule.GetString("once_per")
	if scope == "" {
		return false, nil
	}
	wheres := []dbx.Expression{
		dbx.HashExp{"rule_id": rule.Id, "user_id": ev.UserID, "status": economyGrantActive},
	}
	switch scope {
	case economy.OncePerTopic:
		wheres = append(wheres, dbx.HashExp{"topic_id": ev.TopicID})
	case economy.OncePerDay:
		start := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
		wheres = append(wheres, dbx.NewExp("created >= {:from}", dbx.Params{"from": start.UTC().Format("2006-01-02 15:04:05.000Z")}))
	case economy.OncePerWeek:
		// ISO week start (Monday) in UTC is good enough for a cap gate.
		start := now.AddDate(0, 0, -int(now.Weekday())+1)
		if now.Weekday() == 0 {
			start = now.AddDate(0, 0, -6)
		}
		start = time.Date(start.Year(), start.Month(), start.Day(), 0, 0, 0, 0, time.UTC)
		wheres = append(wheres, dbx.NewExp("created >= {:from}", dbx.Params{"from": start.UTC().Format("2006-01-02 15:04:05.000Z")}))
	case economy.OncePerAccount:
		// any active grant ever (the base query already states it)
	}
	n, err := txApp.CountRecords(economyRuleGrantsCollection, wheres...)
	return n > 0, err
}

// triggerMatches applies the место/рубеж/тип conditions of one rule to
// one event (§15.8 п.4). The cumulative counts ride the event payload
// (written by the publishing transaction AFTER its own counter move),
// so milestone/Nth checks never re-read a projection mid-flight.
func triggerMatches(rule *core.Record, ev economyEvent, user *core.Record, payload map[string]any) bool {
	cond := decodeRuleConditions(rule.Get("conditions"))
	trigger := rule.GetString("trigger")

	if !economy.PlaceAllowed(ev.CategoryID, cond.CategoriesInclude, cond.CategoriesExclude) {
		return false
	}
	isGame, _ := payload["is_game_topic"].(bool)
	if cond.GameTopicOnly && !isGame {
		return false
	}
	if cond.NonGameOnly && isGame {
		return false
	}
	if user != nil && !economy.RoleAllowed(user.GetString("role"), cond.AllowedRoles) {
		return false
	}
	signs := intPayload(payload, "signs")
	if cond.MinSigns > 0 && signs < cond.MinSigns {
		return false
	}
	postsCount := intPayload(payload, "posts_count")
	if cond.MinPosts > 0 && postsCount < cond.MinPosts {
		return false
	}
	if cond.TopicID != "" && ev.TopicID != cond.TopicID {
		return false
	}

	switch trigger {
	case economy.TriggerPostCountMilestone:
		return economy.MilestoneReached(postsCount-1, postsCount, cond.Threshold)
	case economy.TriggerGamePostMilestone:
		game := intPayload(payload, "game_posts")
		return economy.MilestoneReached(game-1, game, cond.Threshold)
	case economy.TriggerAccountAge:
		regDay := ""
		if user != nil {
			regDay = user.GetDateTime("created").Time().Format("2006-01-02")
		}
		todayDay, _ := payload["forum_day"].(string)
		return economy.AgeDaysReached(regDay, todayDay, cond.Threshold)
	case economy.TriggerStreakMilestone:
		streak := intPayload(payload, "current_streak")
		return economy.StreakMilestoneReached(streak, cond.Threshold)
	case economy.TriggerTopicReplies:
		replies := intPayload(payload, "topic_posts_count")
		return economy.MilestoneReached(replies-1, replies, cond.Threshold)
	case economy.TriggerFirstPostOf:
		// first_post_of_day/week: the event only exists when this WAS
		// the user's first post of the period (checked at enqueue).
		return true
	default:
		return true
	}
}

func intPayload(payload map[string]any, key string) int {
	switch v := payload[key].(type) {
	case int:
		return v
	case int64:
		return int(v)
	case float64:
		return int(v)
	}
	return 0
}

// rewardAmount resolves the currency amount of a reward bundle for one
// event: fixed, range (deterministic roll), or per-sign with ceiling.
func rewardAmount(rewards *ruleRewards, ev economyEvent, payload map[string]any, ruleID string) int {
	key := fmt.Sprintf("reward:%s:%s:%s", ev.PostID, ruleID, ev.UserID)
	if rewards.CurrencyPerSign {
		return economy.PerSignAmount(intPayload(payload, "signs"), rewards.PerSignBase, rewards.PerSignPerThousand, rewards.PerSignCeiling)
	}
	if rewards.CurrencyMax > 0 {
		return economy.RangeAmountForKey(key, rewards.CurrencyMin, rewards.CurrencyMax)
	}
	return rewards.CurrencyFixed
}

// A nil plan is an ineligible or already paid grant. A real event ID is
// optional and never doubles as a synthetic retry key.
type rulePayment struct {
	rule         *core.Record
	event        economyEvent
	eventID, key string
	amount       int
	items        []string
	award        string
	skipped      []string
}

func planRule(txApp core.App, settings economySettings, rule *core.Record, ev economyEvent, eventID, key string) (*rulePayment, error) {
	user, err := txApp.FindRecordById(usersCollectionName, ev.UserID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if isUserDeleted(user) {
		return nil, nil
	}
	payload := ev.Payload
	if !triggerMatches(rule, ev, user, payload) {
		return nil, nil
	}
	now := time.Now()
	// Frequency: every Nth action of the relevant counter.
	if every := rule.GetInt("frequency_every"); every > 1 {
		count := intPayload(payload, "posts_count")
		if rule.GetString("trigger") == economy.TriggerTopicCreated {
			count = intPayload(payload, "topics_count")
		}
		if !economy.NthMatches(count, every) {
			return nil, nil
		}
	}
	if fired, err := oncePerFired(txApp, rule, ev, now); err != nil || fired {
		return nil, err
	}
	if cap := rule.GetInt("cap_total_per_user"); cap > 0 {
		if n, err := grantCountFor(txApp, rule.Id, ev.UserID, nil); err != nil || n >= cap {
			return nil, err
		}
	}
	if cap := rule.GetInt("cap_per_day_per_user"); cap > 0 {
		today := now.In(settings.forumLocation())
		dayStart := time.Date(today.Year(), today.Month(), today.Day(), 0, 0, 0, 0, today.Location())
		if n, err := grantCountFor(txApp, rule.Id, ev.UserID, &dayStart); err != nil || n >= cap {
			return nil, err
		}
	}
	if cd := rule.GetInt("cooldown_hours"); cd > 0 {
		last, err := lastGrantAt(txApp, rule.Id, ev.UserID)
		if err != nil || (!last.IsZero() && now.Before(last.Add(time.Duration(cd)*time.Hour))) {
			return nil, err
		}
	}
	if !economy.ChancePassed(key, rule.GetInt("chance_bps")) {
		return nil, nil
	}
	if _, err := txApp.FindFirstRecordByData(economyRuleGrantsCollection, "idempotency_key", key); err == nil {
		return nil, nil
	} else if !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	rewards := decodeRuleRewards(rule.Get("rewards"))
	plan := &rulePayment{rule: rule, event: ev, eventID: eventID, key: key, skipped: []string{}}
	if amount := rewardAmount(rewards, ev, payload, rule.Id); amount > 0 {
		if settings.Enabled {
			plan.amount = amount
		} else {
			plan.skipped = append(plan.skipped, "currency")
		}
	}
	if len(rewards.ItemDefs) > 0 {
		if settings.InventoryEnabled {
			plan.items = rewards.ItemDefs
		} else {
			plan.skipped = append(plan.skipped, "item")
		}
	}
	if rewards.AwardDefID != "" {
		if settings.RewardsEnabled {
			def, err := txApp.FindRecordById(economyAwardDefsCollection, rewards.AwardDefID)
			if err != nil {
				return nil, err
			}
			owned := false
			if !def.GetBool("repeatable") {
				n, err := txApp.CountRecords(economyAwardsCollection, dbx.HashExp{"user_id": ev.UserID, "award_def_id": def.Id, "revoked": false})
				if err != nil {
					return nil, err
				}
				owned = n > 0
			}
			if owned {
				plan.skipped = append(plan.skipped, "award")
			} else {
				plan.award = def.Id
			}
		} else {
			plan.skipped = append(plan.skipped, "award")
		}
	}
	if plan.amount == 0 && len(plan.items) == 0 && plan.award == "" {
		return nil, nil
	}
	return plan, nil
}

type deliveryReceipt struct {
	ItemIDs []string `json:"item_ids,omitempty"`
	AwardID string   `json:"award_id,omitempty"`
}

type ruleOutcome struct {
	paid   bool
	amount int
}

func payRuleRewards(txApp core.App, plan *rulePayment) (ruleOutcome, error) {
	var skipped ruleOutcome
	rule, ev, domainKey, amount := plan.rule, plan.event, plan.key, plan.amount
	grantCol, err := txApp.FindCollectionByNameOrId(economyRuleGrantsCollection)
	if err != nil {
		return skipped, internalError("rule grants collection unavailable", err)
	}
	grant := core.NewRecord(grantCol)
	grant.Set("rule_id", rule.Id)
	grant.Set("rule_version", rule.GetInt("version"))
	grant.Set("event_id", plan.eventID)
	grant.Set("user_id", ev.UserID)
	grant.Set("post_id", ev.PostID)
	grant.Set("topic_id", ev.TopicID)
	grant.Set("amount", amount)
	if len(plan.items) > 0 {
		grant.Set("item_def_id", plan.items[0])
	}
	grant.Set("award_def_id", plan.award)
	skippedJSON, _ := json.Marshal(plan.skipped)
	grant.Set("skipped_legs", string(skippedJSON))
	grant.Set("idempotency_key", domainKey)
	grant.Set("status", economyGrantActive)
	if err := txApp.Save(grant); err != nil {
		if existing, lookupErr := txApp.FindFirstRecordByData(economyRuleGrantsCollection, "idempotency_key", domainKey); lookupErr == nil && existing != nil {
			return skipped, nil
		}
		return skipped, internalError("failed to save rule grant", err)
	}
	if amount > 0 {
		leg, err := applyLedgerLeg(txApp, ledgerLeg{
			Type: "rule_grant", InitiatorID: ev.UserID, RecipientID: ev.UserID,
			WalletID: ev.UserID, Amount: amount, CountsAsEarned: true,
			Source: economySourceRule, SourceID: grant.Id, Reason: "rule reward",
			IdempotencyKey: fmt.Sprintf("rule-ledger:%s", domainKey),
		})
		if err != nil {
			return skipped, err
		}
		grant.Set("ledger_id", leg.Id)
		if err := txApp.Save(grant); err != nil {
			return skipped, internalError("failed to link rule grant ledger", err)
		}
		notifyEconomyGrant(txApp, "", ev.UserID, ledgerLeg{Amount: amount, Source: economySourceRule, SourceID: grant.Id, Reason: "rule reward"}, leg)
	}
	receipt := deliveryReceipt{}
	for _, defID := range plan.items {
		if err := grantInventoryItem(txApp, ev.UserID, defID, economyItemOriginRule, grant.Id); err != nil {
			return skipped, err
		}
	}
	if len(plan.items) > 0 {
		receipt.ItemIDs, err = deliveredItems(txApp, ev.UserID, economyItemOriginRule, grant.Id)
		if err != nil {
			return skipped, err
		}
		if len(receipt.ItemIDs) != len(plan.items) {
			return skipped, conflictError("incomplete rule item history")
		}
	}
	if plan.award != "" {
		receipt.AwardID, err = grantAwardToUser(txApp, ev.UserID, plan.award, economyAwardSourceRule, grant.Id, "")
		if err != nil {
			return skipped, err
		}
		if receipt.AwardID == "" {
			grant.Set("award_def_id", "")
			if amount == 0 && len(plan.items) == 0 {
				return skipped, txApp.Delete(grant)
			}
		}
	}
	if len(plan.items) > 0 || plan.award != "" {
		grant.Set("delivery", receipt)
		if err := txApp.Save(grant); err != nil {
			return skipped, err
		}
	}
	return ruleOutcome{paid: true, amount: amount}, nil
}

// ---- Event processing (worker) ----------------------------------------------

func eventFromRow(row *core.Record) economyEvent {
	ev := economyEvent{
		Type:       row.GetString("type"),
		UserID:     row.GetString("user_id"),
		PostID:     row.GetString("post_id"),
		TopicID:    row.GetString("topic_id"),
		CategoryID: row.GetString("category_id"),
		Payload:    map[string]any{},
	}
	switch v := row.Get("payload").(type) {
	case map[string]any:
		ev.Payload = v
	case types.JSONRaw:
		_ = json.Unmarshal([]byte(v), &ev.Payload)
	case []byte:
		_ = json.Unmarshal(v, &ev.Payload)
	case string:
		_ = json.Unmarshal([]byte(v), &ev.Payload)
	}
	if ev.Payload == nil {
		ev.Payload = map[string]any{}
	}
	return ev
}

// processEconomyEvent applies eligible rule revisions from the event snapshot. Mode «best»
// pays only the single highest-amount matching rule (§15.8 п.3); «all»
// pays each — decided per event by the rules' own mode field combined:
// if ANY matching rule is best-mode, only the biggest reward fires.
func processEconomyEvent(txApp core.App, settings economySettings, row *core.Record) error {
	ev := eventFromRow(row)
	currency, _ := ev.Payload["currency_enabled"].(bool)
	rewards, _ := ev.Payload["rewards_enabled"].(bool)
	// Events enqueued before the inventory split carry no
	// inventory_enabled snapshot: their item leg followed rewards, so
	// the missing key falls back to the rewards snapshot rather than
	// silently dropping the leg.
	inventory, hasInventory := ev.Payload["inventory_enabled"].(bool)
	if !hasInventory {
		inventory = rewards
	}
	settings.Enabled = settings.Enabled && currency
	settings.RewardsEnabled = settings.RewardsEnabled && rewards
	settings.InventoryEnabled = settings.InventoryEnabled && inventory
	versions, _ := ev.Payload["rule_versions"].(map[string]any)
	// Pre-snapshot events have no provable eligibility. Finish them just
	// like a disabled queue so later toggles never top them up.
	if !settings.EnableAutomation || (!settings.Enabled && !settings.RewardsEnabled && !settings.InventoryEnabled) || ev.UserID == "" || versions == nil || ruleAvailability(ev.Type, false) != nil {
		row.Set("status", "skipped")
		return nil
	}
	rules, err := enabledRulesFor(txApp, ev.Type)
	if err != nil {
		return err
	}
	var matched []*rulePayment
	bestMode := false
	for _, rule := range rules {
		if _, exists := versions[rule.Id]; !exists || intPayload(versions, rule.Id) != rule.GetInt("version") {
			continue
		}
		key := fmt.Sprintf("rule:%s:%s:%s", rule.Id, row.Id, ev.UserID)
		plan, err := planRule(txApp, settings, rule, ev, row.Id, key)
		if err != nil {
			return err
		}
		if plan == nil {
			continue
		}
		bestMode = bestMode || rule.GetString("mode") == economy.RuleModeBest
		matched = append(matched, plan)
	}
	if bestMode {
		best := matched[0]
		for _, candidate := range matched[1:] {
			if candidate.amount > best.amount {
				best = candidate
			}
		}
		matched = []*rulePayment{best}
	}
	for _, plan := range matched {
		if _, err := payRuleRewards(txApp, plan); err != nil {
			return err
		}
	}
	return nil
}

// processPendingEconomyEvents drains one batch of pending events.
// Failures are recorded on the row (last_error + attempts) and never
// re-raised into the publishing command — the outbox is the boundary.
func processPendingEconomyEvents(txApp core.App, batch int) (int, error) {
	if batch <= 0 {
		batch = 50
	}
	var rows []*core.Record
	if err := txApp.RecordQuery(economyEventsCollection).
		AndWhere(dbx.HashExp{"status": economyEventPending}).
		OrderBy("created ASC", "id ASC").Limit(int64(batch)).All(&rows); err != nil {
		return 0, internalError("failed to list pending economy events", err)
	}
	done := 0
	for _, pending := range rows {
		processed := false
		err := txApp.RunInTransaction(func(tx core.App) error {
			row, err := tx.FindRecordById(economyEventsCollection, pending.Id)
			if err != nil || row.GetString("status") != economyEventPending {
				return err
			}
			if err := processEconomyEvent(tx, loadEconomySettings(tx), row); err != nil {
				return err
			}
			if row.GetString("status") == economyEventPending {
				row.Set("status", economyEventDone)
			}
			row.Set("last_error", "")
			processed = true
			return tx.Save(row)
		})
		if err == nil {
			if processed {
				done++
			}
			continue
		}
		// Reload after rollback: deletion or another worker may have finished it.
		if saveErr := txApp.RunInTransaction(func(tx core.App) error {
			row, readErr := tx.FindRecordById(economyEventsCollection, pending.Id)
			if readErr != nil || row.GetString("status") != economyEventPending {
				return readErr
			}
			row.Set("attempts", row.GetInt("attempts")+1)
			row.Set("last_error", truncateStr(err.Error(), 512))
			if row.GetInt("attempts") >= 5 {
				row.Set("status", economyEventFailed)
			}
			return tx.Save(row)
		}); saveErr != nil {
			return done, errors.Join(err, saveErr)
		}
	}
	return done, nil
}

func truncateStr(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max]
}

// registerEconomyAutomationCron sweeps the outbox every minute next to
// the other economy crons in run.go.
func registerEconomyAutomationCron(app core.App) error {
	const jobID = "__aerunEconomyAutomation__"
	return app.Cron().Add(jobID, "* * * * *", func() {
		if _, err := processPendingEconomyEvents(app, 50); err != nil {
			app.Logger().Error("economy worker failed", "error", err)
		}
	})
}

// Retroactive runs pay once per account from cumulative metrics. Preview
// uses exactly the same gates and filtered legs without writing anything.
func retroPayments(app core.App, settings economySettings, rule *core.Record, execute bool) (int, int, error) {
	trigger := rule.GetString("trigger")
	if err := ruleAvailability(trigger, rule.GetBool("moderated")); err != nil {
		return 0, 0, err
	}
	var metrics []*core.Record
	if err := app.RecordQuery(economyUserMetricsCollection).All(&metrics); err != nil {
		return 0, 0, err
	}
	paid, emission := 0, 0
	for _, m := range metrics {
		uid := m.GetString("user_id")
		if m.GetInt("posts_count") == 0 || (trigger == economy.TriggerTopicCreated && m.GetInt("topics_count") == 0) {
			continue
		}
		ev := economyEvent{Type: trigger, UserID: uid, Payload: map[string]any{
			"signs": m.GetInt("total_signs"), "posts_count": m.GetInt("posts_count"),
			"game_posts": m.GetInt("game_posts_count"), "topics_count": m.GetInt("topics_count"),
		}}
		plan, err := planRule(app, settings, rule, ev, "", "retro:"+rule.Id+":"+uid)
		if err != nil {
			return 0, 0, err
		}
		if plan == nil {
			continue
		}
		result := ruleOutcome{paid: true, amount: plan.amount}
		if execute {
			result, err = payRuleRewards(app, plan)
			if err != nil {
				return 0, 0, err
			}
		}
		if result.paid {
			paid++
			emission += result.amount
		}
	}
	return paid, emission, nil
}

// The publisher already knows whether it just counted an opening post.
// Persist the counters before capturing either event, including on approval.
func enqueuePostCreatedSideEffects(txApp core.App, post, topic *core.Record, authorID string, opening bool) error {
	settings := loadEconomySettings(txApp)
	automation := settings.EnableAutomation && (settings.Enabled || settings.RewardsEnabled || settings.InventoryEnabled)
	if authorID == "" || (!automation && !settings.AchievementsEnabled) {
		return nil
	}
	m := loadOrCreateMetrics(txApp, authorID)
	if m == nil {
		return internalError("cannot load post metrics", nil)
	}
	beforeStreak := m.GetInt("current_streak")
	now := time.Now()
	game := !opening && topic.GetBool("is_game_topic") && !post.GetBool("exclude_from_game_count")
	if err := recordPostActivity(txApp, settings, m, economy.SignCount(post.GetString("content")), game, opening, now); err != nil {
		return err
	}
	if automation {
		ev := postCreatedEvent(m, post, topic, authorID, opening)
		ev.Payload["forum_day"] = economy.ForumDayOf(now, settings.forumLocation())
		ev.Payload["topic_posts_count"] = topic.GetInt("posts_count")
		if err := enqueueEconomyEvent(txApp, ev); err != nil {
			return err
		}
		if opening {
			ev.Type = economy.TriggerTopicCreated
			if err := enqueueEconomyEvent(txApp, ev); err != nil {
				return err
			}
		}
	}
	if settings.AchievementsEnabled {
		changes := achievementChanges{
			"posts":            {delta: 1},
			"post_in_topic":    {delta: 1, target: topic.Id},
			"post_in_category": {delta: 1, target: topic.GetString("category_id")},
			"streak_days":      {delta: m.GetInt("current_streak") - beforeStreak},
		}
		if game {
			changes["game_posts"] = achievementChange{delta: 1}
		}
		if opening {
			changes["topics"] = achievementChange{delta: 1}
		}
		return evaluateAchievementsBestEffort(txApp, authorID, changes)
	}
	return nil
}

// ---- Clawback (§8, §13 п.7/п.16) ----------------------------------------------

// grantsForPost lists the ACTIVE rule grants a post earned (the
// deletion/edit preview enumerates exactly these).
func grantsForPost(txApp core.App, postID string) ([]*core.Record, error) {
	var rows []*core.Record
	if err := txApp.RecordQuery(economyRuleGrantsCollection).
		AndWhere(dbx.HashExp{"post_id": postID, "status": economyGrantActive}).
		OrderBy("created ASC").All(&rows); err != nil {
		return nil, err
	}
	return rows, nil
}

// clawbackGrant reverses one grant: currency leg reversed (compensating
// row, never an edit), item instances revoked, and the grant marked
// clawed_back so caps/once-per treat the trigger as unfired when the
// moderator chose «сбросить триггер». Balance may go negative only via
// the force path of the ledger reversals (§4) — a clawback is a staff
// reversal and uses the same compensating shape.
func clawbackGrant(txApp core.App, grant *core.Record, initiatorID, reason string, resetTrigger bool) error {
	if grant.GetString("status") != economyGrantActive {
		return nil
	}
	amount := grant.GetInt("amount")
	userID := grant.GetString("user_id")
	if amount > 0 {
		if err := requireReversibleLeg(txApp, grant.GetString("ledger_id"), userID, economySourceRule, grant.Id, amount); err != nil {
			return err
		}
		if _, err := applyLedgerLeg(txApp, ledgerLeg{
			Type: "rule_clawback", InitiatorID: initiatorID, SenderID: userID,
			RecipientID: userID, WalletID: userID, Amount: -amount,
			Source: economySourceRule, SourceID: grant.Id, Reason: reason,
			IdempotencyKey: fmt.Sprintf("clawback:%s", grant.Id),
			ReversesID:     grant.GetString("ledger_id"),
		}); err != nil {
			return err
		}
	}
	var receipt deliveryReceipt
	if raw := grant.GetString("delivery"); raw != "" && raw != "null" {
		if err := json.Unmarshal([]byte(raw), &receipt); err != nil {
			return err
		}
	} else {
		// Legacy grants recorded only the first definition. Look up all
		// original instances, never the current rule or newest item.
		var err error
		receipt.ItemIDs, err = deliveredItems(txApp, userID, economyItemOriginRule, grant.Id)
		if err != nil {
			return err
		}
		if grant.GetString("award_def_id") != "" {
			award, err := txApp.FindFirstRecordByFilter(economyAwardsCollection, "source='rule' && source_id={:id}", dbx.Params{"id": grant.Id})
			if err != nil {
				return conflictError("cannot identify original award")
			}
			receipt.AwardID = award.Id
		}
	}
	if grant.GetString("item_def_id") != "" {
		if err := revokeInventoryItems(txApp, userID, economyItemOriginRule, grant.Id, receipt.ItemIDs); err != nil {
			return err
		}
	}
	if grant.GetString("award_def_id") != "" {
		if err := revokeAwardFromUser(txApp, userID, receipt.AwardID); err != nil {
			return err
		}
	}
	grant.Set("status", economyGrantClawed)
	return txApp.Save(grant)
}

// All publication deletion paths settle widgets, pending events and
// delivered grants in the same transaction as the post removal.
func clawbackPostGrants(txApp core.App, postID, initiatorID string) error {
	if err := cancelWidgetsForPost(txApp, postID); err != nil {
		return err
	}
	if _, err := txApp.DB().NewQuery("UPDATE economy_events SET status='cancelled' WHERE post_id={:post} AND status='pending'").Bind(dbx.Params{"post": postID}).Execute(); err != nil {
		return err
	}
	grants, err := grantsForPost(txApp, postID)
	if err != nil {
		return err
	}
	for _, g := range grants {
		if err := clawbackGrant(txApp, g, initiatorID, "post deleted", true); err != nil {
			return err
		}
	}
	return nil
}

// ---- Admin CRUD: rules, retroactive, clawback preview -----------------------

type ruleForm struct {
	Title            map[string]any `json:"title"`
	Trigger          string         `json:"trigger"`
	Conditions       any            `json:"conditions"`
	Rewards          any            `json:"rewards"`
	FrequencyEvery   int            `json:"frequency_every"`
	CapTotalPerUser  int            `json:"cap_total_per_user"`
	CapPerDayPerUser int            `json:"cap_per_day_per_user"`
	CooldownHours    int            `json:"cooldown_hours"`
	ChanceBps        int            `json:"chance_bps"`
	OncePer          string         `json:"once_per"`
	Mode             string         `json:"mode"`
	Moderated        bool           `json:"moderated"`
	Enabled          bool           `json:"enabled"`
	SortOrder        int            `json:"sort_order"`
}

func ruleAvailability(trigger string, moderated bool) error {
	if trigger != economy.TriggerPostCreated && trigger != economy.TriggerTopicCreated {
		return validationError("only post_created and topic_created have event sources")
	}
	if moderated {
		return validationError("moderated payouts are unavailable until an approval queue exists")
	}
	return nil
}

func validateRuleForm(f *ruleForm) error {
	if len(f.Title) == 0 {
		return validationError("title is required")
	}
	if err := ruleAvailability(f.Trigger, f.Moderated); err != nil {
		return err
	}
	if !economy.IsValidOncePer(f.OncePer) {
		return validationError("once_per must be topic, day, week, account or empty")
	}
	if !economy.IsValidRuleMode(f.Mode) {
		return validationError("mode must be all or best")
	}
	if f.ChanceBps < 0 || f.ChanceBps > economy.MaxChanceBps {
		return validationError("chance_bps must be between 0 and 10000")
	}
	for name, n := range map[string]int{
		"frequency_every": f.FrequencyEvery, "cap_total_per_user": f.CapTotalPerUser,
		"cap_per_day_per_user": f.CapPerDayPerUser, "cooldown_hours": f.CooldownHours,
	} {
		if n < 0 {
			return validationError(name + " must not be negative")
		}
	}
	return nil
}

func applyRuleForm(row *core.Record, f *ruleForm) {
	row.Set("title", f.Title)
	row.Set("trigger", f.Trigger)
	if f.Conditions != nil {
		row.Set("conditions", f.Conditions)
	}
	if f.Rewards != nil {
		row.Set("rewards", f.Rewards)
	}
	row.Set("frequency_every", f.FrequencyEvery)
	row.Set("cap_total_per_user", f.CapTotalPerUser)
	row.Set("cap_per_day_per_user", f.CapPerDayPerUser)
	row.Set("cooldown_hours", f.CooldownHours)
	row.Set("chance_bps", f.ChanceBps)
	row.Set("once_per", f.OncePer)
	row.Set("mode", f.Mode)
	row.Set("moderated", f.Moderated)
	row.Set("enabled", f.Enabled)
	row.Set("sort_order", f.SortOrder)
}

func readRuleForm(e *core.RequestEvent) (ruleForm, error) {
	var f ruleForm
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return f, err
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		return f, validationError("invalid JSON body")
	}
	if err := validateRuleForm(&f); err != nil {
		return f, err
	}
	return f, nil
}

// createRuleHandler serves POST /api/aerun/admin/economy/rules.
func createRuleHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	f, err := readRuleForm(e)
	if err != nil {
		return err
	}
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		col, err := txApp.FindCollectionByNameOrId(economyRulesCollection)
		if err != nil {
			return 0, nil, internalError("rules collection unavailable", err)
		}
		row := core.NewRecord(col)
		applyRuleForm(row, &f)
		row.Set("version", 1)
		if err := txApp.Save(row); err != nil {
			return 0, nil, internalError("failed to create rule", err)
		}
		_ = recordAuditLog(txApp, "economy_rule_created", e.Auth.Id, map[string]any{"rule_id": row.Id})
		return http.StatusCreated, map[string]any{
			"rule":       rulePayload(row),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// Merge a PATCH over the current revision. Nested objects are patched
// one key at a time, including explicit zeroes and empty arrays.
func mergeRuleChanges(row *core.Record, patch map[string]json.RawMessage) (ruleForm, error) {
	var form ruleForm
	model := rulePayload(row)
	for key, raw := range patch {
		if _, known := model[key]; !known || key == "id" || key == "created" || key == "version" {
			return form, validationError("unknown rule field")
		}
		switch key {
		case "title", "conditions", "rewards":
			var changes map[string]json.RawMessage
			if json.Unmarshal(raw, &changes) != nil || changes == nil {
				return form, validationError("expected a rule object")
			}
			original, err := json.Marshal(model[key])
			if err != nil {
				return form, err
			}
			var fields map[string]json.RawMessage
			if err := json.Unmarshal(original, &fields); err != nil {
				return form, err
			}
			if fields == nil {
				fields = map[string]json.RawMessage{}
			}
			for field, value := range changes {
				fields[field] = value
			}
			model[key] = fields
		default:
			model[key] = raw
		}
	}
	full, err := json.Marshal(model)
	if err != nil {
		return form, err
	}
	if err := json.Unmarshal(full, &form); err != nil {
		return form, validationError("invalid rule changes")
	}
	return form, validateRuleForm(&form)
}

// updateRuleHandler serves PATCH /api/aerun/admin/economy/rules/{id}:
// every edit bumps the version — past grants keep the version they
// fired under (§8: «правка правила историю не переписывает»).
func updateRuleHandler(e *core.RequestEvent) error {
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
	var patch map[string]json.RawMessage
	var version int
	if json.Unmarshal(raw, &patch) != nil || json.Unmarshal(patch["version"], &version) != nil || version < 1 {
		return validationError("the original rule version is required")
	}
	delete(patch, "version")
	id := e.Request.PathValue("id")
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		row, err := txApp.FindRecordById(economyRulesCollection, id)
		if err != nil || row == nil {
			return 0, nil, notFoundError("rule not found")
		}
		if row.GetInt("version") != version {
			return 0, nil, conflictError("rule changed, reload before editing")
		}
		f, err := mergeRuleChanges(row, patch)
		if err != nil {
			return 0, nil, err
		}
		applyRuleForm(row, &f)
		row.Set("version", row.GetInt("version")+1)
		if err := txApp.Save(row); err != nil {
			return 0, nil, internalError("failed to update rule", err)
		}
		_ = recordAuditLog(txApp, "economy_rule_updated", e.Auth.Id, map[string]any{"rule_id": row.Id, "version": row.GetInt("version")})
		return http.StatusOK, map[string]any{
			"rule":       rulePayload(row),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// listRulesAdminHandler serves GET /api/aerun/admin/economy/rules.
func listRulesAdminHandler(e *core.RequestEvent) error {
	var rows []*core.Record
	if err := e.App.RecordQuery(economyRulesCollection).
		OrderBy("sort_order ASC", "created ASC").All(&rows); err != nil {
		return internalError("failed to list rules", err)
	}
	items := make([]map[string]any, len(rows))
	for i, row := range rows {
		items[i] = rulePayload(row)
	}
	return e.JSON(http.StatusOK, map[string]any{"items": items, "request_id": requestIDFrom(e)})
}

// retroPreviewHandler serves GET /api/aerun/admin/economy/rules/{id}/retro-preview.
func retroPreviewHandler(e *core.RequestEvent) error {
	id := e.Request.PathValue("id")
	rule, err := e.App.FindRecordById(economyRulesCollection, id)
	if err != nil || rule == nil {
		return notFoundError("rule not found")
	}
	users, emission, err := retroPayments(e.App, loadEconomySettings(e.App), rule, false)
	if err != nil {
		return err
	}
	preview := map[string]any{"rule_id": rule.Id, "users": users, "emission": emission, "request_id": requestIDFrom(e)}
	return e.JSON(http.StatusOK, preview)
}

// retroRunHandler serves POST /api/aerun/admin/economy/rules/{id}/retroactive.
func retroRunHandler(e *core.RequestEvent) error {
	if err := requireLiveEconomyAccount(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	id := e.Request.PathValue("id")
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		// A retroactive run is an admin act, not a firing: automation
		// is not consulted, but at least one leg system must be on —
		// payRuleRewards then skips the disabled legs per grant.
		settings := loadEconomySettings(txApp)
		if !settings.Enabled && !settings.RewardsEnabled && !settings.InventoryEnabled {
			return 0, nil, forbiddenError("economy, rewards and inventory are disabled")
		}
		rule, err := txApp.FindRecordById(economyRulesCollection, id)
		if err != nil || rule == nil {
			return 0, nil, notFoundError("rule not found")
		}
		paid, emission, err := retroPayments(txApp, settings, rule, true)
		if err != nil {
			return 0, nil, err
		}
		if err := recordAuditLog(txApp, "economy_rule_retroactive", e.Auth.Id, map[string]any{
			"rule_id": rule.Id, "paid": paid, "emission": emission,
		}); err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{
			"paid": paid, "emission": emission, "request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// postClawbackPreviewHandler serves GET /api/aerun/posts/{id}/economy-clawback-preview:
// the staff deletion dialog's enumeration (§13 п.7) — every active grant
// the post earned, with amounts, before anyone confirms.
func postClawbackPreviewHandler(e *core.RequestEvent) error {
	postID := e.Request.PathValue("id")
	var grants []*core.Record
	if err := e.App.RunInTransaction(func(txApp core.App) error {
		if economyPost(txApp, e, postID) == nil {
			return notFoundError("post not found")
		}
		var err error
		grants, err = grantsForPost(txApp, postID)
		return err
	}); err != nil {
		return err
	}
	items := make([]map[string]any, 0, len(grants))
	total := 0
	for _, g := range grants {
		total += g.GetInt("amount")
		items = append(items, map[string]any{
			"id":           g.Id,
			"rule_id":      g.GetString("rule_id"),
			"rule_version": g.GetInt("rule_version"),
			"user_id":      g.GetString("user_id"),
			"amount":       g.GetInt("amount"),
			"item_def_id":  g.GetString("item_def_id"),
			"award_def_id": g.GetString("award_def_id"),
			"skipped_legs": g.GetString("skipped_legs"),
		})
	}
	return e.JSON(http.StatusOK, map[string]any{
		"post_id": postID, "grants": items, "total_amount": total, "request_id": requestIDFrom(e),
	})
}
