package forum

import (
	"regexp"
	"strconv"
	"strings"
)

var hideTagTokenPattern = regexp.MustCompile(`(?i)\[(\/?)(hide|hide_secured|code)(?:([\s=][^\]]*))?\]`)

// ParseHideParams extracts the positional (`default`) and `nick` parameters
// from the raw attribute suffix of a `[hide...]` or `[hide_secured...]` tag.
// It mirrors the quote-aware split of `src/utils/bbcodeParams.js`.
func ParseHideParams(raw string) (defaultVal string, nick string) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", ""
	}
	if strings.HasPrefix(trimmed, "=") {
		trimmed = strings.TrimSpace(trimmed[1:])
	}
	if trimmed == "" {
		return "", ""
	}
	if !strings.Contains(trimmed, "=") {
		return stripQuotes(trimmed), ""
	}

	parts := splitTagParams(trimmed)
	for _, p := range parts {
		part := strings.TrimSpace(p)
		if part == "" {
			continue
		}
		if idx := indexParamEquals(part); idx > 0 {
			key := strings.ToLower(strings.TrimSpace(part[:idx]))
			val := stripQuotes(strings.TrimSpace(part[idx+1:]))
			if key == "nick" {
				nick = val
			}
		} else if defaultVal == "" {
			defaultVal = stripQuotes(part)
		}
	}
	return defaultVal, nick
}

func stripQuotes(val string) string {
	if len(val) >= 2 && ((val[0] == '"' && val[len(val)-1] == '"') || (val[0] == '\'' && val[len(val)-1] == '\'')) {
		return val[1 : len(val)-1]
	}
	return val
}

func indexParamEquals(part string) int {
	if len(part) == 0 {
		return -1
	}
	first := part[0]
	if !((first >= 'A' && first <= 'Z') || (first >= 'a' && first <= 'z')) {
		return -1
	}
	for i := 1; i < len(part); i++ {
		c := part[i]
		if c == '=' {
			return i
		}
		if (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-' {
			continue
		}
		if c == ' ' || c == '\t' {
			rest := strings.TrimLeft(part[i:], " \t")
			if strings.HasPrefix(rest, "=") {
				return i + (len(part[i:]) - len(rest))
			}
			return -1
		}
		return -1
	}
	return -1
}

func splitTagParams(raw string) []string {
	var parts []string
	var cur strings.Builder
	inQuotes := false
	for i := 0; i < len(raw); i++ {
		ch := raw[i]
		if ch == '"' {
			inQuotes = !inQuotes
			cur.WriteByte(ch)
			continue
		}
		if !inQuotes && (ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r') {
			rest := strings.TrimLeft(raw[i+1:], " \t\n\r")
			if indexParamEquals(rest) > 0 {
				if cur.Len() > 0 {
					parts = append(parts, cur.String())
					cur.Reset()
				}
				for i+1 < len(raw) && (raw[i+1] == ' ' || raw[i+1] == '\t' || raw[i+1] == '\n' || raw[i+1] == '\r') {
					i++
				}
				continue
			}
		}
		cur.WriteByte(ch)
	}
	if cur.Len() > 0 {
		parts = append(parts, cur.String())
	}
	return parts
}

// ParseHideAddresseeUIDs parses `@uid1,@uid2` from the positional hide parameter.
func ParseHideAddresseeUIDs(defaultVal string) []string {
	trimmed := strings.TrimSpace(defaultVal)
	if !strings.HasPrefix(trimmed, "@") {
		return nil
	}
	chunks := strings.Split(trimmed, ",")
	out := make([]string, 0, len(chunks))
	seen := make(map[string]bool, len(chunks))
	for _, chunk := range chunks {
		uid := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(chunk), "@"))
		if uid == "" || seen[uid] {
			continue
		}
		seen[uid] = true
		out = append(out, uid)
	}
	return out
}

// ExtractHideAddresseeUIDs returns the distinct UIDs addressed across all
// `[hide=@uid1,@uid2]` tags in content (ignoring tags inside `[code]`).
func ExtractHideAddresseeUIDs(content string) []string {
	if !strings.Contains(strings.ToLower(content), "[hide") {
		return nil
	}
	var out []string
	seen := map[string]bool{}
	codeDepth := 0
	for _, loc := range hideTagTokenPattern.FindAllStringSubmatchIndex(content, -1) {
		isClosing := loc[2] != -1 && loc[3] > loc[2]
		tagName := strings.ToLower(content[loc[4]:loc[5]])
		if tagName == "code" {
			if isClosing {
				if codeDepth > 0 {
					codeDepth--
				}
			} else {
				codeDepth++
			}
			continue
		}
		if codeDepth > 0 || isClosing || tagName != "hide" {
			continue
		}
		rawSuffix := ""
		if loc[6] != -1 && loc[7] != -1 {
			rawSuffix = content[loc[6]:loc[7]]
		}
		defVal, _ := ParseHideParams(rawSuffix)
		for _, uid := range ParseHideAddresseeUIDs(defVal) {
			if !seen[uid] {
				seen[uid] = true
				out = append(out, uid)
			}
		}
	}
	return out
}

