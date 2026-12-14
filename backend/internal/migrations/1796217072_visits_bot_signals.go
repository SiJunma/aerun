// 1796217072_visits_bot_signals.go adds bot-identification signals to the
// `visits` collection, so the admin dashboard can tell a spoofed-Chrome
// crawler from a human guest instead of trusting the parsed browser alone:
//
//   - user_agent (Text, 512): the raw User-Agent header as received. The
//     parsed device/browser/os/is_bot columns keep the old behaviour, but
//     the raw string is what lets an admin re-classify a visit later and
//     debug why a row was (or was not) flagged as a bot.
//   - is_webdriver (Bool): navigator.webdriver from the frontend beacon —
//     true when the page runs under Selenium, Playwright, Puppeteer, or
//     another automation driver. Such browsers send an ordinary Chrome UA,
//     so the UA signature list alone cannot catch them; the handler marks
//     webdriver visits as bots.
package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applyVisitsBotSignals, revertVisitsBotSignals)
}

func applyVisitsBotSignals(app core.App) error {
	col, err := app.FindCollectionByNameOrId(visitsCollectionTable)
	if err != nil {
		return fmt.Errorf("visits: %w", err)
	}

	ensureField(col, &core.TextField{Name: "user_agent", Max: 512})
	ensureField(col, &core.BoolField{Name: "is_webdriver"})
	if err := app.Save(col); err != nil {
		return fmt.Errorf("visits bot signals fields: %w", err)
	}
	return nil
}

func revertVisitsBotSignals(app core.App) error {
	col, err := app.FindCollectionByNameOrId(visitsCollectionTable)
	if err != nil || col == nil {
		return nil
	}
	col.Fields.RemoveByName("user_agent")
	col.Fields.RemoveByName("is_webdriver")
	return app.Save(col)
}
