// Shared-surfaces gate: the modal core and the global chrome stay native.
//
// ForumModal is the ONLY sanctioned modal shell — and since the theming
// migration it is a native portal (.ui-modal* in shared-surfaces.css), not
// react-bootstrap. This gate pins that whole surface: no react-bootstrap
// imports, no inline style={{ objects and no Bootstrap utility class names
// in the migrated files, no [data-theme=…] selectors in the module (colours
// come from --modal-*/--connection-banner-*/--email-banner-*/--error-card-*
// /--toast-* tokens), and the module loaded from main.jsx. The one allowed
// dynamic style is AvatarUploader's CSS-variable size (data, not paint).
//
// Run: node scripts/check-shared-surfaces.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const FILES = [
  '../src/components/common/ForumModal.jsx',
  '../src/components/common/ConfirmModal.jsx',
  '../src/components/common/ConnectionStatusBanner.jsx',
  '../src/components/common/EmailVerificationBanner.jsx',
  '../src/components/common/ErrorCard.jsx',
  '../src/components/common/UnsentReplyNotice.jsx',
  '../src/components/common/AvatarUploader.jsx',
  '../src/components/common/ReputationHoverPreview.jsx',
  '../src/components/common/ForumCharacterBadge.jsx',
  '../src/components/common/PostVotersModal.jsx',
  '../src/components/common/RealtimeStatusBanner.jsx',
  '../src/components/modals/AuthModal.jsx',
  '../src/components/modals/BannedLogoutModal.jsx',
  '../src/components/modals/DeletedLogoutModal.jsx',
  '../src/components/modals/MaintenanceLogoutModal.jsx',
  '../src/components/modals/MoveTopicsModal.jsx',
  '../src/components/modals/MovePostsModal.jsx',
  '../src/components/modals/UnsentReplyModal.jsx',
  '../src/components/auth/ForgotPasswordForm.jsx',
  '../src/contexts/ToastProvider.jsx',
];

// Bootstrap utility detection, token-anchored. The old wide regex matched
// substrings inside the project's own class names (post-voter-card,
// role-badge, ui-modal__close-btn) and — worse — was never actually run:
// the live check was a narrow alternation that let text-center through.
// Instead: extract the static tokens of every className literal / template
// (dynamic ${…} parts are dropped) and test each token against anchored
// utility patterns, so own names that merely CONTAIN a utility word
// (error-card__title, move-posts__badge, email-verification-btn-primary)
// never false-positive, while a real utility token always fails.
const UTIL_TOKEN =
  /^(d-(flex|block|inline|inline-block|inline-flex|grid|none|table|table-cell)|flex-(row|column|wrap|nowrap|fill|grow-\d|shrink-\d)|gap-\d+|row-gap-\d+|column-gap-\d+|[mp][stbexy]?-(0|1|2|3|4|5|auto)|text-(muted|secondary|warning|danger|success|primary|info|center|end|start|nowrap|white|body|dark|light|decoration-none|uppercase|lowercase|capitalize)|fw-(bold|semibold|normal|medium|light|bolder|lighter)|fs-[1-6]|bg-(primary|secondary|dark|light|white|body|transparent|danger|success|warning|info)|border|border-(bottom|top|start|end|0|primary|secondary|danger|success|warning|info|dark|light|white)|rounded|rounded-(circle|pill|0|1|2|3|4|5)|btn|btn-(primary|secondary|success|danger|warning|info|light|dark|link|sm|lg|outline-\w+)|form-(control|select|group|check|label|text)|card|modal|container|container-fluid|row|col|col-\d+|position-(absolute|relative|fixed|sticky|static)|align-(items|self|content)-\w+|justify-content-\w+|[wh]-(25|50|75|100|auto)|small|badge|alert|alert-\w+|spinner-(border|grow)|dropdown-(item|menu|toggle)|overflow-(auto|hidden|visible|scroll)|visually-hidden|float-(start|end|none)|order-\d+|opacity-(0|25|50|75|100)|shadow|shadow-(sm|lg|none)|img-fluid|text-truncate|stretched-link|pe-none|user-select-none)$/;

const classNameTokens = (code) => {
  const tokens = [];
  const attr = /className=(?:"([^"]*)"|'([^']*)'|\{`([^`]*)`\}|\{'([^']*)'\}|\{"([^"]*)"\})/g;
  for (const match of code.matchAll(attr)) {
    const value = match.slice(1).find((group) => group !== undefined) || '';
    // Template dynamics carry state classes (is-active, ui-toast--${type});
    // only the static text around them is class-name evidence.
    tokens.push(...value.replace(/\$\{[^}]*\}/g, ' ').split(/\s+/).filter(Boolean));
  }
  return tokens;
};

const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

const stripComments = (src) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const DYNAMIC_STYLE_ALLOWLIST = new Map([
  // AvatarUploader: the preview size is a prop (CSS variable, not paint).
  ['AvatarUploader.jsx', 1],
  // ReputationHoverPreview: the popover anchor (left/top/transform) is
  // computed per hover — positioning data, like ForumBackground's opacity.
  ['ReputationHoverPreview.jsx', 1],
]);

