package economy

import (
	"strings"
	"unicode/utf8"
)

// SignCount is THE definition of "post length in signs" for economy rules
// (CONCEPT_ECONOMY.md §8, decision §13 п.10): the length of the RAW post
// text after trim, quotes and BBCode counted, exactly as the reply form
// counts. The server counts runes (Unicode code points); the composer
// counts UTF-16 code units via JS String.length.
//
// The two disagree on characters outside the BMP (most emoji): JS counts
// a surrogate pair as 2, the rune count as 1. The brief requires this
// divergence to be closed by a test, not by pretending it away: the
// server-side rule is runes, the composer-visible number is JS length,
// and tests in this package pin both numbers for the known cases so a
// future change on either side fails loudly instead of silently moving
// a threshold. Forum admins set length thresholds knowing the server
// counts runes; a long quote deliberately passes a threshold (§8).
func SignCount(raw string) int {
	return utf8.RuneCountInString(strings.TrimSpace(raw))
}

// JSSignCount mirrors the composer's counter: the UTF-16 code-unit length
// of the trimmed string, which is what `text.trim().length` yields in the
// browser. It exists for tests and for preview computations that explain
// the composer's number; rules never apply on it.
func JSSignCount(raw string) int {
	trimmed := strings.TrimSpace(raw)
	n := 0
	for _, r := range trimmed {
		if r > 0xFFFF {
			n += 2
		} else {
			n++
		}
	}
	return n
}

// PerSignAmount computes the "база + за каждую 1000 знаков, потолок"
// reward shape (§8): base + floor(signs/1000)*perThousand, capped at
// ceiling (when ceiling > 0). A non-positive cap disables the ceiling.
// The result is never negative and never above the amount ceiling.
func PerSignAmount(signs, base, perThousand, ceiling int) int {
	if signs < 0 {
		signs = 0
	}
	amount := base
	if perThousand > 0 {
		amount += (signs / 1000) * perThousand
	}
	if ceiling > 0 && amount > ceiling {
		amount = ceiling
	}
	if amount < 0 {
		amount = 0
	}
	if amount > HardMaxAmount {
		amount = HardMaxAmount
	}
	return amount
}

// RangeAmount maps a unit value in [0,1) or a supplied roll into an
// inclusive [min,max] range amount. kept pure so the randomness source
// stays in the adapter (crypto/rand).
func RangeAmount(roll float64, min, max int) int {
	if max < min {
		min, max = max, min
	}
	if roll < 0 {
		roll = 0
	}
	if roll >= 1 {
		roll = 0.999999999
	}
	span := max - min + 1
	amount := min + int(roll*float64(span))
	if amount > max {
		amount = max
	}
	return amount
}
