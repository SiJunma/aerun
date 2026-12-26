package pocketbase

import "testing"

func TestSearchHighlightEscapesTitleAndSnippet(t *testing.T) {
	const raw = `<b>Свет & тень</b>`
	for _, tc := range []struct {
		terms []string
		want  string
	}{
		{nil, `&lt;b&gt;Свет &amp; тень&lt;/b&gt;`},
		{[]string{"свет &"}, `&lt;b&gt;<mark class="search-highlight">Свет &amp;</mark> тень&lt;/b&gt;`},
		{[]string{"тень"}, `&lt;b&gt;Свет &amp; <mark class="search-highlight">тень</mark>&lt;/b&gt;`},
	} {
		for name, render := range map[string]func(string, []string) string{
			"title": highlightSearchTerms, "snippet": generateSearchSnippet,
		} {
			if got := render(raw, tc.terms); got != tc.want {
				t.Errorf("%s: got %q, want %q", name, got, tc.want)
			}
		}
	}
}
