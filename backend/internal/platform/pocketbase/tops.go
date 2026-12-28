package pocketbase

// The public Top page (markdowns/PLAN_TOP_PAGE.md).
//
// One catalog, one narrowing configurator: the admin may only disable
// catalog tops and reorder them, and a top whose system is off never
// renders no matter what the configurator says. The endpoint answers
// guests and members with the same blocks; the only per-reader parts
// are the caller's own place under each block and the money blocks'
// respect for the wallet balance-visibility setting.
//
// Counting rules that matter:
//   - Hidden topics COUNT, aggregate only: no topic title or link ever
//     leaves this file, only per-author numbers.
//   - Premoderated posts count after approval, in the approval period
//     (postPublishedExpr, the same rule the statistics use).
//   - Game posts follow the users.game_post_count definition: approved
//     non-opening posts in is_game_topic topics, exclude_from_game_count
//     honoured.
//   - Calendar week/month bounds are forum-timezone midnights converted
//     to UTC instants; stored timestamps stay UTC.

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/economy"
)

// topCatalogEntry is one built-in top. System names the gate that must
// be on for the block to render ("" = always available); the admin
// configurator shows the same name when it explains a hidden top.
type topCatalogEntry struct {
	ID     string
	System string
}

var topCatalog = []topCatalogEntry{
	{ID: "prev-week-game", System: "game_topics"},
	{ID: "prev-week-all"},
	{ID: "week-game", System: "game_topics"},
	{ID: "week-all"},
	{ID: "month-game", System: "game_topics"},
	{ID: "month-all"},
	{ID: "alltime-game", System: "game_topics"},
	{ID: "alltime-all"},
	{ID: "reputation", System: "reputation"},
	{ID: "money-earned", System: "economy"},
	{ID: "money-balance", System: "economy"},
	{ID: "money-spent", System: "economy"},
	{ID: "rewards", System: "rewards"},
	{ID: "achievements", System: "achievements"},
	{ID: "visit-streak"},
	{ID: "staff"},
}

func topCatalogIDs() []string {
	ids := make([]string, 0, len(topCatalog))
	for _, entry := range topCatalog {
		ids = append(ids, entry.ID)
	}
	return ids
}

func isKnownTopID(id string) bool {
	for _, entry := range topCatalog {
		if entry.ID == id {
			return true
		}
	}
	return false
}

// topPageConfig is the stored configurator state.
type topPageConfig struct {
	Order    []string `json:"order"`
	Disabled []string `json:"disabled"`
}

// normalizeTopPageConfig decodes the stored JSON defensively: unknown
// ids are dropped, duplicates collapse, and catalog tops missing from
// the order append in catalog order — so a top added by a later
// release appears (enabled) without an admin having to re-save, and a
// malformed value reads as the full catalog.
func normalizeTopPageConfig(raw string) topPageConfig {
	cfg := topPageConfig{Order: []string{}, Disabled: []string{}}
	if strings.TrimSpace(raw) != "" {
		var stored topPageConfig
		if err := json.Unmarshal([]byte(raw), &stored); err == nil {
			cfg = stored
		}
	}
	seen := map[string]bool{}
	order := []string{}
	for _, id := range cfg.Order {
		if isKnownTopID(id) && !seen[id] {
			seen[id] = true
			order = append(order, id)
		}
	}
	for _, id := range topCatalogIDs() {
		if !seen[id] {
			order = append(order, id)
		}
	}
	disabledSeen := map[string]bool{}
	disabled := []string{}
	for _, id := range cfg.Disabled {
		if isKnownTopID(id) && !disabledSeen[id] {
			disabledSeen[id] = true
			disabled = append(disabled, id)
		}
	}
	return topPageConfig{Order: order, Disabled: disabled}
}

// validateTopPageConfig is the write-side twin: unknown ids and
// duplicates are refused, so the stored config can never name a top
// the catalog does not have (the narrowing rule).
func validateTopPageConfig(cfg topPageConfig) error {
	for _, list := range [][]string{cfg.Order, cfg.Disabled} {
		seen := map[string]bool{}
		for _, id := range list {
			if !isKnownTopID(id) {
				return validationError(fmt.Sprintf("unknown top id %q", id))
			}
			if seen[id] {
				return validationError(fmt.Sprintf("duplicate top id %q", id))
			}
			seen[id] = true
		}
	}
	return nil
}

