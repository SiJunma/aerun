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
const authPagesCss = stripComments(read('../src/styles/auth-pages.css'));
const editor = stripComments(read('../src/components/admin/GatePagesSettings.jsx'));
const gateHandler = stripComments(read('../backend/internal/platform/pocketbase/gate_pages.go'));
const gateMigration = stripComments(read('../backend/internal/migrations/1797500000_gate_pages.go'));
const gateBackgroundMigration = stripComments(read('../backend/internal/migrations/1798000000_gate_background_fields.go'));
const gateDefaultMigration = stripComments(read('../backend/internal/migrations/1798100000_gate_default_images.go'));
const gateResolver = stripComments(read('../src/utils/gatePages.js'));
const dictionary = read('../src/i18n/dictionary.js');
const registerForm = stripComments(read('../src/components/auth/RegisterForm.jsx'));
const maintenancePage = stripComments(read('../src/pages/MaintenancePage.jsx'));

// ── Config comes from bootstrap/snapshot only ───────────────────────────
check(
  /gate\?\.gatePages/.test(formShell) && /settings\?\.gatePages/.test(formShell),
  'GateFormShell must read gatePages from the bootstrap (gate) and the full snapshot (settings)',
);

// ── Shared defaults: the default layer under every page ─────────────────
// The `default` pseudo-page is the ONE source pages inherit from; page
// values are overrides only. Every consumer resolves through the shared
// resolver so the chain cannot drift, terms inherit only onto register,
// and the default card sits on top of the editor tab with its own
// independent file fields.
check(
  /resolveGatePageConfig\(gatePages, page\)/.test(formShell) &&
    /resolveGatePageConfig\(gate\?\.gatePages, pageKey\)/.test(gateShell) &&
    /resolveGatePageConfig\(settings\?\.gatePages, gatePageKey\)/.test(modal) &&
    /resolveGatePageConfig\(gatePages, 'register'\)/.test(registerForm) &&
    /resolveGatePageConfig\(gate\?\.gatePages, 'maintenance'\)/.test(maintenancePage),
  'every gate config consumer must resolve through resolveGatePageConfig (default layer + page overrides)',
);
check(
  /page !== 'register'/.test(gateResolver) && /termsHtml = ''/.test(gateResolver),
  'the resolver must strip terms on every page except register',
);
check(
  /GATE_DEFAULT_KEY/.test(editor) && /isDefault/.test(editor),
  'the gate editor must render the shared-defaults card on top of the tab',
);
check(
  /gateDefaultPageKey/.test(gateHandler) && /gate_image_default/.test(gateDefaultMigration),
  'the server must accept the default pseudo-page and store its images in independent fields',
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
  /layout === 'split' && showImage/.test(formShell) && /onError/.test(formShell),
  'the split layout must require a loadable image and hide a broken image (auto = split with image, else centred)',
);
check(
  /!inModal \? \(cfg\.backgroundUrl/.test(formShell),
  'backgroundUrl must never apply inside the modal (the dialog owns its surface)',
);
check(
  !/login_subtitle_public:[^,]*Google/.test(dictionary) &&
    !/register_subtitle:[^,]*roleplay/.test(dictionary) &&
    !/login_subtitle_public:[^,]*Google/.test(dictionary),
  'auth subtitles must stay provider- and genre-neutral (no hard-coded Google/roleplay)',
);
check(
  /gate-form-shell--has-custom-title/.test(formShell) &&
    /gate-form-shell--has-custom-title \.auth-form__title/.test(authPagesCss),
  'a custom gate title must REPLACE the form default heading (forum name), not stack above it',
);
check(
  !/<div className="ui-card__body/.test(formShell) && /ui-state-page__body/.test(formShell),
  'GateFormShell must not nest a .ui-card__body inside the state-page card (card padding + body padding doubled the frame)',
);
check(
  /gate-form-shell--has-background/.test(formShell) &&
    /align-self:\s*stretch/.test(authPagesCss) &&
    /flex:\s*1 0 auto/.test(authPagesCss) &&
    /gate-shell:has\([^)]*gate-form-shell--has-background/.test(authPagesCss),
  'a configured page background must fill the whole gate viewport (stretch the form shell and drop the outer GateShell padding)',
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

// ── Image slots are independent file fields ─────────────────────────────
// PocketBase deletes the previous file when a single-select FileField is
// replaced. The side image and page background therefore need separate
// fields per page; sharing gate_image_<page> made each upload delete the
// other slot's already-saved file.
check(
  /gate_image_/.test(gateMigration) && /gate_background_/.test(gateBackgroundMigration),
  'gate pages must have separate side-image and background file fields',
);
check(
  /slot/.test(gateHandler) && /gate_background_/.test(gateHandler) && /gate_image_/.test(gateHandler),
  'the gate-image endpoint must select the file field from the closed slot list',
);
check(
  /backgroundUrl/.test(editor) && /background/.test(editor) && /uploadGateImage/.test(editor),
  'the gate editor must send the background slot when uploading backgroundUrl',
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
