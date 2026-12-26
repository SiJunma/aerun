package pocketbase

// Snippet generation for search results (PLAN_SEARCH_PAGE_SPRINTS.md
// Sprint 2 §2.3).
//
// A snippet is cut ONLY from text the viewer may see — the caller passes
// sanitizeContentForViewer's output — so hidden [hide] bodies can never
// leak through a window that happens to straddle a block. Heavy BBCode
// ([quote], [img], [spoiler], [roll], [dice], [table], [code]) is stripped
// first: it renders nothing readable in a one-line preview and a [quote]
// body would otherwise smuggle someone else's words into the preview.
//
// Highlighting wraps every query-term occurrence in
// <mark class="search-highlight">…</mark> (longest term first, so a phrase
// term wins over its own words). Overlapping/nested marks are prevented by
// scanning left to right and never re-entering emitted markup.

import (
	"html"
	"regexp"
	"slices"
	"strings"
)

const (
	searchSnippetMaxRunes = 280
	searchSnippetWindow   = 140
)

// heavyBBCodePatterns matches one paired heavy tag and its body, inner
// first. Go's RE2 has no back-references, so each tag gets its own pattern;
// the strip loop applies them until stable so nesting collapses from the
// inside out.
var heavyBBCodePatterns = []*regexp.Regexp{
	regexp.MustCompile(`(?is)\[quote(?:=[^\]]*)?\].*?\[/quote\]`),
	regexp.MustCompile(`(?is)\[img(?:=[^\]]*)?\].*?\[/img\]`),
	regexp.MustCompile(`(?is)\[spoiler(?:=[^\]]*)?\].*?\[/spoiler\]`),
	regexp.MustCompile(`(?is)\[roll(?:=[^\]]*)?\].*?\[/roll\]`),
	regexp.MustCompile(`(?is)\[dice(?:=[^\]]*)?\].*?\[/dice\]`),
	regexp.MustCompile(`(?is)\[table(?:=[^\]]*)?\].*?\[/table\]`),
	regexp.MustCompile(`(?is)\[code(?:=[^\]]*)?\].*?\[/code\]`),
	// Lone heavy tags left behind by an unclosed block.
	regexp.MustCompile(`(?i)\[(quote|img|spoiler|roll|dice|table|code)(?:=[^\]]*)?\]`),
	regexp.MustCompile(`(?i)\[/(quote|img|spoiler|roll|dice|table|code)\]`),
}

// stripHeavyBBCode removes heavy BBCode blocks (and lone heavy tags),
// collapsing the leftover whitespace. The text is already hide-sanitized;
// this pass only shapes the preview.
func stripHeavyBBCode(s string) string {
	prev := s
	for i := 0; i < 8; i++ {
		next := prev
		for _, p := range heavyBBCodePatterns {
			next = p.ReplaceAllString(next, " ")
		}
		if next == prev {
			break
		}
		prev = next
	}
	return collapseWhitespace(prev)
}

func collapseWhitespace(s string) string {
	var sb strings.Builder
	lastSpace := true // also trims the leading edge
	for _, r := range s {
		if r == ' ' || r == '\t' || r == '\n' || r == '\r' {
			if !lastSpace {
				sb.WriteRune(' ')
				lastSpace = true
			}
			continue
		}
		sb.WriteRune(r)
		lastSpace = false
	}
	return strings.TrimSpace(sb.String())
}

// findTermWindow returns the rune window [start,end) in text runes that
// best centres on a query-term occurrence. With no terms or no occurrence
// it returns the head window.
func findTermWindow(runes []rune, terms []string) (int, int) {
	lower := strings.ToLower(string(runes))
	best := -1
	for _, term := range terms {
		if idx := strings.Index(lower, strings.ToLower(term)); idx >= 0 {
			// idx is a BYTE offset in the lowered string; convert to a
			// rune offset by counting runes before it.
			runeIdx := len([]rune(lower[:idx]))
			if best == -1 || runeIdx < best {
				best = runeIdx
			}
		}
	}
	if best == -1 {
		end := len(runes)
		if end > searchSnippetMaxRunes {
			end = searchSnippetMaxRunes
		}
		return 0, end
	}
	start := best - searchSnippetWindow
	if start < 0 {
		start = 0
	}
	end := start + searchSnippetMaxRunes
	if end > len(runes) {
		end = len(runes)
		start = end - searchSnippetMaxRunes
		if start < 0 {
			start = 0
		}
	}
	// Snap edges to word boundaries where possible.
	for start > 0 && start < len(runes) && !isWordBoundary(runes[start-1]) && !isWordBoundary(runes[start]) {
		start++
	}
	for end < len(runes) && !isWordBoundary(runes[end-1]) && !isWordBoundary(runes[end]) {
		end--
	}
	return start, end
}

func isWordBoundary(r rune) bool {
	return r == ' ' || r == '\t' || r == '\n' || r == ',' || r == '.' || r == '!' || r == '?' || r == ';' || r == ':' || r == '—' || r == '-'
}

// highlightSearchTerms wraps every query-term occurrence in
// <mark class="search-highlight">…</mark>. Longest terms win; the scan
// never re-enters emitted markup, so marks cannot nest.
func highlightSearchTerms(text string, terms []string) string {
	if len(terms) == 0 || text == "" {
		return html.EscapeString(text)
	}
	// Longest first so «магия огня» beats «магия» at the same position.
	sorted := append([]string(nil), terms...)
	for i := 0; i < len(sorted); i++ {
		for j := i + 1; j < len(sorted); j++ {
			if len([]rune(sorted[j])) > len([]rune(sorted[i])) {
				sorted[i], sorted[j] = sorted[j], sorted[i]
			}
		}
	}
	lowerTerms := make([][]rune, len(sorted))
	for i, t := range sorted {
		lowerTerms[i] = []rune(strings.ToLower(t))
	}
	// Match before escaping. Case conversion may change the UTF-8 byte width.
	raw, lower := []rune(text), []rune(strings.ToLower(text))
	var sb strings.Builder
	start := 0
	for pos := 0; pos < len(raw); {
		matchedLen := 0
		for _, lt := range lowerTerms {
			if len(lt) > 0 && len(lt) <= len(lower)-pos && slices.Equal(lower[pos:pos+len(lt)], lt) {
				matchedLen = len(lt)
				break
			}
		}
		if matchedLen == 0 {
			pos++
			continue
		}
		sb.WriteString(html.EscapeString(string(raw[start:pos])))
		sb.WriteString(`<mark class="search-highlight">`)
		sb.WriteString(html.EscapeString(string(raw[pos : pos+matchedLen])))
		sb.WriteString(`</mark>`)
		pos += matchedLen
		start = pos
	}
	sb.WriteString(html.EscapeString(string(raw[start:])))
	return sb.String()
}

// generateSearchSnippet cuts the preview window out of ALREADY-SANITIZED
// content and highlights the query terms inside it. Ellipsis markers are
// added only where the window actually cut the text.
func generateSearchSnippet(sanitizedContent string, terms []string) string {
	clean := stripHeavyBBCode(sanitizedContent)
	if clean == "" {
		return ""
	}
	runes := []rune(clean)
	start, end := findTermWindow(runes, terms)
	window := string(runes[start:end])
	if start > 0 {
		window = "… " + window
	}
	if end < len(runes) {
		window = window + " …"
	}
	return highlightSearchTerms(window, terms)
}