// topSystemEnabled reports whether a top's gate system is on. Money
// tops additionally respect balance visibility for THIS reader: the
// Top page must not leak balances past the wallet privacy setting.
func topSystemEnabled(entry topCatalogEntry, forum forumSettings, eco economySettings, reader economy.Reader) bool {
	switch entry.System {
	case "":
		return true
	case "game_topics":
		return forum.EnableGameTopics
	case "reputation":
		return forum.EnableReputation
	case "economy":
		return eco.Enabled && economy.CanViewBalance(eco.BalanceVisibility, reader)
	case "rewards":
		return eco.RewardsEnabled
	case "achievements":
		return eco.AchievementsEnabled
	}
	return false
}

// topPeriodBounds returns the [start, end) UTC instants of the current
// calendar week (Monday..Sunday) or month in the forum timezone, plus
// the forum-local dates the client labels the block with. Bounds are
// local midnights, so DST weeks are 167/169 hours, not 168.
func topPeriodBounds(now time.Time, loc *time.Location, period string) (start, end time.Time, label map[string]any) {
	local := now.In(loc)
	day := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, loc)
	switch period {
	case "week":
		// Monday is the first day: Sunday (0) steps back six days.
		offset := (int(day.Weekday()) + 6) % 7
		start = day.AddDate(0, 0, -offset)
		end = start.AddDate(0, 0, 7)
		label = map[string]any{
			"kind":  "week",
			"from":  start.Format("2006-01-02"),
			"to":    end.AddDate(0, 0, -1).Format("2006-01-02"),
			"start": start.UTC().Format(pbDateFormat),
			"end":   end.UTC().Format(pbDateFormat),
		}
	case "month":
		start = time.Date(local.Year(), local.Month(), 1, 0, 0, 0, 0, loc)
		end = start.AddDate(0, 1, 0)
		label = map[string]any{
			"kind":  "month",
			"year":  local.Year(),
			"month": int(local.Month()),
			"start": start.UTC().Format(pbDateFormat),
			"end":   end.UTC().Format(pbDateFormat),
		}
	}
	return start, end, label
}

// topValue is one account's number in one top.
type topValue struct {
	UserID string
	Value  int
}

// eligibleTopUser is the SQL predicate for accounts that may appear in
// a ranking: not soft-deleted, not pending activation. The alias is
// the users table alias in the query ("" for unaliased).
func eligibleTopUser(alias string) string {
	p := ""
	if alias != "" {
		p = alias + "."
	}
	return fmt.Sprintf(
		"(%sis_deleted = false OR %sis_deleted IS NULL) AND (%sstatus IS NULL OR %sstatus NOT IN ('deleted', 'pending'))",
		p, p, p, p,
	)
}

func queryTopValues(app core.App, query string, params dbx.Params) ([]topValue, error) {
	type row struct {
		UserID string `db:"user_id"`
		Value  int    `db:"value"`
	}
	var rows []row
	if err := app.DB().NewQuery(query).Bind(params).All(&rows); err != nil {
		return nil, err
	}
	out := make([]topValue, 0, len(rows))
	for _, r := range rows {
		if r.UserID != "" && r.Value > 0 {
			out = append(out, topValue{UserID: r.UserID, Value: r.Value})
		}
	}
	return out, nil
}

