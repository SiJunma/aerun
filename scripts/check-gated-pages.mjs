import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Every gated page must be REACHABLE by the identity it exists for.
//
// The register page was unreachable in every configuration because its
// guard read `!whitelistMode || whitelistMode === true` — true for both
// values of the flag, so every guest was bounced to "/" and then, behind
// the white wall, on to /login. This gate pins the same reachability
// contract for the sibling pages, so the class cannot come back quietly:
//
//   * /login     — a guest behind the wall ON; with the wall OFF the
//                  guest goes home (the AuthModal is the entry point).
//   * /register  — a guest behind the wall ON with registration open.
//   * /pending   — a pending member, without the wall redirecting them
//                  to /login first (the route carries requireActive
//                  false and the pending branch spares /pending itself).
//   * /banned    — a banned member on the wall-ON branch of
//                  ProtectedRoute; with the wall OFF the banned member
//                  is shadow-logged-out to a guest and lands home.
//   * /auth/*    — the confirm pages carry no guard at all and must stay
//                  that way: a mail link opens them signed-out, often
//                  behind the wall, and any redirect there strands the
//                  token.
//
// Maintenance has its OWN page since Sprint 3 (/maintenance, inside
// GateShell): ProtectedRoute gate 2 sends a signed-in non-admin there
// (and, with the wall off, a guest too), the server predicate refuses
// everyone but admin and root, and AuthProvider evicts mid-session
// when an admin switches it on. /login keeps its notice as the fallback
// text source, but the PAGE is /maintenance now — the old "no page of
// its own" assertion below was replaced in Sprint 3, together with the
// code.
//
// Run: node scripts/check-gated-pages.mjs
const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const app = read('../src/App.jsx');
const protectedRoute = read('../src/components/common/ProtectedRoute.jsx');
const loginPage = read('../src/pages/LoginPage.jsx');
const registerPage = read('../src/pages/RegisterPage.jsx');
const pendingPage = read('../src/pages/PendingPage.jsx');
const authProvider = read('../src/contexts/AuthProvider.jsx');
const globalSettingsGo = read('../backend/internal/platform/pocketbase/global_settings.go');

const confirmPages = [
  ['ConfirmVerificationPage', read('../src/pages/ConfirmVerificationPage.jsx')],
  ['ConfirmPasswordResetPage', read('../src/pages/ConfirmPasswordResetPage.jsx')],
  ['ConfirmEmailChangePage', read('../src/pages/ConfirmEmailChangePage.jsx')],
];

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
};

// Import the pure admission rules without the browser API transport.
const gateModule = read('../src/api/gate.js').replace(/^import .*$/m, '');
const { isAdmittedClient } = await import('data:text/javascript,' + encodeURIComponent(gateModule));
for (const whitelistMode of [false, true]) {
  const gate = { whitelistMode, maintenanceMode: true };
  check(isAdmittedClient({ gate }) === !whitelistMode, 'guest must follow the white wall during maintenance');
  for (const role of ['admin', 'root', 'moderator', 'delegate']) {
    const active = { status: 'active', role, permissions: ['manage_forum'] };
    check(isAdmittedClient({ gate, ...active }) === ['admin', 'root'].includes(role), 'maintenance role ' + role);
    check(isAdmittedClient({ gate: { whitelistMode }, ...active }), 'normal access for ' + role);
    check(!isAdmittedClient({ gate, ...active, status: 'banned' }), 'ban must override role');
  }
}

const stripComments = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

