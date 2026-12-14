package economy

import (
	"time"
)

// Forum-day math for the activity triggers (§8): daily visit, day streaks.
// The day boundary is the FORUM's timezone, never the visitor's — a streak
// counted per-visitor arguing would compute a different streak in every
// timezone on earth. The adapter resolves the configured IANA name into a
// *time.Location and hands it here; this package stays clock-free so the
// boundary is fully testable with fixed instants.

// ForumDayOf returns the forum-local calendar day ("2006-01-02") of an
// instant. Two instants share a forum day iff their ForumDayOf strings
// are equal — the identity every daily rule dedupes on.
func ForumDayOf(instant time.Time, loc *time.Location) string {
	if loc == nil {
		loc = time.UTC
	}
	return instant.In(loc).Format(time.DateOnly)
}

// ParseForumDay parses a stored "2006-01-02" forum day back to midnight in
// the forum location. A malformed value yields the zero day (the caller
// treats it as "no recorded day" rather than guessing).
func ParseForumDay(day string, loc *time.Location) time.Time {
	if loc == nil {
		loc = time.UTC
	}
	t, err := time.ParseInLocation(time.DateOnly, day, loc)
	if err != nil {
		return time.Time{}
	}
	return t
}

// IsConsecutiveDay reports whether `day` is exactly the forum day after
// `prevDay`. Both must be valid forum days; an empty/invalid prev is never
// consecutive.
func IsConsecutiveDay(prevDay, day string, loc *time.Location) bool {
	prev := ParseForumDay(prevDay, loc)
	cur := ParseForumDay(day, loc)
	if prev.IsZero() || cur.IsZero() {
		return false
	}
	return cur.Equal(prev.AddDate(0, 0, 1))
}

// IsSameDay reports whether two stored forum days are the same day.
func IsSameDay(a, b string) bool {
	return a != "" && a == b
}

// NextStreakValue computes the streak after activity on `todayDay`, given
// the current streak length, the last active forum day and the allowed
// number of missed days (допустимый пропуск, §8):
//
//   - first ever activity            -> 1
//   - same day again                 -> unchanged
//   - next forum day                 -> +1
//   - gap of missed days (skipped
//     days strictly between) <= allowed -> +1 (the streak survives,
//     the missed days simply do not grow it)
//   - larger gap                      -> reset to 1
//
// Missed days are whole forum days with no activity; allowedMissedDays=0
// is the strict "every day" streak.
func NextStreakValue(current int, lastActiveDay, todayDay string, allowedMissedDays int, loc *time.Location) int {
	if todayDay == "" {
		return current
	}
	if lastActiveDay == "" || current < 1 {
		return 1
	}
	if lastActiveDay == todayDay {
		return current
	}
	last := ParseForumDay(lastActiveDay, loc)
	cur := ParseForumDay(todayDay, loc)
	if last.IsZero() || cur.IsZero() {
		return 1
	}
	gapDays := int(cur.Sub(last).Hours() / 24) // whole forum days between
	// DST-safe: the subtraction in absolute hours can be off by one
	// across a DST boundary; recompute via calendar difference.
	gapDays = forumDayDiff(last, cur)
	if gapDays < 1 {
		return 1
	}
	missed := gapDays - 1
	if missed <= allowedMissedDays {
		return current + 1
	}
	return 1
}

// forumDayDiff counts calendar days between two forum midnights,
// immune to DST hour shifts (a 23h or 25h day still counts once).
func forumDayDiff(from, to time.Time) int {
	// Normalise both to UTC dates of their local Y/M/D.
	fy, fm, fd := from.Date()
	ty, tm, td := to.Date()
	fUTC := time.Date(fy, fm, fd, 0, 0, 0, 0, time.UTC)
	tUTC := time.Date(ty, tm, td, 0, 0, 0, 0, time.UTC)
	return int(tUTC.Sub(fUTC).Hours() / 24)
}

// StreakMilestoneReached reports whether `day` completes a streak of
// exactly `milestone` days — i.e. the current length equals the milestone.
// A milestone of 0 disables the check. Admins configure awards like
// "7-day streak" as milestones; reaching 14 does not re-fire the 7 rule
// because the equality is exact (the rule engine also dedupes per
// (event, rule, user), so a repeat visit the same day cannot re-fire).
func StreakMilestoneReached(currentStreak, milestone int) bool {
	return milestone > 0 && currentStreak == milestone
}
