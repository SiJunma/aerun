// Sprint 7 contract: sign-in providers come from the server catalog, the
// client hardcodes no provider list, and no provider secret can shape the
// admin UI into a second home (the Google card lives ONLY in the
// providers tab now).
//
// Run: node scripts/check-auth-providers.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), 'utf8');

const gate = read('../backend/internal/platform/pocketbase/gate.go');
const catalog = read('../backend/internal/platform/pocketbase/auth_providers.go');
const adminApi = read('../backend/internal/platform/pocketbase/admin_auth_providers.go');
const oauth2 = read('../backend/internal/platform/pocketbase/oauth2.go');
const telegram = read('../backend/internal/platform/pocketbase/telegram_auth.go');
const loginForm = read('../src/components/auth/LoginForm.jsx');
const registerForm = read('../src/components/auth/RegisterForm.jsx');
const providerButtons = read('../src/components/auth/ProviderButtons.jsx');
const authProvider = read('../src/contexts/AuthProvider.jsx');
const secretsSettings = read('../src/components/admin/AdminSecretsSettings.jsx');
const providersSettings = read('../src/components/admin/AdminAuthProvidersSettings.jsx');
const providersCss = read('../src/components/admin/AdminAuthProvidersSettings.css');
const adminPage = read('../src/pages/AdminPage.jsx');
const nav = read('../src/config/adminNavigation.js');

// ── Server: catalog-driven gate list, no secrets on the wire ─────────────────
assert.match(gate, /for _, entry := range providerCatalog/, 'gate providers must iterate the catalog');
assert.match(gate, /botUsername/, 'gate telegram entry must carry the bot username for the widget');
assert.ok(!/"clientId":/.test(gate) && !/ClientSecret/.test(gate.split('gateAuthProviders')[1]?.split('gateHandler')[0] || ''),
  'gate provider payload must not carry client ids or secrets');
assert.match(catalog, /"instagram2"/, 'catalog must use the PocketBase registry id instagram2');
assert.ok(!/"instagram",/.test(catalog), 'catalog must not use the deprecated plain instagram id');
assert.match(catalog, /telegram_bot_token/, 'telegram bot token must live in its own column');

// ── Server: reconcile only enabled+configured, telegram excluded ─────────────
assert.match(oauth2, /!p\.Enabled \|\| !p\.configured\(\)/, 'reconcile must skip disabled or unconfigured records');
assert.match(oauth2, /providerKindTelegram/, 'reconcile must never emit telegram into OAuth2.Providers');
assert.match(oauth2, /leave `users\.OAuth2` untouched/, 'no-config invariant must stay documented');

// ── Server: admin API masks secrets, empty secret keeps ──────────────────────
assert.match(adminApi, /maskSecret\(p\.ClientSecret\)/, 'client secrets must be masked in the admin view');
assert.match(adminApi, /maskSecret\(botToken\)/, 'the telegram bot token must be masked in the admin view');
assert.match(adminApi, /strings\.TrimSpace\(\*form\.ClientSecret\) != ""/, 'empty secret on save must keep the stored one');
assert.match(adminApi, /catalogEntryByID/, 'unknown provider ids must be refused by the admin API');

// ── Server: telegram verifies hash + freshness, token never returned ────────
assert.match(telegram, /telegramHashValid/, 'telegram handler must verify the widget hash');
assert.match(telegram, /telegramAuthFresh/, 'telegram handler must check auth_date freshness');
assert.ok(!/bot_token|botToken/.test(telegram.split('telegramAuthHandler')[1]?.split('telegramFieldString')[0]?.split('"token"')[0] || ''),
  'telegram auth response must not embed the bot token');

// ── Client: one generalized provider path, buttons from the bootstrap ───────
assert.match(authProvider, /loginWithProvider/, 'AuthProvider must expose the generalized login');
assert.match(authProvider, /loginWithTelegram/, 'AuthProvider must expose the telegram login');
assert.match(authProvider, /authWithOAuth2\(\{ provider: providerId \}\)/, 'oauth login must use the caller-given provider id');
assert.ok(!/authWithOAuth2\(\{ provider: 'google' \}\)/.test(authProvider), 'google must not stay hardcoded in AuthProvider');
assert.match(loginForm, /ProviderButtons/, 'LoginForm must render the shared provider buttons');
assert.match(loginForm, /gate\?\.authProviders/, 'LoginForm providers must come from the gate bootstrap');
assert.match(registerForm, /ProviderButtons/, 'RegisterForm must render the shared provider buttons');
assert.match(registerForm, /loginWithProvider\(provider\.id\)/, 'RegisterForm must sign in with the clicked provider id');
assert.match(registerForm, /dividerLabel=\{t\('auth\.or_register_with'\)\}/, 'the register provider divider must say register, not the login "or continue with"');
assert.match(providerButtons, /dividerLabel \|\| t\('auth\.or_continue_with'\)/, 'ProviderButtons must fall back to the login divider text');
assert.ok(!/gstatic\.com/.test(loginForm) && !/gstatic\.com/.test(registerForm),
  'no third-party CDN provider icons on the auth surfaces');
