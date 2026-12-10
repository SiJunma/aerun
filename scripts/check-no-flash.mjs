// No-flash boot contract (PLAN_Gate_Pages_Whitelist_Leak, Sprint 6).
//
// The preloader must wait for a real readiness signal — active design
// resolved, its CSS/JS nodes injected or removed, and fonts settled —
// not for a fixed 600ms guess. DesignProvider is the ONE dispatcher:
// AuthProvider mounts it AROUND the preloader (render branches on
// loading), so it injects the design CSS/JS and settles fonts BEFORE
// the release. The previous shape — AuthProvider announcing readiness
// after fonts.ready while DesignProvider sat unmounted under
// `children` — released the preloader before any CSS injection, so
// the font/background swap landed after first paint. AuthProvider
// keeps the 5000ms fail-open ceiling with a console.warn, so a broken
// font/design request can never hang the app.
//
// Run: node scripts/check-no-flash.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const stripComments = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1');

const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

const auth = stripComments(read('../src/contexts/AuthProvider.jsx'));
const design = stripComments(read('../src/contexts/DesignProvider.jsx'));

// ── One shared event name, imported — never a second literal ────────────
check(
  /export const DESIGN_READY_EVENT = 'aerun:design-ready'/.test(design),
  'DesignProvider must own/export DESIGN_READY_EVENT',
);
check(
  /import \{[^}]*DESIGN_READY_EVENT[^}]*DesignProvider[^}]*\} from '\.\/DesignProvider'/.test(auth),
  'AuthProvider must import DESIGN_READY_EVENT and DesignProvider from DesignProvider',
);
check(
  !/'aerun:design-ready'/.test(auth),
  'AuthProvider must not carry a second design-ready string literal',
);
check(
  !/window\.dispatchEvent\(new CustomEvent\(DESIGN_READY_EVENT\)\)/.test(auth),
  'AuthProvider must not dispatch readiness itself — DesignProvider is mounted around the preloader and is the single dispatcher (a self-announce releases before CSS injection)',
);
check(
  /import \{[^}]*DESIGN_READY_EVENT[^}]*DesignProvider[^}]*\} from '\.\/DesignProvider'/.test(auth) &&
    /<DesignProvider>\s*<LoadingPreloader \/>\s*<\/DesignProvider>/.test(auth),
  'AuthProvider must mount DesignProvider around the preloader so it injects CSS/JS and settles fonts before the release',
);

// ── The fixed 600ms success timer is gone ────────────────────────────────
// The fail-open timer deliberately calls the same finishLoading() as the
// event path, so the pin bans an unconditional setLoading(false) inside a
// timer body, and separately pins the warned 5000ms ceiling.
check(
  !/,\s*600\)/.test(auth),
  'AuthProvider must not keep the old fixed 600ms preloader timer',
);
check(
  /DESIGN_READY_TIMEOUT_MS = 5000/.test(auth) &&
    /window\.addEventListener\(DESIGN_READY_EVENT, finishLoading\)/.test(auth) &&
    /console\.warn\('\[AuthProvider\] design\/fonts were not ready within 5000ms; rendering fail-open'\)/.test(auth) &&
    /designTimer = setTimeout\(\(\) => \{[\s\S]{0,300}?finishLoading\(\);[\s\S]{0,80}?\}, DESIGN_READY_TIMEOUT_MS\)/.test(auth),
  'AuthProvider must listen for design readiness with a warned 5000ms fail-open ceiling through finishLoading',
);
check(
  /window\.removeEventListener\(DESIGN_READY_EVENT, finishLoading\)/.test(auth) &&
    /clearTimeout\(designTimer\)/.test(auth),
  'AuthProvider must clean up both the readiness listener and its fail-open timer',
);

// ── DesignProvider announces only after injection + fonts ───────────────
check(
  /document\.fonts\?\.ready/.test(design) && /await document\.fonts\.ready/.test(design),
  'DesignProvider must await document.fonts.ready before announcing readiness',
);
check(
  /window\.dispatchEvent\(new CustomEvent\(DESIGN_READY_EVENT\)\)/.test(design),
  'DesignProvider must dispatch DESIGN_READY_EVENT when settled',
);
check(
  /styleEl\.innerHTML = activeDesign\.overwriteCss/.test(design) &&
    design.indexOf('styleEl.innerHTML') < design.indexOf('void announceReady();') &&
    design.indexOf('void announceReady();') < design.indexOf('window.dispatchEvent(new CustomEvent(DESIGN_READY_EVENT))') === false,
  'readiness must be announced after the design CSS node is written (announceReady is invoked after injection; dispatch lives inside it)',
);
check(
  /custom-design-script'\)\?\.remove\(\)/.test(design) &&
    /custom-design-style'\)\?\.remove\(\)/.test(design),
  'the null-design path must remove stale design nodes before announcing settled readiness',
);
check(
  /if \(boot\.activeDesign\) \{[\s\S]{0,400}?setSettings\(prev => \(\{\s*\.\.\.prev, activeDesign: boot\.activeDesign \}\)\)/.test(auth) &&
    !/if \(boot\.activeDesign\) \{[\s\S]{0,1200}?dispatchEvent/.test(auth),
  'the bootstrap card must land in settings.activeDesign WITHOUT a self-announce — the preloader-mounted DesignProvider injects it and announces after fonts settle',
);

if (failures.length > 0) {
  console.error(`no-flash regressions (${failures.length}):\n`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log('OK  no-flash: preloader waits for design + fonts readiness, not a 600ms timer');
console.log('OK  no-flash: one shared DESIGN_READY_EVENT, cleaned up listeners/timers');
console.log('OK  no-flash: 5000ms fail-open ceiling warns instead of hanging boot');