// postTopValues counts approved posts per author. game selects the
// game-post definition; start/end bound the published instant (the
// approval instant for premoderated posts) when non-zero. Hidden
// topics count: there is deliberately no category-visibility filter,
// and nothing but author ids and counts leaves the query.
func postTopValues(app core.App, game bool, start, end time.Time) ([]topValue, error) {
	params := dbx.Params{}
	rangeSQL := ""
	if !start.IsZero() {
		rangeSQL = " AND published >= {:start} AND published < {:end}"
		params["start"] = start.UTC().Format(pbDateFormat)
		params["end"] = end.UTC().Format(pbDateFormat)
	}
	approved := "(p.moderation_state = 'approved' OR p.moderation_state IS NULL OR p.moderation_state = '')"
	notDraft := "(p.is_draft = false OR p.is_draft IS NULL)"
	published := strings.ReplaceAll(postPublishedExpr, "moderation_state", "p.moderation_state")
	published = strings.ReplaceAll(published, "moderated_at", "p.moderated_at")
	published = strings.ReplaceAll(published, "created", "p.created")
	var query string
	if game {
		query = "WITH ranked AS (" +
			"SELECT p.author_id AS author_id, " + published + " AS published, " +
			"ROW_NUMBER() OVER (PARTITION BY p.topic_id ORDER BY p.created ASC, p.id ASC) AS rn " +
			"FROM " + postsCollectionName + " p JOIN " + topicsCollectionName + " t ON t.id = p.topic_id " +
			"WHERE t.is_game_topic = true AND " + notDraft + " AND " + approved +
			" AND (p.exclude_from_game_count = false OR p.exclude_from_game_count IS NULL)" +
			") SELECT r.author_id AS user_id, COUNT(*) AS value FROM ranked r " +
			"JOIN " + usersCollectionName + " u ON u.id = r.author_id " +
			"WHERE r.rn > 1 AND r.author_id != '' AND " + eligibleTopUser("u") + rangeSQL +
			" GROUP BY r.author_id"
	} else {
		query = "SELECT p.author_id AS user_id, COUNT(*) AS value FROM " + postsCollectionName + " p " +
			"JOIN " + usersCollectionName + " u ON u.id = p.author_id " +
			"WHERE p.author_id != '' AND " + notDraft + " AND " + approved +
			" AND " + eligibleTopUser("u") +
			strings.ReplaceAll(rangeSQL, "published", published) +
			" GROUP BY p.author_id"
	}
	return queryTopValues(app, query, params)
}

// userColumnTopValues ranks a cached counter column on users
// (reputation, economy_balance, economy_earned_total).
func userColumnTopValues(app core.App, column string) ([]topValue, error) {
	query := "SELECT id AS user_id, " + column + " AS value FROM " + usersCollectionName +
		" WHERE " + column + " > 0 AND " + eligibleTopUser("")
	return queryTopValues(app, query, dbx.Params{})
}

// moneySpentTopValues is the net shop spend per payer from the ledger:
// purchase debits minus refunds/sell-backs (positive shop legs).
// Transfers never count as spent.
func moneySpentTopValues(app core.App) ([]topValue, error) {
	query := "SELECT l.sender_id AS user_id, -SUM(l.amount) AS value FROM " + economyLedgerCollection + " l " +
		"JOIN " + usersCollectionName + " u ON u.id = l.sender_id " +
		"WHERE l.source = {:shop} AND l.status = {:completed} AND l.sender_id != '' AND " + eligibleTopUser("u") +
		" GROUP BY l.sender_id HAVING value > 0"
	return queryTopValues(app, query, dbx.Params{
		"shop":      economySourceShop,
		"completed": economyLedgerStatusCompleted,
	})
}

// countRowsTopValues counts child rows per user (awards, achievement
// unlocks) with an extra predicate.
func countRowsTopValues(app core.App, collection, extraWhere string) ([]topValue, error) {
	query := "SELECT c.user_id AS user_id, COUNT(*) AS value FROM " + collection + " c " +
		"JOIN " + usersCollectionName + " u ON u.id = c.user_id " +
		"WHERE c.user_id != '' AND " + eligibleTopUser("u") + extraWhere +
		" GROUP BY c.user_id"
	return queryTopValues(app, query, dbx.Params{})
}

// effectiveStreak is the visit streak as of the forum today: the
// stored value stands while the last active day is today or yesterday
// (forum days), and is dead after a fully missed day. The stored
// current_streak alone is never trusted — a member who stopped
// visiting keeps a stale number in the row forever.
func effectiveStreak(current int, lastActiveDay string, now time.Time, loc *time.Location) int {
	if current <= 0 || lastActiveDay == "" {
		return 0
	}
	today := economy.ForumDayOf(now, loc)
	if lastActiveDay == today {
		return current
	}
	yesterday := economy.ForumDayOf(now.In(loc).AddDate(0, 0, -1), loc)
	if lastActiveDay == yesterday {
		return current
	}
	return 0
}

func visitStreakTopValues(app core.App, now time.Time, loc *time.Location) ([]topValue, error) {
	type row struct {
		UserID        string `db:"user_id"`
		CurrentStreak int    `db:"current_streak"`
		LastActiveDay string `db:"last_active_day"`
	}
	var rows []row
	query := "SELECT m.user_id AS user_id, m.current_streak AS current_streak, m.last_active_day AS last_active_day " +
		"FROM " + economyUserMetricsCollection + " m " +
		"JOIN " + usersCollectionName + " u ON u.id = m.user_id " +
		"WHERE m.current_streak > 0 AND " + eligibleTopUser("u")
	if err := app.DB().NewQuery(query).All(&rows); err != nil {
		return nil, err
	}
	out := []topValue{}
	for _, r := range rows {
		if v := effectiveStreak(r.CurrentStreak, r.LastActiveDay, now, loc); v > 0 {
			out = append(out, topValue{UserID: r.UserID, Value: v})
		}
	}
	return out, nil
}

