package economy

import (
	"testing"
	"time"
)

func TestCurrencyFormsRU(t *testing.T) {
	names := CurrencyNames{RUOne: "монета", RUfew: "монеты", RUMany: "монет", ENOne: "coin", ENOther: "coins"}
	cases := []struct {
		amount int
		want   string
	}{
		{0, "монет"}, {1, "монета"}, {2, "монеты"}, {3, "монеты"}, {4, "монеты"},
		{5, "монет"}, {11, "монет"}, {12, "монет"}, {14, "монет"}, {21, "монета"},
		{22, "монеты"}, {25, "монет"}, {101, "монета"}, {111, "монет"}, {112, "монет"},
		{121, "монета"}, {122, "монеты"}, {1001, "монета"}, {-1, "монета"}, {-5, "монет"},
	}
	for _, c := range cases {
		if got := names.FormRU(c.amount); got != c.want {
			t.Errorf("FormRU(%d) = %q, want %q", c.amount, got, c.want)
		}
	}
}

func TestCurrencyFormsEN(t *testing.T) {
	names := CurrencyNames{ENOne: "coin", ENOther: "coins"}
	cases := []struct {
		amount int
		want   string
	}{
		{0, "coins"}, {1, "coin"}, {2, "coins"}, {-1, "coin"}, {100, "coins"},
	}
	for _, c := range cases {
		if got := names.FormEN(c.amount); got != c.want {
			t.Errorf("FormEN(%d) = %q, want %q", c.amount, got, c.want)
		}
	}
}

func TestCurrencyFormDefaults(t *testing.T) {
	var empty CurrencyNames
	if got := empty.FormRU(5); got != "монет" {
		t.Errorf("empty RU many = %q, want монет", got)
	}
	if got := empty.FormEN(1); got != "coin" {
		t.Errorf("empty EN one = %q, want coin", got)
	}
	if got := empty.FormatAmount(2, "ru"); got != "2 монеты" {
		t.Errorf("FormatAmount(2, ru) = %q, want %q", got, "2 монеты")
	}
	if got := empty.FormatAmount(1, "en"); got != "1 coin" {
		t.Errorf("FormatAmount(1, en) = %q, want %q", got, "1 coin")
	}
}

func TestValidateAmountAndReason(t *testing.T) {
	if err := ValidateAmount(0); err == nil {
		t.Error("ValidateAmount(0) must fail")
	}
	if err := ValidateAmount(-5); err == nil {
		t.Error("ValidateAmount(-5) must fail")
	}
	if err := ValidateAmount(HardMaxAmount + 1); err == nil {
		t.Error("ValidateAmount(over ceiling) must fail")
	}
	if err := ValidateAmount(1); err != nil {
		t.Errorf("ValidateAmount(1) = %v, want nil", err)
	}
	if _, err := ValidateReason("  "); err == nil {
		t.Error("empty reason must fail")
	}
	if _, err := ValidateReason("привет\nмир"); err == nil {
		t.Error("CRLF reason must fail")
	}
	r, err := ValidateReason("  награда за ивент  ")
	if err != nil || r != "награда за ивент" {
		t.Errorf("trimmed reason = %q err=%v", r, err)
	}
}

func TestApplyDeltaForce(t *testing.T) {
	if _, err := ApplyDelta(10, -50, false); err == nil {
		t.Error("negative without force must fail")
	}
	if got, err := ApplyDelta(10, -50, true); err != nil || got != -40 {
		t.Errorf("force apply = %d err=%v, want -40 nil", got, err)
	}
	if got, err := ApplyDelta(10, 5, false); err != nil || got != 15 {
		t.Errorf("apply = %d err=%v, want 15 nil", got, err)
	}
}

func TestSignCountVsJS(t *testing.T) {
	// The pinned divergence: BMP text counts identically; astral emoji
	// count 1 rune vs 2 UTF-16 units (see signs.go).
	cases := []struct {
		text    string
		runes   int
		jsUnits int
	}{
		{"", 0, 0},
		{"  hello  ", 5, 5},
		{"Привет, мир!", 12, 12},
		{"😀", 1, 2},
		{"a😀b", 3, 4},
		{"👨‍👩‍👧", 5, 8},
		{"[quote]длинный текст[/quote]", 28, 28},
	}
	for _, c := range cases {
		if got := SignCount(c.text); got != c.runes {
			t.Errorf("SignCount(%q) = %d, want %d", c.text, got, c.runes)
		}
		if got := JSSignCount(c.text); got != c.jsUnits {
			t.Errorf("JSSignCount(%q) = %d, want %d", c.text, got, c.jsUnits)
		}
	}
}

