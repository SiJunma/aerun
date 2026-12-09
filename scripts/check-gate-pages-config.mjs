// Gate-page customisation contract (PLAN_Gate_Pages_Whitelist_Leak, Sprint 4).
//
// The Go tests pin the server validation + /gate allowlist; this pins the
// RENDER wiring: GateFormShell reads its config only from the bootstrap
// (behind the wall) or the full snapshot (in the modal) — never from its
// own request — injects page CSS/JS through owned DOM nodes it removes on
// unmount, and keeps the page background out of the modal. AuthModal
// renders the same component (one form wrapper, decision 16).
//
// Run: node scripts/check-gate-pages-config.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const stripComments = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

const formShell = stripComments(read('../src/components/layout/GateFormShell.jsx'));
const modal = stripComments(read('../src/components/modals/AuthModal.jsx'));
const gateShell = stripComments(read('../src/components/layout/GateShell.jsx'));
const editor = stripComments(read('../src/components/admin/GatePagesSettings.jsx'));

// ── Config comes from bootstrap/snapshot only ───────────────────────────
check(
  /gate\?\.gatePages/.test(formShell) && /settings\?\.gatePages/.test(formShell),
  'GateFormShell must read gatePages from the bootstrap (gate) and the full snapshot (settings)',
);
check(
  !/sendApi\(|fetch\(|fetchGateBootstrap|getGlobalSettings/.test(formShell),
  'GateFormShell must make NO request of its own — config rides the bootstrap/snapshot',
);
check(
  !/sendApi\(|fetchGateBootstrap|getGlobalSettings/.test(gateShell),
  'GateShell must make no request of its own (it waits on AuthProvider/DesignProvider)',
);

// ── Page CSS/JS are owned DOM nodes, removed on unmount ─────────────────
check(
  /gate-page-style-/.test(formShell) && /gate-page-script-/.test(formShell),
  'custom CSS/JS must be injected as gate-page-style/script DOM nodes',
);
check(
  /\.remove\(\)/.test(formShell),
  'GateFormShell must remove its custom style/script nodes on unmount (no leak onto the forum)',
);

// ── Layouts and the modal rule ──────────────────────────────────────────
check(
  /layout === 'split' && imageUrl/.test(formShell),
  'the split layout must require an image (auto = split with image, else centred)',
);
check(
  /!inModal \? \(cfg\.backgroundUrl/.test(formShell),
  'backgroundUrl must never apply inside the modal (the dialog owns its surface)',
);
check(
  /<GateFormShell page=\{gatePageKey\} inModal/.test(modal),
  'AuthModal must render the shared GateFormShell (one form wrapper everywhere)',
);
check(
  /wantsSplit \? 'lg' : 'md'/.test(modal),
  'the modal widens only for the split layout',
);

// ── Terms: register page only, URL wins over HTML ───────────────────────
check(
  /!suppressTerms && page === 'register' && \(cfg\.termsHtml \|\| cfg\.termsUrl\)/.test(formShell),
  'the terms consent renders only on the register page, only when configured, and never twice when the two-step form owns it',
);

// ── The editor never accepts a typed image URL ──────────────────────────
check(
  /uploadGateImage/.test(editor),
  'the gate editor must upload images through the server endpoint',
);
check(
  !/\.imageUrl['"`\]]?\s*[:=]\s*[^f]/.test(editor) && !/type="url"[^>]*imageUrl/.test(editor),
  'the gate editor must not take a typed imageUrl (paths come only from upload responses)',
);

if (failures.length > 0) {
  console.error(`gate-pages-config regressions (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log('OK  gate-pages-config: config rides bootstrap/snapshot, no own requests');
console.log('OK  gate-pages-config: page CSS/JS injected as owned nodes and removed on unmount');
console.log('OK  gate-pages-config: modal shares the form shell; no background in the modal');
