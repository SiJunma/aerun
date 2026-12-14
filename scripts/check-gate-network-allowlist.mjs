// Client half of the gate network allowlist (PLAN_Gate_Pages_Whitelist_Leak,
// Sprint 2).
//
// The server half (Sprint 1) refuses forum reads behind the wall with 403
// gate_closed; this pins the CLIENT half: in gate mode the app must not
// even ASK. Each gated effect below must carry the `gateMode === true`
// guard BEFORE its subscription/fetch call — a guard after the call, or a
// call moved outside the effect, is the leak returning with better
// manners.
//
// Allowed in gate mode (pinned present, once): GET /gate (the bootstrap),
// the one-shot /me when a session exists behind a raised wall, and the
// PocketBase authRefresh session restore that existed before this sprint.
//
// Run: node scripts/check-gate-network-allowlist.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const stripComments = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

const auth = stripComments(read('../src/contexts/AuthProvider.jsx'));
const app = stripComments(read('../src/App.jsx'));
const smiles = stripComments(read('../src/contexts/SmilesProvider.jsx'));
const reactions = stripComments(read('../src/contexts/ReactionsProvider.jsx'));
const title = stripComments(read('../src/contexts/TitleProvider.jsx'));
const design = stripComments(read('../src/contexts/DesignProvider.jsx'));
const gateApi = read('../src/api/gate.js');

// ── The bootstrap itself ────────────────────────────────────────────────
check(
  /fetchGateBootstrap\(\);?/.test(auth) || /await fetchGateBootstrap/.test(auth),
  'AuthProvider must fetch the /gate bootstrap at boot (fetchGateBootstrap)',
);
check(
  gateApi.includes("'/api/aerun/gate'"),
  'the gate bootstrap client must hit /api/aerun/gate exactly',
);
check(
  /gateMode === null/.test(auth),
  'children must not render before the bootstrap decides (gateMode === null guard)',
);

// ── Full snapshot only when admitted ────────────────────────────────────
check(
  /if \(admitted\) startFullInit\(\)/.test(auth),
  'the full /settings + /roles init must start only for an admitted caller',
);
check(
  /if \(gateMode !== false\) return;[\s\S]{0,300}?subscribeToEffectivePermissions/.test(auth),
  'the /me poll subscription must stay off behind the wall (one-shot /me at bootstrap only)',
);

// ── Presence: not a single beat behind the wall ─────────────────────────
// The guards are `gateMode !== false`, not `=== true`: while the bootstrap
// is in flight gateMode is null, and restored effects must stay silent in
// that window too — a `=== true` guard let the first heartbeat and the
// first forum refresh land behind the wall on cold start.
check(
  /gateMode !== false\) return;[\s\S]{0,500}?initRtdbGuestPresence/.test(auth),
  'guest presence must never start in gate mode (nor in the null bootstrap window)',
);
check(
  /gateMode !== false\) return;[\s\S]{0,600}?initRtdbPresence\(/.test(auth),
  'member presence must never start in gate mode (nor in the null bootstrap window)',
);
check(
  /gateMode !== false\) return undefined;[\s\S]{0,200}?subscribeToOnlineUsers/.test(auth),
  'the online-users subscription must stay off behind the wall',
);

// ── Counters / forum state / realtime ───────────────────────────────────
check(
  /gateMode !== false \|\| !user\?\.\s*uid/.test(auth),
  'the unread-counts subscription must skip gate mode',
);
check(
  /if \(gateMode !== false\) return;[\s\S]{0,300}?refreshForumState\(true\)/.test(auth),
  'the identity-change forum refresh must skip gate mode (no forum-index/stats ask)',
);
check(
  /gateModeRef\.current !== false\) return;/.test(auth),
  'refreshForumState itself must refuse unless admission was decided (gateMode === false) — ' +
    'the choke point every caller (effects, pages via context) shares',
);
check(
  /gateMode !== false\) return undefined;[\s\S]{0,4000}?subscribeToRealtimeSignals/.test(auth),
  'the realtime-signals subscription must stay off behind the wall',
);

// ── Own-profile refresh is a forum read too ─────────────────────────────
check(
  /gateModeRef\.current !== true\) refreshOwnProfile/.test(auth),
  'refreshOwnProfile (GET /users/{id}) must not fire behind the wall',
);

// ── RegisterForm: no snapshot fetch behind the wall ─────────────────────
// The form used to call getGlobalSettings on mount for adminNickname +
// registrationEnabled — a full /settings read the wall refuses (403 x2 in
// console on every /register load). The effective registrationEnabled
// rides the bootstrap; adminNickname falls back to the generic label.
const registerForm = stripComments(read('../src/components/auth/RegisterForm.jsx'));
check(
  !/getGlobalSettings/.test(registerForm),
  'RegisterForm must not fetch the /settings snapshot (403 behind the wall) — registrationEnabled comes from the bootstrap',
);
check(
  registerForm.includes('gate?.registrationEnabled'),
  'RegisterForm must derive registrationEnabled from the /gate bootstrap',
);

// ── Providers ───────────────────────────────────────────────────────────
check(
  /gateMode === true\) return;[\s\S]{0,300}?refreshDefaultSmiles\(\)/.test(smiles),
  'SmilesProvider must not fetch the catalog in gate mode',
);
check(
  /gateMode === true\) return;[\s\S]{0,300}?refreshReactionsCatalog\(\)/.test(reactions),
  'ReactionsProvider must not fetch the catalog in gate mode',
);
check(
  /gateMode === true/.test(title) && /subscribeToUnreadCounts/.test(title),
  'TitleProvider must not subscribe to unread counts in gate mode',
);

// ── ActivityTracker: no wall visits ─────────────────────────────────────
check(
  /if \(gateMode === true\) return;[\s\S]{0,200}?sendTelemetryVisit/.test(app),
  'ActivityTracker must not send telemetry behind the wall',
);

// ── DesignProvider: bootstrap card only ─────────────────────────────────
check(
  /if \(gateMode === true\) return null;[\s\S]{0,200}?if \(previewId\) return previewId/.test(design),
  'DesignProvider must not resolve a fetch target in gate mode',
);
check(
  /if \(gateMode === true\) \{\s*return embeddedDesign/.test(design),
  'in gate mode the active design must be exactly the bootstrap card',
);

if (failures.length > 0) {
  console.error(`gate-network-allowlist regressions (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log('OK  gate-network: bootstrap first, full init only when admitted');
console.log('OK  gate-network: presence/online/unread/forum/realtime all gated off');
console.log('OK  gate-network: smiles/reactions/title/telemetry/design fetch stay silent behind the wall');