// rankTopValues sorts values desc (nickname-independent tie-break by
// user id for a stable order) and assigns competition ranks: equal
// values share a place. Returns the top-10-places slice and the
// caller's own standing when callerID is set.
func rankTopValues(values []topValue, callerID string) (top []map[string]any, mine map[string]any) {
	sort.Slice(values, func(i, j int) bool {
		if values[i].Value != values[j].Value {
			return values[i].Value > values[j].Value
		}
		return values[i].UserID < values[j].UserID
	})
	rankOf := func(idx int) int {
		rank := 1
		for i := 0; i < idx; i++ {
			if values[i].Value > values[idx].Value {
				rank++
			}
		}
		return rank
	}
	top = []map[string]any{}
	for i, v := range values {
		rank := rankOf(i)
		if rank > 10 {
			break
		}
		top = append(top, map[string]any{
			"user_id": v.UserID,
			"rank":    rank,
			"value":   v.Value,
		})
	}
	if callerID == "" {
		return top, nil
	}
	for i, v := range values {
		if v.UserID != callerID {
			continue
		}
		rank := rankOf(i)
		mine = map[string]any{"rank": rank, "value": v.Value}
		if rank > 1 {
			// The next place up holds the smallest value above mine;
			// overtaking it takes that difference plus one.
			next := 0
			for _, other := range values {
				if other.Value > v.Value && (next == 0 || other.Value < next) {
					next = other.Value
				}
			}
			if next > 0 {
				mine["to_next"] = next - v.Value + 1
			}
		}
		return top, mine
	}
	return top, map[string]any{"rank": 0, "value": 0}
}

// staffShowcase lists active root/admin accounts and moderators as
// two groups — a showcase, not a ranking.
func staffShowcase(app core.App) ([]map[string]any, error) {
	var records []*core.Record
	if err := app.RecordQuery(usersCollectionName).
		AndWhere(dbx.NewExp(
			"role IN ('root', 'admin', 'moderator') AND (is_deleted = {:no} OR is_deleted IS NULL) AND (status IS NULL OR status = 'active')",
			dbx.Params{"no": false},
		)).
		OrderBy("created ASC", "id ASC").
		All(&records); err != nil {
		return nil, err
	}
	admins := []map[string]any{}
	moderators := []map[string]any{}
	for _, rec := range records {
		entry := map[string]any{
			"user_id":    rec.Id,
			"nickname":   rec.GetString("nickname"),
			"avatar_url": rec.GetString("avatar_url"),
			"role":       rec.GetString("role"),
		}
		if rec.GetString("role") == "moderator" {
			moderators = append(moderators, entry)
		} else {
			admins = append(admins, entry)
		}
	}
	groups := []map[string]any{}
	if len(admins) > 0 {
		groups = append(groups, map[string]any{"group": "admins", "members": admins})
	}
	if len(moderators) > 0 {
		groups = append(groups, map[string]any{"group": "moderators", "members": moderators})
	}
	return groups, nil
}