assert.match(providerButtons, /data-telegram-login/, 'telegram widget must use the script-tag integration');
assert.match(providerButtons, /ontelegramauth/, 'telegram widget must register its auth callback');
// Icon-row contract: providers render as compact icon buttons (local SVG
// glyphs), never as full-width text buttons stacked per provider.
assert.ok(/auth-form__providers/.test(providerButtons) && /ProviderIcon/.test(providerButtons),
  'providers must render as an icon-button row (ProviderIcon), not full-width text buttons');
assert.ok(!/ui-btn--block auth-form__provider/.test(providerButtons),
  'provider buttons must not be full-width block buttons');
assert.ok(/aria-label=\{label\}/.test(providerButtons),
  'icon-only provider buttons must carry an accessible label');
// The key must sit on the element `map` RETURNS (TooltipTrigger), not on
// the nested <button> — React warns "each child should have a unique key"
// on open otherwise (screenshot 2026-12-12: key was on the button).
assert.match(providerButtons, /<TooltipTrigger key=\{provider\.id\} content=\{label\}/,
  'provider list keys must be on the returned TooltipTrigger, not the nested button');

// ── Admin: providers tab exists, google card has exactly one home ──────────
// Two levels only (owner, 2026-12-15): the providers page is its own
// second-level section now, not a third-level sub-tab of Settings.
assert.match(nav, /path: 'settings-providers'/, 'navigation must offer the providers section');
assert.match(adminPage, /activeTab === 'settings-providers'/, 'AdminPage must render the providers section');
assert.ok(!/google-oauth|Google OAuth2 Sign-In|google_client_id/.test(secretsSettings),
  'the secrets tab must no longer carry a Google OAuth card');
assert.match(providersSettings, /entry\.fields\.map/, 'provider cards must render fields from the server catalog');
assert.match(providersSettings, /redirectUrl/, 'provider cards must show the exact redirect URL');
assert.match(providersSettings, /fetchAdminAuthProviders/, 'providers tab must load the server catalog');
assert.match(providersSettings, /picked\[entry\.id\]/, 'a picked provider must render its card immediately (picked state feeds the visible list)');
assert.match(providersSettings, /delete next\[id\]/, 'a successful act must clear the picked flag so a deleted provider returns to the dropdown without a reload');
// The GET returns a view for EVERY catalog entry (empty ones included),
// so picked-pruning in load must key on server data, not on byId presence.
assert.match(providersSettings, /addedIds\.has\(id\)/, 'load must prune picked ids by server data, not by byId presence');
assert.match(providersSettings, /hasServerData\(p\)/, 'the shared added predicate must drive both render and load pruning');
assert.ok(!/!byId\[id\]/.test(providersSettings), 'picked pruning must not key on byId presence (GET returns empty views too)');
// A just-picked provider must render at the TOP of the card list, so the
// pick is visible where the admin is looking instead of buried in
// catalog order below the fold.
assert.match(providersSettings, /\[entry\.id, \.\.\.prev\.filter/, 'addProvider must prepend the new pick to the order list');
assert.match(providersSettings, /pickRank/, 'visible cards must sort by pick rank (picked first, newest at the top)');
assert.match(providersSettings, /setPickOrder\(\(prev\) => prev\.filter\(/, 'act/load must drop finished picks from the order list');
// Picker presentation: named providers alphabetical by display name, the
// generic OIDC entries separated below a divider (partition by the server
// catalog kind — never by hardcoded ids), and a height-capped scrolling menu.
assert.match(providersSettings, /entry\.kind !== 'oidc'/, 'picker must partition named providers from generic OIDC by catalog kind');
assert.match(providersSettings, /localeCompare\(b\.name\)/, 'picker providers must sort alphabetically by display name');
assert.match(providersSettings, /ui-dropdown__divider/, 'generic OIDC must sit below a divider in the picker');
assert.match(providersCss, /\.auth-providers__picker-menu\s*\{[^}]*max-height:[^}]*overflow-y:\s*auto/, 'picker menu must cap its height and scroll inside itself');
assert.ok(!/from 'react-bootstrap'/.test(providersSettings), 'providers tab must not import react-bootstrap (shared .ui-* only)');
assert.ok(!/d-flex|text-muted|fw-bold|form-control/.test(providersSettings), 'providers tab must not carry Bootstrap utility classes');

console.log('OK  auth providers: catalog-driven gate list, masked admin API, no hardcoded client list');
console.log('OK  telegram: hash + freshness verified server-side, widget generic, token never returned');
