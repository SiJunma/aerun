import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The register page must stay reachable BEHIND the white wall.
//
// RegisterPage carried a guard built from `!settings.whitelistMode ||
// settings.whitelistMode === true` — true for BOTH values of the flag, so
// every guest was bounced to "/", and ProtectedRoute (white wall ON)
// bounced that straight back to /login. The form was unreachable in every
// configuration the admin can pick, while LoginPage — right next to it,
// with a working link to /register — kept offering the way in.
//
// The contract this gate pins:
//   * white wall ON  + registration open   -> the form renders (Navbar
//     sends guests here on purpose instead of opening the AuthModal);
//   * white wall OFF                        -> "/" (the AuthModal in the
//     Navbar is the register entry point then);
//   * registration closed                   -> "/login", never "/" (behind
//     the wall "/" only loops back to /login anyway);
//   * auth/settings still settling          -> no redirect at all: the
//     initial settings in AuthProvider carry whitelistMode:false, and
//     deciding on them bounces a white-wall guest before the real
//     settings land.
//
// Run: node scripts/check-register-wall.mjs
const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const registerPage = read('../src/pages/RegisterPage.jsx');
const navbar = read('../src/components/layout/Navbar.jsx');

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
};

const stripComments = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

const code = stripComments(registerPage);

// The reported bug itself: a condition that is true for both values of
// whitelistMode redirects EVERY guest regardless of the setting.
check(
  !/!settings\.whitelistMode\s*\|\|\s*settings\.whitelistMode === true/.test(code) &&
    !/settings\.whitelistMode === true\s*\|\|[^)]*!settings\.whitelistMode/.test(code),
  'RegisterPage must not gate on both whitelistMode values at once — that condition is ' +
    'always true, so /register redirected every guest to "/" and then to /login behind the wall'
);

// No redirect may fire before the auth/settings have settled.
check(
  /if \(loading \|\| !settings\) \{\s*return null;/.test(code),
  'RegisterPage must render nothing while loading or settings are missing — the initial ' +
    'settings carry whitelistMode:false and would bounce a white-wall guest to "/" on cold start'
);

// Closed registration goes to the login page — never home, where
// ProtectedRoute turns it into a wall bounce anyway. The effective flag
// rides the bootstrap (maintenance forces it off server-side); behind the
// wall settings.registrationEnabled never updates.
check(
  code.includes('gate?.registrationEnabled ?? settings.registrationEnabled') &&
    /return <Navigate to="\/login" replace \/>/.test(code),
  'RegisterPage must send a guest to /login when registration is disabled — "/" behind ' +
    'the white wall only loops back to /login'
);

// Wall OFF still collapses the standalone page onto home + AuthModal.
// whitelistOn is the bootstrap-derived flag (gate?.whitelistMode ??
// settings.whitelistMode): behind the wall the snapshot never lands and
// the initials read looped /register -> / -> /login at full CPU.
check(
  /const whitelistOn = gate\?\.\whitelistMode/.test(code) &&
    /if \(!whitelistOn\) \{\s*return <Navigate to="\/" replace \/>\s*;/.test(code) &&
    /if \(gateMode === null\) \{\s*return null;/.test(code),
  'RegisterPage must redirect to "/" when the white wall is OFF — guests register through ' +
    'the AuthModal in the Navbar in that mode — and hold off until the bootstrap lands'
);

// And the counterpart that makes the page necessary at all: with the wall
// ON the Navbar navigates to /register instead of opening the modal.
check(
  /navigate\('\/register'\)/.test(navbar),
  "Navbar must navigate to /register while the white wall is ON — it is the register " +
    'entry point in that mode, which is exactly why the page must not bounce its guests away'
);

if (failures.length > 0) {
  console.error(`register-wall regressions (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log('OK  register-wall: /register stays reachable behind the white wall when registration is open');
console.log('OK  register-wall: no redirect fires before auth/settings have settled');
console.log('OK  register-wall: closed registration goes to /login, wall-off goes to / + AuthModal');
