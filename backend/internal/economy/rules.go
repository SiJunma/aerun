package economy

import (
	"crypto/sha256"
	"encoding/binary"
	"hash/fnv"
	"math"
	"strings"
)

// Rule evaluation primitives for the automation engine (§8). Pure and
// clock-free: instants, rolls and counts arrive as values, so the
// adapter (pocketbase) owns IO and this package owns the decisions —
// the same split the sign counter and the streak math already use.

// Trigger kinds (§8 v1 list; later triggers append, never rename).
const (
	TriggerPostCreated        = "post_created"
	TriggerTopicCreated       = "topic_created"
	TriggerTopicReplies       = "topic_replies"
	TriggerPostCountMilestone = "post_count_milestone"
	TriggerGamePostMilestone  = "game_post_milestone"
	TriggerAccountAge         = "account_age"
	TriggerDailyVisit         = "daily_visit"
	TriggerStreakMilestone    = "streak_milestone"
	TriggerPostInTopic        = "post_in_topic"
	TriggerFirstPostOf        = "first_post_of"
)

// TriggerIsValid reports whether kind is a known v1 trigger.
func TriggerIsValid(kind string) bool {
	switch kind {
	case TriggerPostCreated, TriggerTopicCreated, TriggerTopicReplies,
		TriggerPostCountMilestone, TriggerGamePostMilestone, TriggerAccountAge,
		TriggerDailyVisit, TriggerStreakMilestone, TriggerPostInTopic, TriggerFirstPostOf:
		return true
	}
	return false
}

// OncePer scopes (§8: один раз на тему/день/неделю/вообще).
const (
	OnceNever      = ""
	OncePerTopic   = "topic"
	OncePerDay     = "day"
	OncePerWeek    = "week"
	OncePerAccount = "account"
)

// RuleMode (§15.8 п.3: «лучшее или все» при пересечении правил).
const (
	RuleModeAll  = "all"
	RuleModeBest = "best"
)

// IsValidOncePer reports whether scope is a known once-per scope.
func IsValidOncePer(scope string) bool {
	switch scope {
	case OnceNever, OncePerTopic, OncePerDay, OncePerWeek, OncePerAccount:
		return true
	}
	return false
}

// IsValidRuleMode reports whether mode is all|best (empty = all).
func IsValidRuleMode(mode string) bool {
	return mode == "" || mode == RuleModeAll || mode == RuleModeBest
}

// MaxChanceBps is 100% in basis points.
const MaxChanceBps = 10000

// ChancePassed decides the loot roll (шанс выпадения, §8) DETERMINISTICALLY
// from the event key: the same (event, rule, user) always draws the same
// number, so a retried event cannot re-roll until it wins. bps is in
// basis points (10000 = 100%); outside [1,10000] means "always".
func ChancePassed(eventKey string, bps int) bool {
	if bps <= 0 || bps >= MaxChanceBps {
		return true
	}
	h := fnv.New64a()
	_, _ = h.Write([]byte(eventKey))
	return int(h.Sum64()%MaxChanceBps) < bps
}

// RandomRoll derives a stable float in [0,1) from a domain key — the
// randomness source for range rewards (§8: диапазон-случайная сумма).
// Deterministic by design: a replayed event yields the same amount,
// which is what makes retroactive runs idempotent.
func RandomRoll(key string) float64 {
	sum := sha256.Sum256([]byte(key))
	n := binary.BigEndian.Uint64(sum[:8])
	return float64(n) / float64(math.MaxUint64)
}

// RangeAmountForKey is RangeAmount over RandomRoll(key).
func RangeAmountForKey(key string, min, max int) int {
	return RangeAmount(RandomRoll(key), min, max)
}

// NthMatches reports whether the cumulative action `count` (1-based,
// AFTER this action) is every Nth action (frequency_every, §15.8 п.3:
// «каждое N-е действие»). every<=1 matches all.
func NthMatches(count, every int) bool {
	if every <= 1 {
		return true
	}
	return count > 0 && count%every == 0
}

// AgeDaysReached reports whether an account has just completed
// `thresholdDays` of age (account_age trigger): the account's age in
// whole forum days crossed the threshold today.
func AgeDaysReached(registeredDay, todayDay string, thresholdDays int) bool {
	if thresholdDays <= 0 || registeredDay == "" || todayDay == "" {
		return false
	}
	reg := ParseForumDay(registeredDay, nil)
	today := ParseForumDay(todayDay, nil)
	if reg.IsZero() || today.IsZero() {
		return false
	}
	age := int(today.Sub(reg).Hours() / 24)
	return MilestoneReached(age-1, age, thresholdDays)
}

// NormalizeRoleSet trims and dedupes a role list for condition checks.
func NormalizeRoleSet(roles []string) map[string]bool {
	out := map[string]bool{}
	for _, r := range roles {
		r = strings.TrimSpace(r)
		if r != "" {
			out[r] = true
		}
	}
	return out
}

// PlaceAllowed applies the категория include/exclude condition (§15.8
// п.4 «место»): empty include = everywhere; an id in exclude refuses
// even when also included (exclude wins — the safer shape for staff).
func PlaceAllowed(categoryID string, include, exclude []string) bool {
	for _, id := range exclude {
		if strings.TrimSpace(id) == categoryID {
			return false
		}
	}
	if len(include) == 0 {
		return true
	}
	for _, id := range include {
		if strings.TrimSpace(id) == categoryID {
			return true
		}
	}
	return false
}

// RoleAllowed applies the role condition (empty = every role).
func RoleAllowed(role string, allowed []string) bool {
	if len(allowed) == 0 {
		return true
	}
	return NormalizeRoleSet(allowed)[strings.TrimSpace(role)]
}

// MilestoneReached reports whether `value` crossed `threshold` with
// this action: before < threshold <= after. Used for рубежи (by count).
func MilestoneReached(before, after, threshold int) bool {
	return threshold > 0 && before < threshold && after >= threshold
}
