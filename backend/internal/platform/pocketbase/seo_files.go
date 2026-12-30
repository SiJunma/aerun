package pocketbase

import (
	"net/http"
	"strings"

	"github.com/pocketbase/pocketbase/core"
)

// Discoverability files (owner, 2026-12-30): /robots.txt and /llms.txt
// are served by the backend so they follow the admin settings
// (Settings -> Accessibility & SEO) instead of being static files.
// Caddy rewrites the two root paths here (backend/deploy/Caddyfile);
// the static public/robots.txt in dist is shadowed by that handle.

func robotsTxtBody(allowIndexing bool) string {
	if !allowIndexing {
		return "User-agent: *\nDisallow: /\n"
	}
	// Public reading surfaces stay crawlable; the admin panel, the API
	// and account-only areas never are, whatever the toggle says.
	return "User-agent: *\n" +
		"Allow: /\n" +
		"Disallow: /admin\n" +
		"Disallow: /api/\n" +
		"Disallow: /_\n" +
		"Disallow: /login\n" +
		"Disallow: /register\n" +
		"Disallow: /messages\n" +
		"Disallow: /notifications\n" +
		"Disallow: /drafts\n" +
		"Disallow: /subscriptions\n" +
		"Disallow: /search\n"
}

func getRobotsTxtHandler(e *core.RequestEvent) error {
	settings := loadForumSettings(e.App)
	e.Response.Header().Set("Content-Type", "text/plain; charset=utf-8")
	e.Response.Header().Set("Cache-Control", "no-cache")
	return e.String(http.StatusOK, robotsTxtBody(settings.SeoAllowIndexing))
}

// defaultLlmsTxt is the generated stub served while the admin has not
// uploaded their own llms.txt: H1 forum name, blockquote description,
// links to the main public sections (llmstxt.org shape).
func defaultLlmsTxt(app core.App, base string) string {
	settings := loadForumSettings(app)
	name := forumName(app, "")
	desc := strings.TrimSpace(settings.MetaDescriptionRu)
	if desc == "" {
		desc = settings.pwaDescription()
	}
	var b strings.Builder
	b.WriteString("# " + name + "\n\n")
	b.WriteString("> " + desc + "\n\n")
	b.WriteString("## Sections\n\n")
	b.WriteString("- [Home](" + base + "/): forum index with categories and latest topics\n")
	b.WriteString("- [Active topics](" + base + "/active-topics): recently active discussions\n")
	b.WriteString("- [Members](" + base + "/members): member list\n")
	b.WriteString("- [Search](" + base + "/search): search topics and posts\n")
	return b.String()
}

func requestBaseURL(e *core.RequestEvent) string {
	proto := strings.TrimSpace(e.Request.Header.Get("X-Forwarded-Proto"))
	if proto == "" {
		proto = "https"
	}
	host := strings.TrimSpace(e.Request.Host)
	if host == "" {
		return ""
	}
	return proto + "://" + host
}

func getLlmsTxtHandler(e *core.RequestEvent) error {
	settings := loadForumSettings(e.App)
	body := strings.TrimSpace(settings.LlmsTxt)
	if body == "" {
		body = strings.TrimSpace(defaultLlmsTxt(e.App, requestBaseURL(e)))
	}
	e.Response.Header().Set("Content-Type", "text/plain; charset=utf-8")
	e.Response.Header().Set("Cache-Control", "no-cache")
	return e.String(http.StatusOK, body+"\n")
}

// getAdminLlmsTxtHandler feeds the SEO tab: the stored content (empty
// when the generated stub is live) plus that stub, so the admin sees
// what is currently served before replacing it. Manage-forum only —
// the content is public at /llms.txt, but the editing surface is not.
func getAdminLlmsTxtHandler(e *core.RequestEvent) error {
	settings := loadForumSettings(e.App)
	return e.JSON(http.StatusOK, map[string]any{
		"content":    settings.LlmsTxt,
		"isDefault":  strings.TrimSpace(settings.LlmsTxt) == "",
		"default":    defaultLlmsTxt(e.App, requestBaseURL(e)),
		"request_id": requestIDFrom(e),
	})
}
