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
// Maintenance has no page of its own: it is a banner in the layout, a
// notice on /login, and — server-side — it forces registrationEnabled
// off in the settings snapshot. /login is where that notice lives, so
// /login must stay reachable while maintenance is on.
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

const stripComments = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

// ── The login page ──────────────────────────────────────────────────────────
check(
  /if \(settings\?\.whitelistMode === false\) \{\s*return <Navigate to="\/" replace \/>\s*;/.test(stripComments(loginPage)),
  'LoginPage must send a guest home while the white wall is OFF (the AuthModal is the entry point then)'
);
check(
  !/!settings\.whitelistMode\s*\|\|[^|]*whitelistMode === true|whitelistMode === true\s*\|\|[^|]*!settings\.whitelistMode/.test(stripComments(loginPage)),
  'LoginPage must not gate on both whitelistMode values at once — that condition is always true and makes the page unreachable'
);
check(
  /settings\?\.maintenanceMode && settings\?\.whitelistMode && settings\?\.showMaintenanceMessage/.test(loginPage),
  'LoginPage must keep showing the maintenance notice behind the wall — it is the only place that notice is rendered'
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
  /settings\.whitelistMode === true && location\.pathname !== '\/banned'/.test(protectedRoute) &&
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

// ── Maintenance forcing registration off must stay a server snapshot rule ──
// The client hides its register links off registrationEnabled; the server
// is what makes that true during maintenance, for every visitor at once.
check(
  /"registrationEnabled":\s*!settings\.MaintenanceMode && settings\.RegistrationEnabled/.test(globalSettingsGo),
  'globalSettingsSnapshot must force registrationEnabled off while maintenance is on — ' +
    'the client only hides links, so without this the form stays open during maintenance'
);

// ── Cold start: no page may decide before settings have settled ────────────
// AuthProvider starts from whitelistMode:false defaults and flips loading
// off on a 600ms timer, NOT on the settings fetch — so `loading` alone
// does not prove the real settings have landed, and neither do the
// defaults. ProtectedRoute and RegisterPage both hold off; LoginPage
// must too, or a white-wall guest cold-opening /login is treated as a
// public-forum guest for one frame and bounced home.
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
  /if \(settings\.whitelistMode === false\) \{\s*return <Navigate to="\/" replace \/>\s*;/.test(stripComments(registerPage)),
  'RegisterPage must send a guest home while the white wall is OFF (the AuthModal is the entry point then); behind the wall it must render the form'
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
console.log('OK  gated-pages: no guard decides before auth/settings have settled');
