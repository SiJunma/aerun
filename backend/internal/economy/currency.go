package economy

import (
	"errors"
	"strconv"
	"strings"
	"unicode/utf8"
)

// The economy has exactly one currency in v1 (CONCEPT_ECONOMY.md §1), but
// every ledger row carries a currency_id so a second currency later does
// not require rewriting history. The id is a build constant until that day.
const CurrencyIDMain = "main"

// Amount bounds. Amounts are whole numbers only (§3): no kopecks, no
// rounding. The ceilings are build properties, not admin settings, so no
// configuration can mint an amount the ledger arithmetic cannot hold.
const (
	// MinAmount is the smallest movable sum. Zero and negatives are not
	// amounts — a ledger row with amount 0 says nothing and would only
	// pollute the journal.
	MinAmount = 1
	// HardMaxAmount caps any single movement. 999,999,999 keeps every
	// balance display within six digits for any realistic forum while
	// leaving huge headroom over the configured transfer limits.
	HardMaxAmount = 999_999_999
	// HardMaxBalance caps a wallet projection. The ledger is the truth;
	// this ceiling only stops a broken rule from projecting a balance
	// the UI could never render sanely.
	HardMaxBalance = 999_999_999_999
	// MaxReasonLen bounds the mandatory reason/comment on a ledger row.
	MaxReasonLen = 512
	// MaxCurrencyNameLen bounds one name form (e.g. "монета").
	MaxCurrencyNameLen = 32
	// MaxCurrencySymbolLen bounds the short symbol/code ("¤", "CR").
	MaxCurrencySymbolLen = 8
	// MaxIconEmojiLen bounds the emoji icon (a ZWJ sequence is long).
	MaxIconEmojiLen = 32
)

var (
	ErrAmountOutOfRange      = errors.New("amount must be a positive whole number within the allowed maximum")
	ErrAmountRequired        = errors.New("amount is required")
	ErrReasonRequired        = errors.New("a reason is required")
	ErrReasonTooLong         = errors.New("reason is too long")
	ErrCurrencyNameTooLong   = errors.New("currency name form is too long")
	ErrCurrencySymbolTooLong = errors.New("currency symbol is too long")
	ErrInsufficientFunds     = errors.New("insufficient funds")
	ErrNegativeBalance       = errors.New("balance would go below zero")
)

// CurrencyNames carries the configured display names of the one currency:
// three Russian forms (1 монета / 2 монеты / 5 монет) and two English
// forms (one/other), per CONCEPT_ECONOMY.md §3.
type CurrencyNames struct {
	RUOne   string `json:"ru_one"`
	RUfew   string `json:"ru_few"`
	RUMany  string `json:"ru_many"`
	ENOne   string `json:"en_one"`
	ENOther string `json:"en_other"`
}

// DefaultCurrencyNames is the seeded name set: a neutral "монета/coin" so
// an untouched forum reads sensibly in both languages before anyone opens
// the panel.
func DefaultCurrencyNames() CurrencyNames {
	return CurrencyNames{
		RUOne:   "монета",
		RUfew:   "монеты",
		RUMany:  "монет",
		ENOne:   "coin",
		ENOther: "coins",
	}
}

// Validate trims every form and enforces the per-form length ceiling.
// Empty forms are allowed here: the loader substitutes defaults for the
// missing ones, so a partially filled settings row still renders.
func (n CurrencyNames) Validate() (CurrencyNames, error) {
	out := CurrencyNames{
		RUOne:   strings.TrimSpace(n.RUOne),
		RUfew:   strings.TrimSpace(n.RUfew),
		RUMany:  strings.TrimSpace(n.RUMany),
		ENOne:   strings.TrimSpace(n.ENOne),
		ENOther: strings.TrimSpace(n.ENOther),
	}
	for _, form := range []string{out.RUOne, out.RUfew, out.RUMany, out.ENOne, out.ENOther} {
		if utf8.RuneCountInString(form) > MaxCurrencyNameLen || strings.ContainsAny(form, "\r\n") {
			return CurrencyNames{}, ErrCurrencyNameTooLong
		}
	}
	return out, nil
}

// withDefaults fills empty forms from the seeded defaults, so a settings
// row that only named one language still pluralises the other correctly.
func (n CurrencyNames) withDefaults() CurrencyNames {
	d := DefaultCurrencyNames()
	out := n
	if out.RUOne == "" {
		out.RUOne = d.RUOne
	}
	if out.RUfew == "" {
		out.RUfew = d.RUfew
	}
	if out.RUMany == "" {
		out.RUMany = d.RUMany
	}
	if out.ENOne == "" {
		out.ENOne = d.ENOne
	}
	if out.ENOther == "" {
		out.ENOther = d.ENOther
	}
	return out
}