// topsHandler serves GET /api/aerun/tops. Guests and members read the
// same blocks; a disabled page is a plain 404 and the footer link is
// hidden by the settings snapshot.
func topsHandler(e *core.RequestEvent) error {
	forum := loadForumSettings(e.App)
	if !forum.EnableTopPage {
		return notFoundError("top page is disabled")
	}
	eco := loadEconomySettings(e.App)
	loc := forum.forumLocation()
	now := time.Now()
	callerID := ""
	if e.Auth != nil {
		callerID = e.Auth.Id
	}
	acc := AccessFrom(e)
	reader := economyReaderOf(acc, callerID, "")
	cfg := normalizeTopPageConfig(forum.TopPageConfig)
	disabled := map[string]bool{}
	for _, id := range cfg.Disabled {
		disabled[id] = true
	}
	byID := map[string]topCatalogEntry{}
	for _, entry := range topCatalog {
		byID[entry.ID] = entry
	}

	weekStart, weekEnd, weekLabel := topPeriodBounds(now, loc, "week")
	prevWeekStart, prevWeekEnd, prevWeekLabel := topPeriodBounds(now.AddDate(0, 0, -7), loc, "week")
	monthStart, monthEnd, monthLabel := topPeriodBounds(now, loc, "month")

	valuesFor := func(id string) ([]topValue, map[string]any, error) {
		switch id {
		case "prev-week-game":
			v, err := postTopValues(e.App, true, prevWeekStart, prevWeekEnd)
			return v, prevWeekLabel, err
		case "prev-week-all":
			v, err := postTopValues(e.App, false, prevWeekStart, prevWeekEnd)
			return v, prevWeekLabel, err
		case "week-game":
			v, err := postTopValues(e.App, true, weekStart, weekEnd)
			return v, weekLabel, err
		case "week-all":
			v, err := postTopValues(e.App, false, weekStart, weekEnd)
			return v, weekLabel, err
		case "month-game":
			v, err := postTopValues(e.App, true, monthStart, monthEnd)
			return v, monthLabel, err
		case "month-all":
			v, err := postTopValues(e.App, false, monthStart, monthEnd)
			return v, monthLabel, err
		case "alltime-game":
			v, err := postTopValues(e.App, true, time.Time{}, time.Time{})
			return v, nil, err
		case "alltime-all":
			v, err := postTopValues(e.App, false, time.Time{}, time.Time{})
			return v, nil, err
		case "reputation":
			v, err := userColumnTopValues(e.App, "reputation")
			return v, nil, err
		case "money-earned":
			v, err := userColumnTopValues(e.App, "economy_earned_total")
			return v, nil, err
		case "money-balance":
			v, err := userColumnTopValues(e.App, "economy_balance")
			return v, nil, err
		case "money-spent":
			v, err := moneySpentTopValues(e.App)
			return v, nil, err
		case "rewards":
			v, err := countRowsTopValues(e.App, economyAwardsCollection, " AND (c.revoked = false OR c.revoked IS NULL)")
			return v, nil, err
		case "achievements":
			v, err := countRowsTopValues(e.App, achievementUnlocksCollection, "")
			return v, nil, err
		case "visit-streak":
			v, err := visitStreakTopValues(e.App, now, loc)
			return v, nil, err
		}
		return nil, nil, nil
	}

	blocks := []map[string]any{}
	displayIDs := []string{}
	for _, id := range cfg.Order {
		entry := byID[id]
		// Private rankings expose only the caller's own result, never
		// another balance or the gap from which it could be inferred.
		ownOnly := entry.System == "economy" && eco.Enabled && reader.Authenticated && !reader.IsStaff && eco.BalanceVisibility == economy.BalanceVisibilityOwnerStaff
		if disabled[id] || (!ownOnly && !topSystemEnabled(entry, forum, eco, reader)) {
			continue
		}
		block := map[string]any{"id": id}
		if id == "staff" {
			groups, err := staffShowcase(e.App)
			if err != nil {
				return internalError("failed to load staff showcase", err)
			}
			block["groups"] = groups
			for _, g := range groups {
				for _, m := range g["members"].([]map[string]any) {
					displayIDs = append(displayIDs, m["user_id"].(string))
				}
			}
		} else {
			values, label, err := valuesFor(id)
			if err != nil {
				return internalError("failed to compute top "+id, err)
			}
			top, mine := rankTopValues(values, callerID)
			if ownOnly {
				top = []map[string]any{}
				delete(mine, "to_next")
			}
			block["entries"] = top
			if label != nil {
				block["period"] = label
			}
			if mine != nil {
				block["mine"] = mine
			}
			for _, entryRow := range top {
				displayIDs = append(displayIDs, entryRow["user_id"].(string))
			}
		}
		blocks = append(blocks, block)
	}

	// One batched display lookup for every name/avatar on the page.
	displays := loadAuthorDisplays(e.App, displayIDs)
	for _, block := range blocks {
		if entries, ok := block["entries"].([]map[string]any); ok {
			for _, entryRow := range entries {
				uid := entryRow["user_id"].(string)
				if d, ok := displays[uid]; ok {
					entryRow["nickname"] = d.Nickname
					entryRow["avatar_url"] = d.AvatarURL
					entryRow["role"] = d.Role
				}
			}
		}
	}

	return e.JSON(http.StatusOK, map[string]any{
		"blocks":         blocks,
		"forum_timezone": forum.ForumTimezone,
		"request_id":     requestIDFrom(e),
	})
}