func isHideBlockVisible(tagName, rawSuffix, viewerID, authorID string, viewerPostCount int, canBypass bool) bool {
	if tagName == "hide_secured" {
		return false
	}
	if canBypass || (viewerID != "" && viewerID == authorID) {
		return true
	}
	defVal, _ := ParseHideParams(rawSuffix)
	if defVal == "" || strings.EqualFold(defVal, "hidden") {
		return false
	}
	if strings.HasPrefix(defVal, "@") {
		if viewerID == "" {
			return false
		}
		for _, uid := range ParseHideAddresseeUIDs(defVal) {
			if uid == viewerID {
				return true
			}
		}
		return false
	}
	threshold, err := strconv.Atoi(defVal)
	if err != nil {
		// Mirrors BBCode.jsx fallback for malformed non-numeric threshold.
		return true
	}
	return viewerPostCount >= threshold
}

type hideStackFrame struct {
	tagName   string
	rawSuffix string
	visible   bool
}

// RedactHides replaces any `[hide ...]` or `[hide_secured ...]` block that the
// current reader is not permitted to see with `[hide_secured...][/hide_secured]`,
// stripping the protected body before the post leaves the server.
func RedactHides(content, viewerID, authorID string, viewerPostCount int, canBypass bool) string {
	if !strings.Contains(strings.ToLower(content), "[hide") {
		return content
	}

	matches := hideTagTokenPattern.FindAllStringSubmatchIndex(content, -1)
	if len(matches) == 0 {
		return content
	}

	var out strings.Builder
	out.Grow(len(content))

	var stack []hideStackFrame
	redactedDepth := 0
	redactedSuffix := ""
	codeDepth := 0
	lastIdx := 0

	emitPlain := func(s string) {
		if redactedDepth == 0 {
			out.WriteString(s)
		}
	}

	for _, loc := range matches {
		start, end := loc[0], loc[1]
		emitPlain(content[lastIdx:start])
		lastIdx = end

		isClosing := loc[2] != -1 && loc[3] > loc[2]
		tagName := strings.ToLower(content[loc[4]:loc[5]])
		rawSuffix := ""
		if loc[6] != -1 && loc[7] != -1 {
			rawSuffix = content[loc[6]:loc[7]]
		}

		if tagName == "code" {
			if isClosing {
				if codeDepth > 0 {
					codeDepth--
				}
			} else {
				codeDepth++
			}
			emitPlain(content[start:end])
			continue
		}

		if codeDepth > 0 {
			emitPlain(content[start:end])
			continue
		}

		if !isClosing {
			visible := isHideBlockVisible(tagName, rawSuffix, viewerID, authorID, viewerPostCount, canBypass)
			stack = append(stack, hideStackFrame{
				tagName:   tagName,
				rawSuffix: rawSuffix,
				visible:   visible,
			})
			if redactedDepth > 0 {
				redactedDepth++
			} else if !visible {
				redactedDepth = 1
				redactedSuffix = rawSuffix
			} else {
				out.WriteString(content[start:end])
			}
			continue
		}

		// Closing tag: match nearest frame with same tag name.
		matchIdx := -1
		for i := len(stack) - 1; i >= 0; i-- {
			if stack[i].tagName == tagName {
				matchIdx = i
				break
			}
		}
		if matchIdx == -1 {
			emitPlain(content[start:end])
			continue
		}

		// Pop frames down to matchIdx (inclusive).
		for i := len(stack) - 1; i >= matchIdx; i-- {
			frame := stack[i]
			stack = stack[:i]
			if redactedDepth > 0 {
				redactedDepth--
				if redactedDepth == 0 {
					out.WriteString("[hide_secured")
					out.WriteString(redactedSuffix)
					out.WriteString("][/hide_secured]")
					redactedSuffix = ""
				}
			} else if i == matchIdx {
				out.WriteString(content[start:end])
			} else if frame.visible {
				out.WriteString("[/")
				out.WriteString(frame.tagName)
				out.WriteByte(']')
			}
		}
	}

	emitPlain(content[lastIdx:])

	// Any unclosed hidden block reaches EOF and must be redacted.
	if redactedDepth > 0 {
		out.WriteString("[hide_secured")
		out.WriteString(redactedSuffix)
		out.WriteString("][/hide_secured]")
	}

	return out.String()
}