for (const rel of FILES) {
  const code = read(rel);
  const name = rel.split('/').pop();
  check(!/from\s+['"]react-bootstrap['"]/.test(code), `${name}: react-bootstrap import is back`);
  const utilities = classNameTokens(code).filter((token) => UTIL_TOKEN.test(token));
  check(utilities.length === 0, `${name}: Bootstrap utility className is back (${[...new Set(utilities)].join(', ')})`);
  const inlineStyles = code.match(/style=\{\{/g) || [];
  const allowed = DYNAMIC_STYLE_ALLOWLIST.get(name) || 0;
  check(inlineStyles.length <= allowed, `${name}: inline style={{ is back (${inlineStyles.length})`);
}

const modal = read('../src/components/common/ForumModal.jsx');
const modalCode = stripComments(modal);
check(/createPortal/.test(modalCode), 'ForumModal: must render through createPortal (native shell)');
check(!/<Modal[\s/>]/.test(modalCode), 'ForumModal: raw Bootstrap <Modal> is back');
check(/if\s*\(!show\)\s*return null/.test(modalCode), 'ForumModal: the synchronous-unmount contract (if (!show) return null) must stay');
check(/onHideRef\.current = onHide/.test(modalCode) && /backdropRef\.current = backdrop/.test(modalCode), 'ForumModal: onHide/backdrop must be read through refs (inline onHide identity must not re-run the stack effect)');
check(/\}, \[show, stackEntry\]\);/.test(modalCode) && !/\[show, backdrop, onHide/.test(modalCode), 'ForumModal: the stack-registration effect must depend on [show, stackEntry] only — a parent re-render must not re-register the modal or steal focus');
check(!/onKeyDown=\{handleKeyDown\}/.test(modalCode), 'ForumModal: no duplicate React onKeyDown on the wrapper — the document handler with the top-of-stack check owns Escape');

const css = read('../src/styles/shared-surfaces.css');
check(!/\[data-theme/.test(stripComments(css)), 'shared-surfaces.css: [data-theme=…] selectors are back — colours belong in --modal-*/--email-banner-* tokens');
check(!/\.ui-modal__backdrop\s*\{[^}]*backdrop-filter/.test(css), 'shared-surfaces: the backdrop must stay a flat dim — no backdrop-filter blur (owner call 2026-12-11)');
check(/\.ui-modal__dialog\s*\{[^}]*width:\s*100%/.test(css), 'shared-surfaces: the dialog width must come from the size variant (width: 100%), never from content');
check(/\.ui-modal__footer\s*\{[^}]*gap:\s*0\.5rem/.test(css), 'shared-surfaces: the modal footer needs its button gap (screenshot 2026-12-11: buttons stuck together)');
check(/\.ui-modal__close-btn\s*\{[^}]*width:\s*2\.75rem/.test(css) && /\.ui-modal__close-btn svg\s*\{[^}]*width:\s*28px/.test(css), 'shared-surfaces: the close button must render at a readable size (2.75rem hit box, 28px glyph)');
check(/\.ui-modal__header\s*\{[^}]*border-bottom:\s*1px solid/.test(css) && /\.ui-modal__footer\s*\{[^}]*border-top:\s*1px solid/.test(css) && !/borderless/.test(css), 'shared-surfaces: header/footer divider lines must stay (the old border-0 defaults never won over the premium rules — screenshot 2026-12-11)');
check(/\.ui-modal__body\s*\{[^}]*padding:\s*1\.25rem/.test(css) && !/ui-modal__body--roomy/.test(modalCode), 'shared-surfaces: modal body padding is 1.25rem everywhere (the old p-4 default must not resurrect the 1.5rem roomy variant — owner call 2026-12-11)');
check(/\.auth-modal__body\s*\{[^}]*padding:\s*1\.5rem/.test(css), 'shared-surfaces: the auth modal body keeps its top inset (the old Bootstrap pt-0 made the form/image butt against the header divider — reported 2026-12-12)');
check(/\.ui-modal__body\s*\{[^}]*overflow-y:\s*auto/.test(css) && /\.ui-modal__body\s*\{[^}]*min-height:\s*0/.test(css), 'shared-surfaces: tall modal bodies must scroll inside the body (header/footer pinned) — not on the whole page (owner call 2026-12-11)');
check(/\.ui-modal__content\s*\{[^}]*max-height:\s*calc\(100dvh/.test(css), 'shared-surfaces: the whole modal shell must be capped to the viewport — a body-only cap still lets centered tall cards overflow above the viewport, unreachable by scroll (owner call 2026-12-11)');
check(/--modal-backdrop-bg:\s*rgba\(0, 0, 0, 0\.5\)/.test(read('../src/styles/theme-variables.css')), 'theme-variables: the modal dim stays at the Bootstrap 0.5, not 0.7 (owner call 2026-12-11)');
check(/\.ui-modal__content\s*\{[^}]*background-color:\s*var\(--modal-content-bg\)/.test(css), 'shared-surfaces: .ui-modal__content must read --modal-content-bg');
check(/\.connection-status-banner\s*\{[^}]*background-color:\s*var\(--connection-banner-bg\)/.test(css), 'shared-surfaces: connection banner must read --connection-banner-bg');
check(/\.email-verification-banner\s*\{[^}]*background:\s*var\(--email-banner-bg\)/.test(css), 'shared-surfaces: email banner must read --email-banner-bg');
check(/\.error-card__accent\s*\{[^}]*background:\s*var\(--error-card-accent\)/.test(css), 'shared-surfaces: error card accent must read --error-card-accent');
check(/\.ui-toast--success\s*\{[^}]*border-left-color:\s*var\(--toast-success\)/.test(css), 'shared-surfaces: toast success must read --toast-success');

const main = read('../src/main.jsx');
check(/import\s+'\.\/styles\/shared-surfaces\.css'/.test(main), 'main.jsx: shared-surfaces.css must be loaded');

const tokens = read('../src/styles/theme-variables.css');
for (const name of ['--modal-content-bg', '--modal-backdrop-bg', '--move-post-hover-bg', '--rep-preview-bg', '--email-banner-bg', '--connection-banner-bg', '--error-card-accent', '--toast-success', '--avatar-uploader-progress-bg']) {
  check(tokens.includes(name + ':'), `theme-variables.css: ${name} token missing`);
}

// Modal footer button standard: Cancel/Close is ui-btn--outline-secondary,
// the main action ui-btn--primary, a destructive action ui-btn--danger-solid.
// The paint lives in those ui-btn variants — shared-surfaces.css must not
// grow a footer repaint block again, and no footer button may carry a
// straggler variant (link/ghost/secondary/outline-danger/outline-warning/
// ghost-danger). The editor footers use the topic-btn family via
// <Button variant=…> and are not ui-btn markup, so they are out of scope.
check(!/\.ui-modal__footer\s+\.ui-btn/.test(stripComments(css)),
  'shared-surfaces: modal footer repaint block is back — footer buttons carry the standard ui-btn variant classes instead');
const FOOTER_BANNED = new Set([
  'ui-btn--link', 'ui-btn--ghost', 'ui-btn--secondary',
  'ui-btn--outline-danger', 'ui-btn--outline-warning', 'ui-btn--danger',
]);
// Extract a footer={…} / const footer = (…); segment by brace balance,
// skipping string/template contents (template ${…} re-enters code).
const footerSegment = (code, start) => {
  let depth = 0;
  let i = start;
  while (i < code.length) {
    const ch = code[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      i += 1;
      while (i < code.length && code[i] !== ch) {
        if (code[i] === '\\') i += 1;
        else if (ch === '`' && code[i] === '$' && code[i + 1] === '{') {
          depth += 1;
          i += 1;
          break;
        }
        i += 1;
      }
      i += 1;
      continue;
    }
    if (ch === '{' || ch === '(') depth += 1;
    else if (ch === '}' || ch === ')') {
      depth -= 1;
      if (depth === 0) return code.slice(start, i + 1);
    }
    i += 1;
  }
  return code.slice(start);
};
const walkJsx = (dir) => readdirSync(new URL(dir, import.meta.url), { withFileTypes: true })
  .flatMap((entry) => (entry.isDirectory()
    ? walkJsx(`${dir}${entry.name}/`)
    : entry.name.endsWith('.jsx') ? [`${dir}${entry.name}`] : []));
for (const rel of walkJsx('../src/')) {
  const code = read(rel);
  for (const match of code.matchAll(/footer=\{|const footer = \(/g)) {
    const open = match.index + match[0].length - 1;
    const segment = footerSegment(code, open);
    for (const token of classNameTokens(segment)) {
      check(!FOOTER_BANNED.has(token),
        `${rel.replace('../', '')}: modal footer button carries "${token}" — the footer standard is ui-btn--outline-secondary / ui-btn--primary / ui-btn--danger-solid`);
    }
  }
  // Modals that render their actions inline instead of through the footer
  // prop (UnsentReplyModal's __actions row) are the same surface: the
  // neutral action is outline-secondary there too, never the pale
  // secondary/ghost/link variants whose mixed looks the old repaint block
  // used to mask. In-body text links (auth switch, move-posts toggle) are
  // not action rows and stay out of scope.
  if (rel.includes('/modals/')) {
    for (const match of code.matchAll(/className="[^"]*__actions[^"]*"/g)) {
      const segment = code.slice(match.index, match.index + 2000);
      for (const token of classNameTokens(segment)) {
        check(!FOOTER_BANNED.has(token) || token === 'ui-btn--outline-danger',
          `${rel.replace('../', '')}: modal actions button carries "${token}" — the modal action standard is ui-btn--outline-secondary / ui-btn--primary / ui-btn--danger-solid`);
      }
    }
  }
}

if (failures.length) {
  console.error('[FAIL] shared surfaces:');
  failures.forEach((f) => console.error('  -', f));
  process.exit(1);
}
console.log('OK  shared surfaces: native modal core (portal), banners/ErrorCard/Toast on tokens, no react-bootstrap/inline styles/[data-theme] in the migrated files');
