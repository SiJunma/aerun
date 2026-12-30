package pocketbase

import (
	"strings"
	"testing"
)

func TestInjectMetaTags(t *testing.T) {
	shell := `<html><head><meta name="robots" content="noindex, nofollow" />` +
		`<meta name="description" content="old" /><title>Aerun</title></head><body></body></html>`
	out := injectMetaTags(shell, `<meta name="description" content="new" />`+"\n")
	if strings.Contains(out, `content="old"`) {
		t.Fatal("old description must be replaced")
	}
	if !strings.Contains(out, `content="new"`) {
		t.Fatal("new description missing")
	}
	if !strings.Contains(out, "noindex") {
		t.Fatal("robots meta must stay untouched")
	}
	if strings.Index(out, `content="new"`) > strings.Index(out, "</head>") {
		t.Fatal("meta must land inside head")
	}
}
