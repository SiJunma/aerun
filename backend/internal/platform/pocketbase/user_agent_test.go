package pocketbase

import "testing"

// TestParseUserAgent_BotDetection covers the UA signature list and the
// empty-UA rule: a real browser always sends a User-Agent on fetch/XHR,
// so an empty one on the telemetry beacon means a scripted client.
func TestParseUserAgent_BotDetection(t *testing.T) {
	cases := []struct {
		name  string
		ua    string
		isBot bool
	}{
		{
			name:  "normal desktop Chrome is human",
			ua:    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
			isBot: false,
		},
		{
			name:  "normal mobile Safari is human",
			ua:    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
			isBot: false,
		},
		{
			name:  "Googlebot is a bot",
			ua:    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
			isBot: true,
		},
		{
			name:  "Baiduspider is a bot",
			ua:    "Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)",
			isBot: true,
		},
		{
			name:  "ChatGPT-User has no bot/ token but is a bot",
			ua:    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot",
			isBot: true,
		},
		{
			name:  "Meta external agent has no bot/ token but is a bot",
			ua:    "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
			isBot: true,
		},
		{
			name:  "YandexImages has no bot/ token but is a bot",
			ua:    "Mozilla/5.0 (compatible; YandexImages/3.0; +http://yandex.com/bots)",
			isBot: true,
		},
		{
			name:  "old headless Chrome is a bot",
			ua:    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
			isBot: true,
		},
		{
			name:  "curl is a bot",
			ua:    "curl/8.5.0",
			isBot: true,
		},
		{
			name:  "empty UA is a bot",
			ua:    "",
			isBot: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			info := ParseUserAgent(tc.ua)
			if info.IsBot != tc.isBot {
				t.Fatalf("ParseUserAgent(%q).IsBot = %v, want %v", tc.ua, info.IsBot, tc.isBot)
			}
		})
	}
}