func TestPerSignAmount(t *testing.T) {
	if got := PerSignAmount(500, 10, 5, 0); got != 10 {
		t.Errorf("PerSignAmount(500) = %d, want 10", got)
	}
	if got := PerSignAmount(2500, 10, 5, 0); got != 20 {
		t.Errorf("PerSignAmount(2500) = %d, want 20", got)
	}
	if got := PerSignAmount(999_000, 10, 5, 100); got != 100 {
		t.Errorf("PerSignAmount ceiling = %d, want 100", got)
	}
	if got := PerSignAmount(-5, 10, 5, 0); got != 10 {
		t.Errorf("PerSignAmount negative signs = %d, want 10", got)
	}
}

func TestForumDayAndStreak(t *testing.T) {
	loc, err := time.LoadLocation("America/Toronto")
	if err != nil {
		loc = time.UTC
	}
	// 2026-01-10 02:00 UTC is 2026-01-09 21:00 in Toronto (EST, UTC-5):
	// the forum day is the 9th, not the 10th.
	instant := time.Date(2026, 1, 10, 2, 0, 0, 0, time.UTC)
	if got := ForumDayOf(instant, loc); got != "2026-01-09" {
		t.Errorf("ForumDayOf = %s, want 2026-01-09", got)
	}
	if !IsConsecutiveDay("2026-01-31", "2026-02-01", loc) {
		t.Error("Jan31->Feb01 must be consecutive")
	}
	if IsConsecutiveDay("2026-01-31", "2026-02-02", loc) {
		t.Error("Jan31->Feb02 must not be consecutive")
	}
	if got := NextStreakValue(0, "", "2026-02-01", 0, loc); got != 1 {
		t.Errorf("first streak = %d, want 1", got)
	}
	if got := NextStreakValue(3, "2026-02-01", "2026-02-01", 0, loc); got != 3 {
		t.Errorf("same-day streak = %d, want 3", got)
	}
	if got := NextStreakValue(3, "2026-02-01", "2026-02-02", 0, loc); got != 4 {
		t.Errorf("next-day streak = %d, want 4", got)
	}
	if got := NextStreakValue(3, "2026-02-01", "2026-02-03", 0, loc); got != 1 {
		t.Errorf("strict gap streak = %d, want 1", got)
	}
	if got := NextStreakValue(3, "2026-02-01", "2026-02-03", 1, loc); got != 4 {
		t.Errorf("one-missed-allowed streak = %d, want 4", got)
	}
	if got := NextStreakValue(3, "2026-02-01", "2026-02-04", 1, loc); got != 1 {
		t.Errorf("two-missed streak = %d, want 1", got)
	}
	// DST spring-forward in Toronto: 2026-03-08 02:00 -> 03:00. The
	// calendar diff must still count one day.
	if got := NextStreakValue(5, "2026-03-07", "2026-03-08", 0, loc); got != 6 {
		t.Errorf("DST streak = %d, want 6", got)
	}
	if !StreakMilestoneReached(7, 7) || StreakMilestoneReached(8, 7) {
		t.Error("milestone check wrong")
	}
}

func TestCanViewBalance(t *testing.T) {
	guest := Reader{}
	member := Reader{Authenticated: true}
	owner := Reader{Authenticated: true, IsOwner: true}
	staff := Reader{Authenticated: true, IsStaff: true}
	if !CanViewBalance(BalanceVisibilityAll, guest) {
		t.Error("all must allow guest")
	}
	if CanViewBalance(BalanceVisibilityMembers, guest) {
		t.Error("members must hide from guest")
	}
	if !CanViewBalance(BalanceVisibilityMembers, member) {
		t.Error("members must allow member")
	}
	if CanViewBalance(BalanceVisibilityOwnerStaff, member) {
		t.Error("owner_staff must hide from plain member")
	}
	if !CanViewBalance(BalanceVisibilityOwnerStaff, owner) {
		t.Error("owner_staff must allow owner")
	}
	if !CanViewBalance(BalanceVisibilityOwnerStaff, staff) {
		t.Error("owner_staff must allow staff")
	}
	if CanViewBalance("", guest) {
		t.Error("unknown mode must degrade to members (hide from guest)")
	}
}
