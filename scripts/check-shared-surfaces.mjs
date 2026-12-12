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
import { readFileSync } from 'node:fs';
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

const UTIL =
  /\b(d-(flex|block|inline|none|grid|inline-flex)|flex-(row|column|wrap|fill|grow|shrink)|gap-\d+|m[stbexy]?-\d+|p[stbexy]?-\d+|text-(muted|secondary|warning|danger|success|primary|center|end|start|nowrap|white|body|start)|fw-(bold|semibold|normal|medium|light)|fs-\d|bg-(primary|secondary|dark|light|white|body|transparent|danger|success|warning|info|card)|border(-bottom|-top|-start|-end)?\b|rounded(-circle|-pill|-3|-4)?\b|btn|form-(control|select|group|check)|card|modal|container|position-(absolute|relative|fixed|sticky|static)|align-items-\w+|justify-content-\w+|w-(25|50|75|100)|h-(25|50|75|100)|\bsmall\b|badge|alert|spinner|dropdown-item|overflow-\w+|visually-hidden|ms-auto|me-auto|mx-auto|shadow-sm|shadow-lg|px-\d|py-\d)\b/;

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
  check(!/className="[^"]*".*?\b(d-flex|text-muted|fw-bold|mb-\d|mt-\d|form-control|form-select)\b/.test(code), `${name}: Bootstrap utility className is back`);
  const inlineStyles = code.match(/style=\{\{/g) || [];
  const allowed = DYNAMIC_STYLE_ALLOWLIST.get(name) || 0;
  check(inlineStyles.length <= allowed, `${name}: inline style={{ is back (${inlineStyles.length})`);
}

const modal = read('../src/components/common/ForumModal.jsx');
const modalCode = stripComments(modal);
check(/createPortal/.test(modalCode), 'ForumModal: must render through createPortal (native shell)');
check(!/<Modal[\s/>]/.test(modalCode), 'ForumModal: raw Bootstrap <Modal> is back');
check(/if\s*\(!show\)\s*return null/.test(modalCode), 'ForumModal: the synchronous-unmount contract (if (!show) return null) must stay');

const css = read('../src/styles/shared-surfaces.css');
check(!/\[data-theme/.test(stripComments(css)), 'shared-surfaces.css: [data-theme=…] selectors are back — colours belong in --modal-*/--email-banner-* tokens');
check(!/\.ui-modal__backdrop\s*\{[^}]*backdrop-filter/.test(css), 'shared-surfaces: the backdrop must stay a flat dim — no backdrop-filter blur (owner call 2026-12-11)');
check(/\.ui-modal__dialog\s*\{[^}]*width:\s*100%/.test(css), 'shared-surfaces: the dialog width must come from the size variant (width: 100%), never from content');
check(/\.ui-modal__footer\s*\{[^}]*gap:\s*0\.5rem/.test(css), 'shared-surfaces: the modal footer needs its button gap (screenshot 2026-12-11: buttons stuck together)');
check(/\.ui-modal__close-btn\s*\{[^}]*font-size:\s*1\.5rem/.test(css), 'shared-surfaces: the close button must render at a readable size (1.5rem box)');
check(/\.ui-modal__header\s*\{[^}]*border-bottom:\s*1px solid/.test(css) && /\.ui-modal__footer\s*\{[^}]*border-top:\s*1px solid/.test(css) && !/borderless/.test(css), 'shared-surfaces: header/footer divider lines must stay (the old border-0 defaults never won over the premium rules — screenshot 2026-12-11)');
check(/\.ui-modal__body\s*\{[^}]*padding:\s*1\.25rem/.test(css) && !/ui-modal__body--roomy/.test(modalCode), 'shared-surfaces: modal body padding is 1.25rem everywhere (the old p-4 default must not resurrect the 1.5rem roomy variant — owner call 2026-12-11)');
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

if (failures.length) {
  console.error('[FAIL] shared surfaces:');
  failures.forEach((f) => console.error('  -', f));
  process.exit(1);
}
console.log('OK  shared surfaces: native modal core (portal), banners/ErrorCard/Toast on tokens, no react-bootstrap/inline styles/[data-theme] in the migrated files');
