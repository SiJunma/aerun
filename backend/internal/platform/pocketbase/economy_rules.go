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
	"encoding/json"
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

	economyGrantActive    = "active"
	economyGrantClawed    = "clawed_back"
	economyGrantModerated = "moderated"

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

// enqueueEconomyEvent writes one outbox row inside the caller's
// transaction. Post-commit application happens in the worker, so this
// can never fail the publishing command (§8) — a missing collection
// degrades to a no-op rather than a rollback.
func enqueueEconomyEvent(txApp core.App, ev economyEvent) {
	if ev.UserID == "" && ev.PostID == "" {
		return
	}
	col, err := txApp.FindCollectionByNameOrId(economyEventsCollection)
	if err != nil {
		return
	}
	row := core.NewRecord(col)
	row.Set("type", ev.Type)
	row.Set("user_id", ev.UserID)
	row.Set("post_id", ev.PostID)
	row.Set("topic_id", ev.TopicID)
	row.Set("category_id", ev.CategoryID)
	if ev.Payload != nil {
		row.Set("payload", ev.Payload)
	}
	row.Set("status", economyEventPending)
	_ = txApp.Save(row)
}

// postCreatedEvent builds the event for a freshly published post:
// sign count (the §8 raw trimmed count), game flag, and the counts
// AFTER this post (milestone checks read the post-increment metrics).
func postCreatedEvent(txApp core.App, post *core.Record, topic *core.Record, authorID string) economyEvent {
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
			"is_opening":    false,
			"exclude_game":  post.GetBool("exclude_from_game_count"),
			"posts_count":   0,
			"game_posts":    0,
			"topics_count":  0,
		},
	}
	if m := loadOrCreateMetrics(txApp, authorID); m != nil {
		ev.Payload["posts_count"] = m.GetInt("posts_count")
		ev.Payload["game_posts"] = m.GetInt("game_posts_count")
		ev.Payload["topics_count"] = m.GetInt("topics_count")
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
func recordPostActivity(txApp core.App, settings economySettings, userID string, signs int, isGame bool, now time.Time) {
	m := loadOrCreateMetrics(txApp, userID)
	if m == nil {
		return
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
	_ = txApp.Save(m)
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
func enabledRulesFor(app core.App, trigger string) []*core.Record {
	var rows []*core.Record
	if err := app.RecordQuery(economyRulesCollection).
		AndWhere(dbx.HashExp{"trigger": trigger, "enabled": true}).
		OrderBy("sort_order ASC", "created ASC").All(&rows); err != nil {
		return nil
	}
	return rows
}

// grantCountFor counts a rule's ACTIVE grants for one user (caps read
// it; clawed-back grants no longer count against the cap — the common
// reading of «сбросить триггер» in §13 п.7).
func grantCountFor(txApp core.App, ruleID, userID string, since *time.Time) int {
	wheres := []dbx.Expression{dbx.HashExp{"rule_id": ruleID, "user_id": userID, "status": economyGrantActive}}
	if since != nil {
		wheres = append(wheres, dbx.NewExp("created >= {:from}", dbx.Params{"from": since.UTC().Format("2006-01-02 15:04:05.000Z")}))
	}
	n, err := txApp.CountRecords(economyRuleGrantsCollection, wheres...)
	if err != nil {
		return 0
	}
	return int(n)
}

// lastGrantAt returns the newest active grant time for cooldown checks.
func lastGrantAt(txApp core.App, ruleID, userID string) time.Time {
	var rows []*core.Record
	if err := txApp.RecordQuery(economyRuleGrantsCollection).
		AndWhere(dbx.HashExp{"rule_id": ruleID, "user_id": userID, "status": economyGrantActive}).
		OrderBy("created DESC").Limit(1).All(&rows); err != nil || len(rows) == 0 {
		return time.Time{}
	}
	return rows[0].GetDateTime("created").Time()
}

// oncePerFired reports whether the once-per scope already consumed
// this rule for the user (same topic / forum day / week / ever).
func oncePerFired(txApp core.App, rule *core.Record, ev economyEvent, now time.Time) bool {
	scope := rule.GetString("once_per")
	if scope == "" {
		return false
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
	return err == nil && n > 0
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

// applyRuleToEvent evaluates ONE rule against ONE event and pays out
// when every gate passes: conditions → Nth frequency → once-per →
// caps → cooldown → chance. A moderated rule lands in the accrual
// queue instead of paying (§8 moderation = the phase-2 queue). The
// grant row snapshots the rule version (§8 механика).
func applyRuleToEvent(txApp core.App, settings economySettings, rule *core.Record, ev economyEvent, evRow *core.Record, payload map[string]any) error {
	user, err := txApp.FindRecordById(usersCollectionName, ev.UserID)
	if err != nil || user == nil || isUserDeleted(user) {
		return nil
	}
	if !triggerMatches(rule, ev, user, payload) {
		return nil
	}
	now := time.Now()
	// Frequency: every Nth action of the relevant counter.
	if every := rule.GetInt("frequency_every"); every > 1 {
		count := intPayload(payload, "posts_count")
		if rule.GetString("trigger") == economy.TriggerTopicCreated {
			count = intPayload(payload, "topics_count")
		}
		if !economy.NthMatches(count, every) {
			return nil
		}
	}
	if oncePerFired(txApp, rule, ev, now) {
		return nil
	}
	if cap := rule.GetInt("cap_total_per_user"); cap > 0 && grantCountFor(txApp, rule.Id, ev.UserID, nil) >= cap {
		return nil
	}
	if cap := rule.GetInt("cap_per_day_per_user"); cap > 0 {
		dayStart := time.Now().In(settings.forumLocation())
		dayStart = time.Date(dayStart.Year(), dayStart.Month(), dayStart.Day(), 0, 0, 0, 0, dayStart.Location())
		if grantCountFor(txApp, rule.Id, ev.UserID, &dayStart) >= cap {
			return nil
		}
	}
	if cd := rule.GetInt("cooldown_hours"); cd > 0 {
		if last := lastGrantAt(txApp, rule.Id, ev.UserID); !last.IsZero() && now.Before(last.Add(time.Duration(cd)*time.Hour)) {
			return nil
		}
	}
	domainKey := fmt.Sprintf("rule:%s:%s:%s", rule.Id, ev.PostID, ev.UserID)
	if evRow != nil {
		domainKey = fmt.Sprintf("rule:%s:%s:%s", rule.Id, evRow.Id, ev.UserID)
	}
	if !economy.ChancePassed(domainKey, rule.GetInt("chance_bps")) {
		return nil
	}
	// Idempotency: a grant with this domain key already exists → done.
	if existing, ferr := txApp.FindFirstRecordByData(economyRuleGrantsCollection, "idempotency_key", domainKey); ferr == nil && existing != nil {
		return nil
	}
	return payRuleRewards(txApp, settings, rule, ev, evRow, payload, domainKey, now)
}

// payRuleRewards writes the grant row and pays the legs whose system
// is enabled: currency (economy), item instances and award (rewards).
// The rules engine is shared gamification infrastructure: a rule fires
// while automation is on and at least one leg's system is on; a leg of
// a disabled system is SKIPPED — not deferred, not topped up when the
// system returns — and the skip is recorded on the grant row
// (skipped_legs), whose amount/item/award fields then name only what
// was actually issued (or, for a moderated rule, what approval would
// issue). When every leg is skipped the rule does not fire at all: no
// grant row, no cap/once-per consumption. Notifications fire only for
// issued legs. A moderated rule records the grant as pending approval
// instead of paying (§5.4 queue), with the same leg filtering applied
// at fire time.
func payRuleRewards(txApp core.App, settings economySettings, rule *core.Record, ev economyEvent, evRow *core.Record, payload map[string]any, domainKey string, now time.Time) error {
	rewards := decodeRuleRewards(rule.Get("rewards"))
	amount := rewardAmount(rewards, ev, payload, rule.Id)
	moderated := rule.GetBool("moderated")

	payCurrency := amount > 0 && settings.Enabled
	payItems := len(rewards.ItemDefs) > 0 && settings.RewardsEnabled
	payAward := rewards.AwardDefID != "" && settings.RewardsEnabled
	skipped := []string{}
	if amount > 0 && !settings.Enabled {
		skipped = append(skipped, "currency")
	}
	if len(rewards.ItemDefs) > 0 && !settings.RewardsEnabled {
		skipped = append(skipped, "item")
	}
	if rewards.AwardDefID != "" && !settings.RewardsEnabled {
		skipped = append(skipped, "award")
	}
	legsPresent := amount > 0 || len(rewards.ItemDefs) > 0 || rewards.AwardDefID != ""
	if legsPresent && !payCurrency && !payItems && !payAward {
		return nil
	}

	grantCol, err := txApp.FindCollectionByNameOrId(economyRuleGrantsCollection)
	if err != nil {
		return internalError("rule grants collection unavailable", err)
	}
	grant := core.NewRecord(grantCol)
	grant.Set("rule_id", rule.Id)
	grant.Set("rule_version", rule.GetInt("version"))
	if evRow != nil {
		grant.Set("event_id", evRow.Id)
	}
	grant.Set("user_id", ev.UserID)
	grant.Set("post_id", ev.PostID)
	grant.Set("topic_id", ev.TopicID)
	if payCurrency {
		grant.Set("amount", amount)
	}
	if payItems {
		grant.Set("item_def_id", rewards.ItemDefs[0])
	}
	if payAward {
		grant.Set("award_def_id", rewards.AwardDefID)
	}
	if skippedJSON, err := json.Marshal(skipped); err == nil {
		grant.Set("skipped_legs", string(skippedJSON))
	}
	grant.Set("idempotency_key", domainKey)
	grant.Set("status", economyGrantActive)
	if moderated {
		grant.Set("status", economyGrantModerated)
	}
	if err := txApp.Save(grant); err != nil {
		// Unique key race: the winner's grant is the answer.
		return nil
	}
	if moderated {
		return nil
	}
	if payCurrency {
		leg, err := applyLedgerLeg(txApp, ledgerLeg{
			Type: "rule_grant", InitiatorID: ev.UserID, RecipientID: ev.UserID,
			WalletID: ev.UserID, Amount: amount, CountsAsEarned: true,
			Source: economySourceRule, SourceID: grant.Id, Reason: "rule reward",
			IdempotencyKey: fmt.Sprintf("rule-ledger:%s", domainKey),
		})
		if err != nil {
			return err
		}
		grant.Set("ledger_id", leg.Id)
		if err := txApp.Save(grant); err != nil {
			return internalError("failed to link rule grant ledger", err)
		}
		notifyEconomyGrant(txApp, "", ev.UserID, ledgerLeg{Amount: amount, Source: economySourceRule, SourceID: grant.Id, Reason: "rule reward"}, leg)
	}
	if payItems {
		for _, defID := range rewards.ItemDefs {
			if err := grantInventoryItem(txApp, ev.UserID, defID, economyItemOriginRule, grant.Id); err != nil {
				return err
			}
		}
	}
	if payAward {
		if err := grantAwardToUser(txApp, ev.UserID, rewards.AwardDefID, "rule", grant.Id, ""); err != nil {
			return err
		}
	}
	return nil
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

// processEconomyEvent applies every enabled rule of the event's trigger
// to one outbox row and advances the metrics it carries. Mode «best»
// pays only the single highest-amount matching rule (§15.8 п.3); «all»
// pays each — decided per event by the rules' own mode field combined:
// if ANY matching rule is best-mode, only the biggest reward fires.
func processEconomyEvent(txApp core.App, settings economySettings, row *core.Record) error {
	ev := eventFromRow(row)
	if !settings.EnableAutomation || (!settings.Enabled && !settings.RewardsEnabled) || ev.UserID == "" {
		return nil
	}
	rules := enabledRulesFor(txApp, ev.Type)
	if len(rules) == 0 {
		return nil
	}
	user, err := txApp.FindRecordById(usersCollectionName, ev.UserID)
	if err != nil || user == nil {
		return nil
	}
	type candidate struct {
		rule   *core.Record
		amount int
	}
	var matched []candidate
	bestMode := false
	for _, rule := range rules {
		if rule.GetString("mode") == economy.RuleModeBest {
			bestMode = true
		}
		if !triggerMatches(rule, ev, user, ev.Payload) {
			continue
		}
		amt := rewardAmount(decodeRuleRewards(rule.Get("rewards")), ev, ev.Payload, rule.Id)
		matched = append(matched, candidate{rule: rule, amount: amt})
	}
	if bestMode && len(matched) > 1 {
		best := matched[0]
		for _, c := range matched[1:] {
			if c.amount > best.amount {
				best = c
			}
		}
		matched = []candidate{best}
	}
	for _, c := range matched {
		if err := applyRuleToEvent(txApp, settings, c.rule, ev, row, ev.Payload); err != nil {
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
	settings := loadEconomySettings(txApp)
	if !settings.EnableAutomation || (!settings.Enabled && !settings.RewardsEnabled) {
		return 0, nil
	}
	var rows []*core.Record
	if err := txApp.RecordQuery(economyEventsCollection).
		AndWhere(dbx.HashExp{"status": economyEventPending}).
		OrderBy("created ASC", "id ASC").Limit(int64(batch)).All(&rows); err != nil {
		return 0, internalError("failed to list pending economy events", err)
	}
	done := 0
	for _, row := range rows {
		if err := processEconomyEvent(txApp, settings, row); err != nil {
			row.Set("attempts", row.GetInt("attempts")+1)
			row.Set("last_error", truncateStr(err.Error(), 512))
			if row.GetInt("attempts") >= 5 {
				row.Set("status", economyEventFailed)
			}
			_ = txApp.Save(row)
			continue
		}
		row.Set("status", economyEventDone)
		if err := txApp.Save(row); err != nil {
			return done, internalError("failed to mark economy event done", err)
		}
		done++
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
		_ = app.RunInTransaction(func(txApp core.App) error {
			_, err := processPendingEconomyEvents(txApp, 50)
			return err
		})
	})
}

// ---- Retroactive preview & run (§8) -----------------------------------------

// retroPreview computes, WITHOUT writing anything, how many accounts
// the rule would pay retroactively and the total emission: users whose
// CURRENT metrics already satisfy the trigger conditions (milestones
// passed, min signs on any post, Nth counts). The admin sees the shape
// before committing (§8: «с превью (сколько пользователей и какая
// эмиссия) до запуска»).
func retroPreview(txApp core.App, settings economySettings, rule *core.Record) (map[string]any, error) {
	rewards := decodeRuleRewards(rule.Get("rewards"))
	cond := decodeRuleConditions(rule.Get("conditions"))
	trigger := rule.GetString("trigger")
	var metrics []*core.Record
	if err := txApp.RecordQuery(economyUserMetricsCollection).All(&metrics); err != nil {
		return nil, internalError("failed to read metrics", err)
	}
	users := 0
	emission := 0
	for _, m := range metrics {
		uid := m.GetString("user_id")
		u, err := txApp.FindRecordById(usersCollectionName, uid)
		if err != nil || u == nil || isUserDeleted(u) {
			continue
		}
		if grantCountFor(txApp, rule.Id, uid, nil) > 0 && rule.GetString("once_per") == economy.OncePerAccount {
			continue
		}
		if cap := rule.GetInt("cap_total_per_user"); cap > 0 && grantCountFor(txApp, rule.Id, uid, nil) >= cap {
			continue
		}
		posts := m.GetInt("posts_count")
		game := m.GetInt("game_posts_count")
		ok := false
		switch trigger {
		case economy.TriggerPostCountMilestone:
			ok = cond.Threshold > 0 && posts >= cond.Threshold
		case economy.TriggerGamePostMilestone:
			ok = cond.Threshold > 0 && game >= cond.Threshold
		case economy.TriggerPostCreated, economy.TriggerTopicCreated:
			ok = posts > 0
		case economy.TriggerDailyVisit, economy.TriggerStreakMilestone:
			ok = m.GetInt("active_days") > 0
		default:
			ok = posts > 0
		}
		if cond.MinPosts > 0 && posts < cond.MinPosts {
			ok = false
		}
		if cond.MinSigns > 0 && m.GetInt("total_signs") < cond.MinSigns {
			ok = false
		}
		if !ok {
			continue
		}
		amt := rewardAmount(rewards, economyEvent{UserID: uid}, map[string]any{
			"signs": m.GetInt("total_signs"),
		}, rule.Id)
		users++
		// Emission is the currency leg only, and only while the
		// economy is on — with it off that leg would be skipped.
		if settings.Enabled {
			emission += amt
		}
	}
	return map[string]any{
		"rule_id":  rule.Id,
		"users":    users,
		"emission": emission,
	}, nil
}

// retroRun pays every eligible account once, idempotently keyed
// `retro:{rule}:{user}` — a second run mints nothing (§8).
func retroRun(txApp core.App, settings economySettings, rule *core.Record) (int, int, error) {
	rewards := decodeRuleRewards(rule.Get("rewards"))
	cond := decodeRuleConditions(rule.Get("conditions"))
	trigger := rule.GetString("trigger")
	var metrics []*core.Record
	if err := txApp.RecordQuery(economyUserMetricsCollection).All(&metrics); err != nil {
		return 0, 0, internalError("failed to read metrics", err)
	}
	paid, emission := 0, 0
	for _, m := range metrics {
		uid := m.GetString("user_id")
		u, err := txApp.FindRecordById(usersCollectionName, uid)
		if err != nil || u == nil || isUserDeleted(u) {
			continue
		}
		posts := m.GetInt("posts_count")
		game := m.GetInt("game_posts_count")
		ok := false
		switch trigger {
		case economy.TriggerPostCountMilestone:
			ok = cond.Threshold > 0 && posts >= cond.Threshold
		case economy.TriggerGamePostMilestone:
			ok = cond.Threshold > 0 && game >= cond.Threshold
		default:
			ok = posts > 0
		}
		if !ok || (cond.MinPosts > 0 && posts < cond.MinPosts) {
			continue
		}
		amount := rewardAmount(rewards, economyEvent{UserID: uid}, map[string]any{"signs": m.GetInt("total_signs")}, rule.Id)
		ev := economyEvent{Type: trigger, UserID: uid, Payload: map[string]any{"signs": m.GetInt("total_signs")}}
		// Reuse the engine: a synthetic (unsaved) event row keeps one
		// code path; its id keys the retro idempotency domain.
		evCol, cerr := txApp.FindCollectionByNameOrId(economyEventsCollection)
		if cerr != nil {
			return paid, emission, internalError("events collection unavailable", cerr)
		}
		evRow := core.NewRecord(evCol)
		evRow.Id = "retro-" + rule.Id + "-" + uid
		payload := map[string]any{
			"signs":         m.GetInt("total_signs"),
			"posts_count":   posts,
			"game_posts":    game,
			"topics_count":  m.GetInt("topics_count"),
			"is_game_topic": false,
			"forum_day":     economy.ForumDayOf(time.Now(), settings.forumLocation()),
		}
		// Bypass triggerMatches thresholds by feeding final counts:
		// milestone rules need before<threshold<=after; set posts so it
		// holds exactly once (the retro domain key dedupes re-runs).
		if trigger == economy.TriggerPostCountMilestone {
			payload["posts_count"] = cond.Threshold
		}
		if trigger == economy.TriggerGamePostMilestone {
			payload["game_posts"] = cond.Threshold
		}
		if err := applyRuleToEvent(txApp, settings, rule, ev, evRow, payload); err != nil {
			return paid, emission, err
		}
		paid++
		if settings.Enabled {
			emission += amount
		}
	}
	return paid, emission, nil
}

// enqueuePostCreatedSideEffects is the single seam every post-publishing
// path calls after the author's counters moved: metrics fold + the
// outbox event the worker evaluates. Opening posts additionally emit
// topic_created. All failures degrade silently — the post stands (§8).
func enqueuePostCreatedSideEffects(txApp core.App, post *core.Record, topic *core.Record, authorID string) {
	settings := loadEconomySettings(txApp)
	automation := settings.EnableAutomation && (settings.Enabled || settings.RewardsEnabled)
	if authorID == "" || (!automation && !settings.AchievementsEnabled) {
		return
	}
	signs := economy.SignCount(post.GetString("content"))
	isGame := topic.GetBool("is_game_topic") && !post.GetBool("exclude_from_game_count")
	// Metrics fold exactly once per published post, whichever system
	// asked: achievements read the streak from here, so the fold must
	// not depend on the economy/rewards toggles any more.
	recordPostActivity(txApp, settings, authorID, signs, isGame, time.Now())
	if automation {
		ev := postCreatedEvent(txApp, post, topic, authorID)
		ev.Payload["forum_day"] = economy.ForumDayOf(time.Now(), settings.forumLocation())
		ev.Payload["topic_posts_count"] = topic.GetInt("posts_count")
		enqueueEconomyEvent(txApp, ev)
		// topic_created fires for the opening post of a brand-new topic.
		if isTopicOpeningPostID(txApp, topic.Id, post.Id) {
			topicEv := ev
			topicEv.Type = economy.TriggerTopicCreated
			enqueueEconomyEvent(txApp, topicEv)
		}
	}
	if m := loadOrCreateMetrics(txApp, authorID); m != nil {
		if err := bumpTopicCountOnce(txApp, topic, authorID, post, m); err != nil {
			_ = err
		}
	}
	// ACHIEVEMENTS SEAM: publication (creation, draft publish, or
	// premoderation approval — every path lands here exactly once,
	// after the author's counters moved) evaluates the conditions a
	// post can move. Pending posts never reach this function, so
	// premoderation cannot advance a condition before approval.
	if settings.AchievementsEnabled {
		evaluateAchievementsBestEffort(txApp, authorID, achievementTypes(
			"registered", "posts", "game_posts", "topics", "streak_days",
			"account_age_days", "post_in_topic", "post_in_category"))
	}
}

// isTopicOpeningPostID reports whether post is the topic's earliest
// published post (same total order the feed uses).
func isTopicOpeningPostID(app core.App, topicID, postID string) bool {
	var rows []*core.Record
	if err := app.RecordQuery(postsCollectionName).
		AndWhere(dbx.HashExp{"topic_id": topicID}).
		AndWhere(dbx.NewExp("(is_draft = {:no} OR is_draft IS NULL)", dbx.Params{"no": false})).
		OrderBy("created ASC", "id ASC").Limit(1).All(&rows); err != nil {
		return false
	}
	return len(rows) > 0 && rows[0].Id == postID
}

// openerAlreadyCounted guards the topics_count metric: only the opening
// post of a topic increments it, and only once per topic (the metrics
// row has no per-topic ledger — the opening-post check IS the guard).
func bumpTopicCountOnce(txApp core.App, topic *core.Record, authorID string, post *core.Record, m *core.Record) error {
	if !isTopicOpeningPostID(txApp, topic.Id, post.Id) {
		return nil
	}
	if topic.GetString("author_id") != authorID {
		return nil
	}
	m.Set("topics_count", m.GetInt("topics_count")+1)
	return txApp.Save(m)
}

// ---- Clawback (§8, §13 п.7/п.16) ----------------------------------------------

// grantsForPost lists the ACTIVE rule grants a post earned (the
// deletion/edit preview enumerates exactly these).
func grantsForPost(txApp core.App, postID string) []*core.Record {
	var rows []*core.Record
	if err := txApp.RecordQuery(economyRuleGrantsCollection).
		AndWhere(dbx.HashExp{"post_id": postID, "status": economyGrantActive}).
		OrderBy("created ASC").All(&rows); err != nil {
		return nil
	}
	return rows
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
	if amount > 0 && grant.GetString("ledger_id") != "" {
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
	if defID := grant.GetString("item_def_id"); defID != "" {
		_ = revokeInventoryItem(txApp, userID, defID, grant.Id)
	}
	grant.Set("status", economyGrantClawed)
	return txApp.Save(grant)
}

// clawbackPostGrants settles every active grant of one post — used by
// the author-delete path (automatic, §13 п.16) and by the staff dialog
// path after preview. resetTrigger=false keeps the once-per/cap
// consumption (the grant row still records the clawback either way;
// only the ACTIVE counting changes — see grantCountFor).
func clawbackPostGrants(txApp core.App, postID, initiatorID, reason string) (int, error) {
	grants := grantsForPost(txApp, postID)
	for _, g := range grants {
		if err := clawbackGrant(txApp, g, initiatorID, reason, true); err != nil {
			return 0, err
		}
	}
	return len(grants), nil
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

func validateRuleForm(f *ruleForm) error {
	if len(f.Title) == 0 {
		return validationError("title is required")
	}
	if !economy.TriggerIsValid(f.Trigger) {
		return validationError("unknown trigger")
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
	f, err := readRuleForm(e)
	if err != nil {
		return err
	}
	id := e.Request.PathValue("id")
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		row, err := txApp.FindRecordById(economyRulesCollection, id)
		if err != nil || row == nil {
			return 0, nil, notFoundError("rule not found")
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
	preview, err := retroPreview(e.App, loadEconomySettings(e.App), rule)
	if err != nil {
		return err
	}
	preview["request_id"] = requestIDFrom(e)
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
		if !settings.Enabled && !settings.RewardsEnabled {
			return 0, nil, forbiddenError("economy and rewards are disabled")
		}
		rule, err := txApp.FindRecordById(economyRulesCollection, id)
		if err != nil || rule == nil {
			return 0, nil, notFoundError("rule not found")
		}
		paid, emission, err := retroRun(txApp, settings, rule)
		if err != nil {
			return 0, nil, err
		}
		_ = recordAuditLog(txApp, "economy_rule_retroactive", e.Auth.Id, map[string]any{
			"rule_id": rule.Id, "paid": paid, "emission": emission,
		})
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
		grants = grantsForPost(txApp, postID)
		return nil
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
