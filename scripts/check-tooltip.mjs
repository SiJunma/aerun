import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { globSync } from 'node:fs';

// Custom tooltips ONLY: the native `title` attribute is banned on DOM
// elements (its OS bubble ignores max-width, theming and timing — the Apply
// hint in CodeEditor rendered as one viewport-wide line). The sanctioned
// component is TooltipTrigger (src/components/common/Tooltip.jsx), which
// portals the shared .tooltip-bubble (max-width 260px, --reaction-tooltip-*
// tokens) and never puts a native title on the child.
//
// This gate fails on any remaining DOM `title=` outside the allowlist:
//   * <iframe> — accessible name of the frame, not a hover hint;
//   * <abbr>   — the expansion is the element's semantics (BBCode [abbr]);
//   * ForumModal dialog div — `aria-label={typeof title === 'string' …}`
//     (a comparison, not an attribute; the parser is pinned to it below).
// Component props named title (ForumModal/SpoilerCard/ConfirmModal/… modal
// headings) are NOT tooltips and stay untouched.
//
// Run: node scripts/check-tooltip.mjs
const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

// Tag scanner with brace/quote awareness (attribute values routinely contain
// `=>` and strings with `>`).
function* openingTags(src) {
  let i = 0;
  const tagStart = /<([A-Za-z][\w.]*)/g;
  let m;
  while ((m = tagStart.exec(src)) !== null) {
    const tag = m[1];
    let j = m.index + m[0].length;
    let depth = 0;
    let quote = null;
    while (j < src.length) {
      const c = src[j];
      if (quote) {
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === '{') {
        depth += 1;
      } else if (c === '}') {
        depth -= 1;
      } else if (c === '>' && depth === 0) {
        break;
      }
      j += 1;
    }
    yield { tag, text: src.slice(m.index, j + 1), line: src.slice(0, m.index).split('\n').length };
    tagStart.lastIndex = j + 1;
  }
}

const ALLOW = new Set(['iframe', 'abbr']);

let failures = 0;
const check = (label, ok) => {
  if (!ok) {
    failures += 1;
    console.error(`FAIL ${label}`);
  }
};

const files = globSync('src/**/*.jsx', { withFileTypes: false })
  .map((p) => `../${p.replaceAll('\\', '/')}`);

const domTitles = [];
for (const file of files) {
  const src = read(file);
  for (const { tag, text, line } of openingTags(src)) {
    if (!/^[a-z]/.test(tag)) continue;
    if (ALLOW.has(tag)) continue;
    // `typeof title` comparisons (ForumModal aria-label) are not attributes.
    const cleaned = text.replace(/typeof\s+title\b/g, 'typeof __TITLE_EXPR__');
    if (/(?<![\w-])title\s*=/.test(cleaned)) {
      domTitles.push(`${file.replace('../src/', 'src/')}:${line} <${tag}>`);
    }
  }
}

// Every TooltipTrigger usage must come with its import — a wrap without an
// import is a runtime ReferenceError (DesignsTab shipped exactly that).
const missingImports = files.filter((file) => {
  const src = read(file);
  return src.includes('<TooltipTrigger') && !/import\s*\{[^}]*TooltipTrigger[^}]*\}\s*from\s*['"][^'"]*common\/Tooltip['"]/.test(src) && !/import\s*\{[^}]*TooltipTrigger[^}]*\}\s*from\s*['"]\.\/Tooltip['"]/.test(src);
});
check('every TooltipTrigger usage imports the component', missingImports.length === 0);
if (missingImports.length) {
  for (const where of missingImports) console.error(`  TooltipTrigger without import in ${where.replace('../src/', 'src/')}`);
}

check('no DOM title outside the iframe/abbr allowlist', domTitles.length === 0);
if (domTitles.length) {
  for (const where of domTitles) console.error(`  DOM title at ${where}`);
}

const tooltipModule = read('../src/components/common/Tooltip.jsx');
check('TooltipTrigger exists and portals the shared bubble', tooltipModule.includes('export function TooltipTrigger') && tooltipModule.includes('className="tooltip-bubble tooltip-bubble--fixed"') && tooltipModule.includes("createPortal"));
check('TooltipTrigger never stamps a native title on the child', !/cloneElement[\s\S]{0,400}title\s*:/.test(tooltipModule) && !tooltipModule.includes('title={'));
// Activation dismisses the bubble and keeps it down: a tap/click usually
// opens a modal or dropdown, and the bubble sits above both (owner,
// 2026-12-28, painful on mobile).
check('TooltipTrigger dismisses on activation', tooltipModule.includes('onPointerDown={dismissForActivation}') && tooltipModule.includes('suppressedRef'));

const indexCss = read('../src/index.css');
check('bubble width is capped (max-width 260px)', /\.tooltip-bubble \{[^}]*max-width:\s*260px/.test(indexCss));

const uiCss = read('../src/styles/ui.css');
check('tooltip host creates no box of its own (display: contents)', /\[data-tooltip-host\] \{\s*display: contents;/.test(uiCss));

const button = read('../src/components/common/Button.jsx');
check('Button routes hints through TooltipTrigger and drops native title', button.includes('TooltipTrigger') && /title:\s*_title/.test(button));

const codeEditor = read('../src/components/admin/CodeEditor.jsx');
check('CodeEditor Apply uses the custom tooltip', codeEditor.includes('<TooltipTrigger content={t(applyHintKey)}') && codeEditor.includes("applyHintKey = 'admin.designs.apply_preview_hint'") && !/(?<![\w-])title\s*=/.test(codeEditor.replace(/typeof\s+title\b/g, '')));

if (failures) {
  console.error(`tooltip check FAILED (${failures})`);
  process.exit(1);
}
console.log('tooltip OK - custom TooltipTrigger everywhere, native DOM title banned outside iframe/abbr, bubble capped at 260px');