// ── The login page ──────────────────────────────────────────────────────────
check(
  // whitelistOn derives from the bootstrap (gate?.whitelistMode ??
  // settings.whitelistMode): behind the wall the snapshot never lands, so
  // settings.whitelistMode stays at its initial false — reading it here
  // looped / -> /login -> / at full CPU once ProtectedRoute read the
  // bootstrap flag correctly.
  /const whitelistOn = gate\?\.\whitelistMode/.test(stripComments(loginPage)) &&
    /if \(!whitelistOn\) \{\s*return <Navigate to="\/" replace \/>\s*;/.test(stripComments(loginPage)) &&
    /if \(gateMode === null\) \{\s*return null;/.test(stripComments(loginPage)),
  'LoginPage must send a guest home while the white wall is OFF (the AuthModal is the entry point then), hold off until the bootstrap lands, and never return home on the initials'
);
check(
  !/!settings\.whitelistMode\s*\|\|[^|]*whitelistMode === true|whitelistMode === true\s*\|\|[^|]*!settings\.whitelistMode/.test(stripComments(loginPage)),
  'LoginPage must not gate on both whitelistMode values at once — that condition is always true and makes the page unreachable'
);
check(
  // The notice flags/message come from the /gate bootstrap (gate.*):
  // behind the wall the full settings snapshot never arrives, so a
  // settings.* read here kept its initials forever and the notice
  // never showed. Maintenance message = the "Show Maintenance Message"
  // text, shown here behind the wall and in the forum banner without it.
  /gate\?\.maintenanceMode && whitelistOnUi && showMaintenanceUi/.test(loginPage) ||
    /maintenanceOnUi && whitelistOnUi && showMaintenanceUi/.test(loginPage),
  'LoginPage must keep showing the maintenance notice behind the wall (bootstrap flags, not snapshot initials)',
);

check(
  /if \(loading \|\| !settings\)/.test(stripComments(registerPage)),
  'RegisterPage must not redirect while loading or settings are missing — the initial ' +
    'settings carry whitelistMode:false and would bounce a white-wall guest home on cold start'
);

// ── ProtectedRoute: pending ─────────────────────────────────────────────────
// A pending member behind the wall is sent to /pending from everywhere
// except /pending itself (and DMs, per the owner's ruling). The spares
// are what keep /pending renderable for its owner.
check(
  /location\.pathname !== '\/pending'/.test(protectedRoute),
  "ProtectedRoute's pending branch must spare /pending itself — otherwise a pending member " +
    'bounces /pending -> /pending forever and never sees the page'
);
check(
  /profile\?\.status === 'pending'/.test(protectedRoute),
  "ProtectedRoute must key the pending branch on profile.status — keying on role is what " +
    'let pending accounts through as full members before the status split'
);
check(
  /<Route path="\/pending" element=\{<ProtectedRoute requireActive=\{false\}>/.test(app),
  'the /pending route must carry requireActive={false} — with the default true it would bounce its own owner to /pending in a loop'
);
check(
  /window\.location\.href = '\/'/.test(pendingPage),
  'PendingPage must leave for home once the account is active — a page that never exits strands an approved member'
);

// ── ProtectedRoute: banned ──────────────────────────────────────────────────
// The shadow logout at the top of ProtectedRoute turns a banned member
// into a guest for routing; the banned branch below it is therefore only
// reachable if that shadow does not fire first. Pin the order so the
// branch cannot silently become dead code again.
const shadowIdx = protectedRoute.indexOf("const user = isBanned ? null : firebaseUser;");
const bannedIdx = protectedRoute.indexOf('Banned status handling');
check(
  shadowIdx >= 0 && bannedIdx > shadowIdx,
  'ProtectedRoute must compute isBanned and shadow-log the banned member BEFORE the banned ' +
    'branch — the branch is only reachable while the shadow has not already routed them away'
);
check(
  // whitelistOn is the bootstrap-derived flag (gate?.whitelistMode ??
  // settings.whitelistMode) — behind the wall the snapshot never lands,
  // so reading settings.whitelistMode here would keep its initial false
  // and a guest would walk straight onto the forum shell.
  /whitelistOn && location\.pathname !== '\/banned'/.test(protectedRoute) &&
    /const whitelistOn = gate\?\.\whitelistMode/.test(protectedRoute) &&
    /return <Navigate to="\/banned" replace \/>/.test(protectedRoute),
  "the banned branch must send a banned member to /banned while the wall is ON, sparing " +
    '/banned itself — without the spare the page bounces onto itself'
);
check(
  /profile\.status !== 'banned'/.test(authProvider) &&
    /logout\(true\)/.test(authProvider),
  'AuthProvider must evict a banned member (logout(true) skips presence cleanup deliberately) — ' +
    'without it the banned member sits in a shell that silently refuses everything'
);

// ── Confirm pages: no guard, ever ───────────────────────────────────────────
// They are opened from mail links, signed-out, often behind the wall.
// A ProtectedRoute — or any settings redirect — would strand the token.
for (const [name, src] of confirmPages) {
  check(
    !/ProtectedRoute/.test(src) && !/<Navigate/.test(src) && !/whitelistMode|registrationEnabled|maintenanceMode/.test(src),
    `${name} must carry no route guard and no settings redirect — it is reached from a mail ` +
      'link, signed-out, and redirecting it strands the token it exists to consume'
  );
}
check(
  /<Route path="\/auth\/confirm-verification\/:token" element=\{<ConfirmVerificationPage \/>\} \/>/.test(app) &&
    /<Route path="\/auth\/confirm-password-reset\/:token" element=\{<ConfirmPasswordResetPage \/>\} \/>/.test(app) &&
    /<Route path="\/auth\/confirm-email-change\/:token" element=\{<ConfirmEmailChangePage \/>\} \/>/.test(app),
  'the /auth/* routes must be plain routes with no ProtectedRoute wrapper'
);

// ── GateShell: the gate pages' own shell, no forum chrome ─────────────────
// Sprint 3: /login, /register, /pending, /banned, /maintenance and /auth/*
// live inside GateShell (nested route), never inside Layout. The forum
// background and the global chrome stay off on gate paths.
const gateShell = read('../src/components/layout/GateShell.jsx');
check(
  /<GateShell \/>/.test(app) && /<Route path="\/maintenance"/.test(app),
  'App must register the GateShell wrapper route and the /maintenance route',
);
check(
  /<Route element=\{<GateShell \/>\}>/.test(app),
  'the gate pages must be nested under the GateShell route element',
);
check(
  !/<Layout><PendingPage \/>/.test(app) && !/<Layout><BannedPage \/>/.test(app),
  '/pending and /banned must NOT sit inside Layout — the shell owns them now',
);
check(
  !/className=.*(Navbar|Layout)/.test(gateShell) && !/layout\/Layout'/.test(gateShell),
  'GateShell must not render or import the forum Layout/Navbar chrome',
);
check(
  /isGatePath/.test(app) && /showForumBackground = !isGatePath/.test(app),
  'the forum background must stay off on gate paths',
);
check(
  // GlobalModals mounts on gate paths too (owner ruling 2026-12-10): the
  // sign-in interstitial arms its one-shot maintenance/banned modal flags
  // precisely while the caller sits on /login or /maintenance, and with
  // no flags armed it renders nothing — the no-flash rule is untouched.
  // The other three stay off.
  /<GlobalModals \/>/.test(app) && /!isGatePath && <UnsentReplyNotice/.test(app) &&
    /!isGatePath && <RealtimeStatusBanner/.test(app) && /!isGatePath && <PreviewDesignKeeper/.test(app),
  'UnsentReplyNotice, RealtimeStatusBanner and PreviewDesignKeeper must stay off gate pages (GlobalModals mounts everywhere, inert without flags)',
);
check(
  /gateMode === null/.test(gateShell) && /document\.fonts/.test(gateShell),
  'GateShell must wait for the bootstrap + fonts before first paint (no-flash rule)',
);
check(
  // The preload resolves the REAL per-page config through the shared
  // resolver (default layer + this page's route key) — a
  // '__pending_image_url__' placeholder key meant the wait never ran
  // and the side image painted in late under the form. Since the
  // shared-defaults chain landed, the literal gatePages[pageKey] read
  // happens inside resolveGatePageConfig (utils/gatePages.js), so the
  // pin is on the resolver call, not the old indexed read.
  !/__pending_image_url__/.test(gateShell) &&
    /resolveGatePageConfig\(gate\?\.gatePages, pageKey\)/.test(gateShell) &&
    /pageCfg\.imageUrl/.test(gateShell) && /pageCfg\.backgroundUrl/.test(gateShell),
  'GateShell must preload the current page\'s resolved imageUrl/backgroundUrl (resolveGatePageConfig over gatePages[<route key>]) — no placeholder config key',
);

// ── Maintenance has its own page (Sprint 3) ────────────────────────────────
// The old assertion ("maintenance has no page of its own") is GONE with
// the behaviour it described. The contract now: /maintenance exists under
// GateShell, a signed-in non-admin is routed there by gate 2, admins
// pass, and /auth/* stays guard-free (pinned above).
const maintenancePage = read('../src/pages/MaintenancePage.jsx');
check(
  /gatekeeper\.maintenance_title/.test(maintenancePage) && /GateFormShell page="maintenance"/.test(maintenancePage),
  'MaintenancePage must render through the shared GateFormShell with dictionary labels',
);
check(
  // Gate 2 (owner ruling 2026-12-10): behind the wall a signed-in
  // non-admin is routed to /maintenance; without the wall routing does
  // NOT bounce them — AuthProvider's eviction signs them out with the
  // modal flag instead (one owner of the sign-out, not two).
  /maintenanceOn && !maintenanceAllowed && whitelistOn/.test(protectedRoute) && /<Navigate to="\/maintenance" replace \/>/.test(protectedRoute),
  'ProtectedRoute gate 2 must send a signed-in non-admin to /maintenance behind the wall while maintenance runs',
);
check(
  // The guest spare on /maintenance itself: without it a guest fell into
  // the isWhitelistOff branch, bounced to "/", and the maintenance
  // branch bounced straight back — / <-> /maintenance at full CPU, the
  // browser throttling navigation to keep the tab alive. The spare now
  // applies behind the wall (the page is the guest's landing there);
  // without the wall the guest spectates the public forum via allowGuest —
  // and /maintenance itself redirects home (wall-off gate-page rule below).
  /maintenanceOn && whitelistOn && location\.pathname === '\/maintenance'/.test(protectedRoute) &&
    /return children;/.test(protectedRoute),
  'ProtectedRoute must let a guest STAY on /maintenance behind the wall while maintenance runs (the / <-> /maintenance loop)',
);
check(
  /allowGuest && isWhitelistOff && !requireAdmin/.test(protectedRoute),
  'guests must keep spectating public routes during maintenance without the wall (allowGuest must not exclude maintenance)',
);
check(
  // Owner ruling 2026-12-10: with the white wall OFF nobody belongs on a
  // gate-status page. The guest branch's allowGuest return used to render
  // /maintenance as-is for a direct visit, stranding the visitor there —
  // the wall-off redirect must therefore sit BEFORE the guest branch and
  // cover all three status pages, signed-in or not.
  /!whitelistOn && \(location\.pathname === '\/maintenance' \|\| location\.pathname === '\/pending' \|\| location\.pathname === '\/banned'\)/.test(protectedRoute) &&
    /return <Navigate to="\/" replace \/>;/.test(protectedRoute),
  'ProtectedRoute must send ANY hit on /maintenance, /pending or /banned home while the white wall is OFF — with the wall off no visitor belongs on a gate page',
);
check(
  /maintenance_logout/.test(authProvider) && /maintenance_wall/.test(authProvider),
  'AuthProvider must evict a non-admin on maintenance (modal flag without the wall, page flag behind it)',
);
check(
  /enforceSignInInterstitial/.test(authProvider),
  'AuthProvider must run the sign-in interstitial at every login entry point (banned/maintenance eviction in the login tick)',
);

// ── Gate priority order (Sprint 3 step 3) ──────────────────────────────────
// banned (1) → maintenance (2) → pending-wall (3) → guest-wall (4).
// The shadow logout still precedes the banned branch (pinned above).
const guestBranchIdx = protectedRoute.indexOf('if (!user) {');
const maintenanceGateIdx = protectedRoute.indexOf('!maintenanceAllowed');
check(
  maintenanceGateIdx >= 0 && guestBranchIdx > maintenanceGateIdx,
  'gate 2 (maintenance) must be decided before the guest branch (gate 4) — first match wins, top to bottom',
);

// ── Maintenance forcing registration off must stay a server snapshot rule ──
// The client hides its register links off registrationEnabled; the server
// is what makes that true during maintenance, for every visitor at once.
check(
  /"registrationEnabled":\s*!settings\.MaintenanceMode && settings\.RegistrationEnabled/.test(globalSettingsGo),
  'globalSettingsSnapshot must force registrationEnabled off while maintenance is on — ' +
    'the client only hides links, so without this the form stays open during maintenance'
);

// ── Cold start: no page may decide before settings have settled ────────────
// AuthProvider starts from whitelistMode:false defaults and holds the
// preloader until the gate bootstrap/design/fonts settle (Sprint 6) —
// `loading` alone still does not prove every settings read has landed,
// and neither do the defaults. ProtectedRoute and RegisterPage both hold
// off; LoginPage must too, or a white-wall guest cold-opening /login is
// treated as a public-forum guest for one frame and bounced home.
check(
  /if \(loading \|\| !settings\) \{\s*return null;/.test(stripComments(protectedRoute)),
  'ProtectedRoute must render nothing while loading or settings are missing'
);
check(
  /if \(loading \|\| !settings\)/.test(stripComments(loginPage)) ||
    /const \{ user, profile, settings, loading/.test(stripComments(loginPage)),
  'LoginPage must not decide on the initial settings defaults — whitelistMode:false there ' +
    'bounces a white-wall guest home on cold start before the real settings land'
);

// ── The register page (the reported bug, restated) ──────────────────────────
check(
  !/!settings\.whitelistMode\s*\|\|\s*settings\.whitelistMode === true/.test(stripComments(registerPage)),
  'RegisterPage must not gate on both whitelistMode values at once (the original /register -> / -> /login loop)'
);
check(
  // Same bootstrap-derived flag as LoginPage/ProtectedRoute (see above):
  // the initials-only read looped /register -> / -> /login behind the wall.
  /const whitelistOn = gate\?\.\whitelistMode/.test(stripComments(registerPage)) &&
    /if \(!whitelistOn\) \{\s*return <Navigate to="\/" replace \/>\s*;/.test(stripComments(registerPage)) &&
    /if \(gateMode === null\) \{\s*return null;/.test(stripComments(registerPage)),
  'RegisterPage must send a guest home while the white wall is OFF (the AuthModal is the entry point then), hold off until the bootstrap lands; behind the wall it must render the form'
);

if (failures.length > 0) {
  console.error(`gated-pages regressions (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log('OK  gated-pages: /login reachable behind the wall, collapses home with the wall off');
console.log('OK  gated-pages: /register reachable behind the wall, no always-true guard');
console.log('OK  gated-pages: /pending spares itself and leaves for home once active');
console.log('OK  gated-pages: /banned reached by the banned branch, AuthProvider evicts');
console.log('OK  gated-pages: /auth/* confirm pages stay unguarded');
console.log('OK  gated-pages: maintenance forces registrationEnabled off in the server snapshot');
console.log('OK  gated-pages: GateShell owns the gate pages, no Layout/chrome, no-flash wait');
console.log('OK  gated-pages: /maintenance is its own page; gate priority banned>maintenance>pending>guest');
console.log('OK  gated-pages: no guard decides before auth/settings have settled');
