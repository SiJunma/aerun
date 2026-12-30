package pocketbase

import (
	"strings"
	"testing"
)

func TestInjectMetaTags(t *testing.T) {
	shell := `<html><head><meta name="robots" content="noindex, nofollow" />` +
		`<meta name="description" content="old" /><title>Aerun</title></head><body></body></html>`
	// Indexing allowed: the shell's hardcoded noindex is replaced.
	out := injectMetaTags(shell, `<meta name="robots" content="index, follow" />`+"\n"+
		`<meta name="description" content="new" />`+"\n")
	if strings.Contains(out, `content="old"`) {
		t.Fatal("old description must be replaced")
	}
	if !strings.Contains(out, `content="new"`) {
		t.Fatal("new description missing")
	}
	if strings.Contains(out, "noindex") {
		t.Fatal("hardcoded noindex must be overridden when indexing is allowed")
	}
	if !strings.Contains(out, `content="index, follow"`) {
		t.Fatal("injected robots meta missing")
	}
	if strings.Index(out, `content="new"`) > strings.Index(out, "</head>") {
		t.Fatal("meta must land inside head")
	}
	// Indexing off: exactly one robots meta, the noindex one.
	out = injectMetaTags(shell, `<meta name="robots" content="noindex, nofollow" />`+"\n")
	if strings.Count(out, `name="robots"`) != 1 {
		t.Fatal("robots meta must not duplicate")
	}
}

func TestRobotsTxtBody(t *testing.T) {
	closed := robotsTxtBody(false)
	if !strings.Contains(closed, "Disallow: /\n") || strings.Contains(closed, "Allow:") {
		t.Fatalf("noindex robots.txt must disallow everything, got:\n%s", closed)
	}
	open := robotsTxtBody(true)
	if !strings.Contains(open, "Allow: /\n") {
		t.Fatalf("indexing robots.txt must allow public paths, got:\n%s", open)
	}
	for _, path := range []string{"/admin", "/api/", "/messages"} {
		if !strings.Contains(open, "Disallow: "+path) {
			t.Fatalf("indexing robots.txt must still disallow %s, got:\n%s", path, open)
		}
	}
}
