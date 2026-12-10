package pocketbase

import (
	"net/http"
	"strings"

	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// Server-side admission gate (PLAN_Gate_Pages_Whitelist_Leak, Sprint 1).
//
// `whitelistMode` used to be a client flag plus page redirects: the server
// could not tell a guest BEHIND the white wall from a guest on an open forum,
// so every public read answered the same who-ever-asked. This file is the
// one place that answers "may this caller see the forum at all", and the
// route table binds it (requireAdmitted) to every public read of forum data.
// Handlers stay permission-shaped; admission is orthogonal to permission —
// a pending member is ADMITTED to read when the wall is off and still holds
// almost no permissions (NarrowForStatus), which is exactly the spectator
// model the plan fixes.
//
// The rule, in priority order:
//
//   - banned (and deleted) accounts are never admitted, in either mode;
//   - maintenance closes the forum to every signed-in account without
//     ADMIN_ACCESS, regardless of the whitelist — admins always pass.
//     A GUEST is the one exception the owner ruled in 2026-12-10:
//     maintenance without the white wall leaves the PUBLIC part of the
//     forum readable by guests (spectating a maintenance forum is the
//     point of the banner), while a signed-in non-admin is still refused
//     (and evicted client-side with the maintenance modal). Behind the
//     wall maintenance closes guests out like everything else;
//   - with the whitelist off, everyone else is admitted (guests are the
//     spectator audience the open forum already serves);
//   - with the whitelist on, only an authenticated ACTIVE account passes:
//     a guest has no account, a pending one must first verify its mail and
//     be approved (or auto-promoted when approval is off — the activation
//     hook owns that transition, admission only reads the result).
//
// `verified` is deliberately NOT an admission criterion for reading: it
// gates writing (CanPostGlobally, requireVerified), never spectating.

// isAdmitted reports whether acc may read forum data under settings.
func isAdmitted(acc AccessContext, settings forumSettings) bool {
	if acc.Role == auth.RoleGuest {
		// An unauthenticated caller: admitted to an open forum, and —
		// owner ruling 2026-12-10 — to the public part during maintenance
		// as long as the white wall is OFF. Signed-in non-admins stay
		// refused during maintenance; only the guest spectates.
		return !settings.WhitelistMode
	}
	if acc.Status == auth.StatusBanned || acc.Status == auth.StatusDeleted {
		return false
	}
	if settings.MaintenanceMode {
		return auth.Has(acc.Permissions, auth.PermAdminAccess)
	}
	if !settings.WhitelistMode {
		return true
	}
	return acc.Status == auth.StatusActive
}

// gateClosedError is the single refusal shape for a caller behind the wall.
// The code rides in the error data map (`gate_closed: true`) next to the
// contract's `kind`, so the client can tell "the wall is up" apart from an
// empty forum — an empty 200 would render as a broken, empty forum instead
// of the login page (plan Sprint 1 step 2).
func gateClosedError() error {
	apiErr := newContractError(http.StatusForbidden, errKindForbidden,
		"this forum is closed to you right now; sign in or wait for an administrator", nil)
	apiErr.Data["gate_closed"] = true
	return apiErr
}

// requireAdmitted is the route middleware form of isAdmitted. It is bound
// per-route in registerRoutes (never as a group middleware: /health, /gate,
// /me and the auth commands must stay reachable from behind the wall).
func requireAdmitted(e *core.RequestEvent) error {
	if !isAdmitted(AccessFrom(e), loadForumSettings(e.App)) {
		return gateClosedError()
	}
	return e.Next()
}

// gateAuthProviders lists the enabled sign-in providers for the gate pages'
// buttons (Sprint 7): every enabled+configured catalog entry, in catalog
// order. Only board-safe fields travel: id + display name (+ the Telegram
// bot username the widget needs). No client ids, no secrets, no bot token.
// A forum configured before Sprint 7 (legacy Google columns only) still
// lists Google — the same fallback configureOAuth2 reconciles from.
func gateAuthProviders(app core.App) []map[string]any {
	providers := []map[string]any{}
	stored, rec, _ := loadStoredProviders(app)
	botToken, botUsername := telegramCredentials(rec)

	if len(stored) == 0 {
		if rec != nil && rec.GetString("google_client_id") != "" && rec.GetString("google_client_secret") != "" {
			providers = append(providers, map[string]any{"id": "google", "name": "Google"})
		}
		return providers
	}

	for _, entry := range providerCatalog {
		p, ok := stored[entry.ID]
		if !ok || !p.Enabled {
			continue
		}
		if entry.Kind == providerKindTelegram {
			if botToken != "" && botUsername != "" {
				providers = append(providers, map[string]any{
					"id":          telegramProviderID,
					"name":        "Telegram",
					"botUsername": botUsername,
				})
			}
			continue
		}
		if !p.configured() {
			continue
		}
		name := entry.Name
		if dn := strings.TrimSpace(p.DisplayName); dn != "" {
			name = dn
		}
		providers = append(providers, map[string]any{"id": entry.ID, "name": name})
	}
	return providers
}

// gateHandler serves GET /api/aerun/gate — the ONE bootstrap a gate page
// (and the client's gate-mode init) is allowed to fetch from behind the
// wall. The payload is a strict allowlist, built field by field for the
// same reason profilePayload is: a field nobody listed here can never leak
// by accident, however the settings row grows later.
//
// Deliberately absent (Sprint 1 step 4): headerHtml, customFooterHtml, the
// feature toggles, post limits, designForce, defaultDesignId, placeholder
// avatars, PWA fields. `activeDesign` rides along because the gate page must
// paint in the forum's design without a second round trip (Sprint 3's
// no-flash rule needs the CSS before the first frame). `gatePages` is the
// Sprint 4 customisation config ({} until an admin sets it — the key has
// existed since Sprint 1 so the client shape never changed under it).
// `showMaintenanceMessage` / `maintenanceMessage` carry the real fallback
// since Sprint 4 (the columns landed with the gate-pages migration; until
// then they were fixed false/empty — see the Sprint 0 journal entry).
func gateHandler(e *core.RequestEvent) error {
	settings := loadForumSettings(e.App)
	payload := map[string]any{
		"forumName":              forumName(e.App, ""),
		"faviconUrl":             settings.FaviconURL,
		"whitelistMode":          settings.WhitelistMode,
		"maintenanceMode":        settings.MaintenanceMode,
		"registrationEnabled":    !settings.MaintenanceMode && settings.RegistrationEnabled,
		"requireApproval":        settings.RequireApproval,
		"showMaintenanceMessage": settings.ShowMaintenanceMessage,
		"maintenanceMessage":     settings.MaintenanceMessage,
		"gatePages":              settings.GatePages,
		"authProviders":          gateAuthProviders(e.App),
		"request_id":             requestIDFrom(e),
	}
	if card := resolveActiveDesignCard(e.App, e.Auth); card != nil {
		payload["activeDesign"] = card
	}
	return e.JSON(http.StatusOK, payload)
}
