package pocketbase

// Search query parsing (PLAN_SEARCH_PAGE_SPRINTS.md §1.3).
//
// The user-facing grammar is deliberately smaller than FTS5's: bare terms
// (implicit AND), AND / OR / NOT (case-insensitive), "quoted phrases" and a
// single trailing `*` prefix marker. Everything else FTS5 would choke on —
// stray quotes, colons, parentheses, NEAR, ^, +, bare minus — is either
// dropped or neutralized into a plain term, because a search box must never
// answer 500 for a typo. Terms shorter than 2 runes are dropped (plan
// §1.3.2): a one-letter term matches half the forum and costs a full scan.
//
// The output is a MATCH expression string bound as a parameter (never
// interpolated into SQL), plus the plain term list the hide/snippet layer
// re-checks text against — terms are what Zero Leakage and highlighting
// operate on, so they are extracted exactly once, here.

import (
	"strings"
	"unicode"
)

const minSearchTermRunes = 2

// searchToken is one lexical unit of the query grammar.
type searchToken struct {
	kind   string // "term", "phrase", "and", "or", "not"
	value  string // raw term/phrase text (phrase only); term carries the word
	prefix bool   // term was written with a trailing *
}

// tokenizeSearchQuery splits raw q into grammar tokens. It never errors:
// an unterminated quote consumes to end of input (the phrase is still
// usable), and operator words are recognized case-insensitively only as
// whole words.
func tokenizeSearchQuery(raw string) []searchToken {
	var tokens []searchToken
	i := 0
	runes := []rune(raw)
	for i < len(runes) {
		c := runes[i]
		switch {
		case unicode.IsSpace(c):
			i++
		case c == '"':
			j := i + 1
			var sb strings.Builder
			for j < len(runes) && runes[j] != '"' {
				sb.WriteRune(runes[j])
				j++
			}
			phrase := strings.TrimSpace(sb.String())
			if len([]rune(phrase)) >= minSearchTermRunes {
				tokens = append(tokens, searchToken{kind: "phrase", value: phrase})
			}
			if j < len(runes) {
				i = j + 1
			} else {
				i = j
			}
		default:
			j := i
			for j < len(runes) && !unicode.IsSpace(runes[j]) && runes[j] != '"' {
				j++
			}
			word := string(runes[i:j])
			i = j
			prefix := false
			cleaned := strings.TrimSuffix(word, "*")
			if cleaned != word {
				prefix = true
				word = cleaned
			}
			upper := strings.ToUpper(word)
			switch upper {
			case "AND":
				tokens = append(tokens, searchToken{kind: "and"})
			case "OR":
				tokens = append(tokens, searchToken{kind: "or"})
			case "NOT":
				tokens = append(tokens, searchToken{kind: "not"})
			default:
				// Neutralize FTS5-hostile punctuation inside the term:
				// colons (column filters), parens, ^ + - and angle
				// brackets become word separators; what remains is a
				// plain token. A term that reduces below the minimum
				// length is dropped entirely.
				word = sanitizeSearchTerm(word)
				if len([]rune(word)) >= minSearchTermRunes {
					tokens = append(tokens, searchToken{kind: "term", value: word, prefix: prefix})
				}
			}
		}
	}
	return tokens
}

// sanitizeSearchTerm strips characters that carry meaning in the FTS5
// query language out of a single user term. Quotes are doubled by the
// emitter instead; here we only remove structural characters so a term
// can never smuggle a column filter (`author_name:x`), a NEAR( or a
// group into the MATCH expression.
func sanitizeSearchTerm(word string) string {
	var sb strings.Builder
	for _, r := range word {
		switch {
		case r == ':' || r == '(' || r == ')' || r == '^' || r == '+' || r == '-' || r == '<' || r == '>' || r == '"' || r == '[' || r == ']' || r == '{' || r == '}' || r == '*':
			// separator: skip (does not join the surrounding letters)
		default:
			sb.WriteRune(r)
		}
	}
	return sb.String()
}

// quoteFtsString renders s as an FTS5 double-quoted string token: embedded
// quotes are doubled, which is FTS5's escape, so user text can never break
// out of the string and inject operators.
func quoteFtsString(s string) string {
	return `"` + strings.ReplaceAll(s, `"`, `""`) + `"`
}

// emitSearchMatch renders the token stream as an FTS5 MATCH expression with
// explicit operators between every operand, so SQLite's implicit-AND
// default never has to guess. Leading/trailing/dangling operators are
// dropped (a query of pure operators yields ""). Column scoping follows
// the plan: content-only and title-only wrap the whole expression in
// FTS5's column-filter syntax, which binds tighter than the boolean
// operators, exactly as intended.
func emitSearchMatch(tokens []searchToken, inScope string) string {
	var parts []string
	pendingOp := ""
	expectOperand := true
	for _, tk := range tokens {
		switch tk.kind {
		case "and":
			if !expectOperand {
				pendingOp = "AND"
				expectOperand = true
			}
		case "or":
			if !expectOperand {
				pendingOp = "OR"
				expectOperand = true
			}
		case "not":
			pendingOp = "NOT"
		default:
			operand := quoteFtsString(tk.value)
			if tk.prefix && tk.kind == "term" {
				operand += "*"
			}
			if len(parts) > 0 {
				op := pendingOp
				if op == "" {
					op = "AND"
				}
				parts = append(parts, op)
			} else if pendingOp == "NOT" {
				// A leading NOT has nothing to negate; FTS5 rejects a
				// bare NOT at the start, so the term stands alone.
			}
			parts = append(parts, operand)
			pendingOp = ""
			expectOperand = false
		}
	}
	if len(parts) == 0 {
		return ""
	}
	expr := strings.Join(parts, " ")
	switch inScope {
	case "content":
		return "{content} : " + expr
	case "title":
		return "{title} : " + expr
	default:
		return expr
	}
}

// searchTerms extracts the plain-text term list (phrases contribute their
// words) the hide/snippet layer matches on. Prefix markers are dropped —
// the layer matches by substring, so `маг*` still finds «магия».
func searchTerms(tokens []searchToken) []string {
	seen := map[string]bool{}
	var out []string
	add := func(w string) {
		w = strings.TrimSpace(w)
		if len([]rune(w)) < minSearchTermRunes {
			return
		}
		key := strings.ToLower(w)
		if seen[key] {
			return
		}
		seen[key] = true
		out = append(out, w)
	}
	for _, tk := range tokens {
		switch tk.kind {
		case "term":
			add(tk.value)
		case "phrase":
			for _, w := range strings.Fields(tk.value) {
				add(w)
			}
		}
	}
	return out
}

// buildSearchMatch is the handler-facing entry: raw q + scope → (MATCH
// expression, term list). An all-invalid query yields ("", nil), which the
// handler reads as "no keyword constraint".
func buildSearchMatch(q, inScope string) (string, []string) {
	tokens := tokenizeSearchQuery(q)
	return emitSearchMatch(tokens, inScope), searchTerms(tokens)
}