// FormRU picks the Russian plural form for a whole amount using the
// standard one/few/many rule (CLDR plural categories for Russian):
//
//	1, 21, 31, ... (but not 11, 111)  -> one
//	2-4, 22-24, ... (but not 12-14)   -> few
//	everything else                    -> many
func (n CurrencyNames) FormRU(amount int) string {
	names := n.withDefaults()
	a := amount
	if a < 0 {
		a = -a
	}
	mod10 := a % 10
	mod100 := a % 100
	switch {
	case mod10 == 1 && mod100 != 11:
		return names.RUOne
	case mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14):
		return names.RUfew
	default:
		return names.RUMany
	}
}

// FormEN picks the English plural form: "one" for exactly 1, "other"
// otherwise (CLDR English cardinal rules).
func (n CurrencyNames) FormEN(amount int) string {
	names := n.withDefaults()
	if amount == 1 || amount == -1 {
		return names.ENOne
	}
	return names.ENOther
}

// Form returns the name form for the given language ("ru" or "en";
// anything else reads as English, matching the dictionary default).
func (n CurrencyNames) Form(amount int, lang string) string {
	if lang == "ru" {
		return n.FormRU(amount)
	}
	return n.FormEN(amount)
}

// FormatAmount renders "amount form" in the given language, e.g.
// "5 монет" / "5 coins" / "1 монета". This is the one place the forum
// composes a money label, so every surface (profile tile, post card,
// navbar, widget) pluralises identically.
func (n CurrencyNames) FormatAmount(amount int, lang string) string {
	return strconv.Itoa(amount) + " " + n.Form(amount, lang)
}

// ValidateAmount enforces the whole-number, positive, capped contract of a
// movement amount. The caller passes the raw requested sum; a zero or
// negative value is a validation error, never a silent clamp.
func ValidateAmount(amount int) error {
	if amount == 0 {
		return ErrAmountRequired
	}
	if amount < MinAmount || amount > HardMaxAmount {
		return ErrAmountOutOfRange
	}
	return nil
}

// ValidateReason enforces the mandatory, bounded reason of a ledger entry
// (§4: ручное начисление/списание требует причину). Returns the trimmed
// reason to store. A CRLF-bearing reason is refused: the reason lands in
// notification titles and CSV exports, where a newline is a second record.
func ValidateReason(reason string) (string, error) {
	trimmed := strings.TrimSpace(reason)
	if trimmed == "" {
		return "", ErrReasonRequired
	}
	return validateReasonText(trimmed)
}

// ValidateOptionalReason is ValidateReason for grants whose reason is
// optional (award grants, owner 2026-12-29): empty is fine, a present
// reason keeps the same bounds.
func ValidateOptionalReason(reason string) (string, error) {
	trimmed := strings.TrimSpace(reason)
	if trimmed == "" {
		return "", nil
	}
	return validateReasonText(trimmed)
}

// ValidateOptionalHTMLText bounds an optional multiline HTML text
// (award grant reason, owner 2026-12-29): newlines and markup are
// welcome, only the length is capped.
func ValidateOptionalHTMLText(text string, maxRunes int) (string, error) {
	trimmed := strings.TrimSpace(text)
	if utf8.RuneCountInString(trimmed) > maxRunes {
		return "", ErrReasonTooLong
	}
	return trimmed, nil
}

func validateReasonText(trimmed string) (string, error) {
	if strings.ContainsAny(trimmed, "\r\n") {
		return "", ErrReasonRequired
	}
	if utf8.RuneCountInString(trimmed) > MaxReasonLen {
		return "", ErrReasonTooLong
	}
	return trimmed, nil
}

// CanAfford reports whether `available` covers `amount` without going
// negative. It is the pure half of the double-spend invariant; the adapter
// calls it inside the same transaction that writes the ledger row (and
// holds), so two concurrent spenders cannot both pass.
func CanAfford(available, amount int) bool {
	return amount >= 0 && available >= amount
}

// ApplyDelta returns balance+delta or an error when the result would be
// negative (without force) or exceed the balance ceiling. Force is the
// admin override of §4: it permits a negative result and is the ONLY way
// one can arise; every caller that passes force=true must have required
// the explicit confirmation and audit trail already.
func ApplyDelta(balance, delta int, force bool) (int, error) {
	next := balance + delta
	if next < 0 && !force {
		return 0, ErrNegativeBalance
	}
	if next > HardMaxBalance {
		return 0, ErrAmountOutOfRange
	}
	return next, nil
}
