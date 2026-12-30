package pocketbase

import (
	"html"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/pocketbase/pocketbase/core"
)

// getIndexHTMLHandler serves the built SPA shell (dist/index.html) with
// the admin-owned meta tags injected server-side, so crawlers and link
// previews see description/OG without executing JS. Caddy routes SPA
// fallback requests here (see backend/deploy/Caddyfile); static assets
// still come from disk. The dist location is AERUN_DIST_DIR or ../dist
// relative to the backend working directory (the deploy layout).
//
// The robots meta is owned here too: the shell's hardcoded noindex
// (index.html fallback, consistent with the default) is stripped and
// re-emitted from the seo_allow_indexing setting, so the admin toggle
// in Settings -> Accessibility & SEO overrides it both ways.
var metaTagPattern = regexp.MustCompile(`(?i)<meta[^>]+(?:name="(?:description|robots|twitter:[^"]+)"|property="og:[^"]+")[^>]*>`)

func metaTagsHTML(app core.App, lang string) string {
	settings := loadForumSettings(app)
	name := forumName(app, "")
	desc := strings.TrimSpace(settings.MetaDescriptionRu)
	if lang == "en" && strings.TrimSpace(settings.MetaDescriptionEn) != "" {
		desc = strings.TrimSpace(settings.MetaDescriptionEn)
	}
	if desc == "" {
		desc = settings.pwaDescription()
	}
	var b strings.Builder
	esc := html.EscapeString
	if settings.SeoAllowIndexing {
		b.WriteString(`<meta name="robots" content="index, follow" />` + "\n")
	} else {
		b.WriteString(`<meta name="robots" content="noindex, nofollow" />` + "\n")
	}
	b.WriteString(`<meta name="description" content="` + esc(desc) + `" />` + "\n")
	b.WriteString(`<meta property="og:type" content="website" />` + "\n")
	b.WriteString(`<meta property="og:site_name" content="` + esc(name) + `" />` + "\n")
	b.WriteString(`<meta property="og:title" content="` + esc(name) + `" />` + "\n")
	b.WriteString(`<meta property="og:description" content="` + esc(desc) + `" />` + "\n")
	if img := strings.TrimSpace(settings.MetaOgImageURL); img != "" {
		b.WriteString(`<meta property="og:image" content="` + esc(img) + `" />` + "\n")
		b.WriteString(`<meta name="twitter:card" content="summary_large_image" />` + "\n")
	} else {
		b.WriteString(`<meta name="twitter:card" content="summary" />` + "\n")
	}
	b.WriteString(`<meta name="twitter:title" content="` + esc(name) + `" />` + "\n")
	b.WriteString(`<meta name="twitter:description" content="` + esc(desc) + `" />` + "\n")
	return b.String()
}

func injectMetaTags(shell, tags string) string {
	shell = metaTagPattern.ReplaceAllString(shell, "")
	if i := strings.Index(shell, "</head>"); i >= 0 {
		return shell[:i] + tags + shell[i:]
	}
	return shell
}

func getIndexHTMLHandler(e *core.RequestEvent) error {
	dir := strings.TrimSpace(os.Getenv("AERUN_DIST_DIR"))
	if dir == "" {
		dir = filepath.Join("..", "dist")
	}
	raw, err := os.ReadFile(filepath.Join(dir, "index.html"))
	if err != nil {
		return e.String(http.StatusServiceUnavailable, "frontend build not found")
	}
	lang := "ru"
	if strings.HasPrefix(strings.ToLower(e.Request.Header.Get("Accept-Language")), "en") {
		lang = "en"
	}
	out := injectMetaTags(string(raw), metaTagsHTML(e.App, lang))
	e.Response.Header().Set("Content-Type", "text/html; charset=utf-8")
	e.Response.Header().Set("Cache-Control", "no-cache")
	return e.String(http.StatusOK, out)
}
