// One-off audit: per-file inline style={{ count, Bootstrap utility tokens in
// static className strings, react-bootstrap import flag. Run:
//   node scripts/audit-theme-debt.mjs
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = 'src';
const UTIL =
  /\b(d-(flex|block|inline|none|grid)|flex-(row|column|wrap|fill|grow|shrink)|gap-\d+|m[stbexy]?-\d+|p[stbexy]?-\d+|text-(muted|secondary|warning|danger|success|primary|center|end|start|nowrap|white|body)|fw-(bold|semibold|normal|medium|light)|fs-\d|bg-(primary|secondary|dark|light|white|body|transparent|danger|success|warning|info)|border|rounded|btn|form-(control|select|label|check|group)|table(-\w+)?|card(-body|-header|-footer)?|modal|nav-(link|tabs|item|pill)|container(-fluid)?|position-(absolute|relative|fixed|sticky|static)|align-items-\w+|justify-content-\w+|w-(25|50|75|100)|h-(25|50|75|100)|small|badge|alert|spinner|dropdown-item|overflow-\w+|visually-hidden|ms-auto|me-auto|mx-auto)\b/g;

function walk(dir) {
  const out = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.jsx?$/.test(e) && !p.includes('legacy_backup')) out.push(p);
  }
  return out;
}

const rows = [];
for (const f of walk(ROOT)) {
  const c = readFileSync(f, 'utf8');
  const inline = (c.match(/style=\{\{/g) || []).length;
  const rb = /from\s+['"]react-bootstrap['"]/.test(c);
  const cls = [...c.matchAll(/className="([^"]+)"/g)].map((m) => m[1]).join(' ');
  const utils = (cls.match(UTIL) || []).length;
  if (inline || rb || utils) {
    rows.push({ f: relative('.', f), inline, rb, utils });
  }
}
rows.sort((a, b) => b.inline + b.utils + (b.rb ? 50 : 0) - (a.inline + a.utils + (a.rb ? 50 : 0)));
let ti = 0, tu = 0, nrb = 0;
for (const r of rows) {
  ti += r.inline; tu += r.utils; if (r.rb) nrb++;
  console.log(
    String(r.inline).padStart(3) + ' inline | ' + String(r.utils).padStart(3) +
    ' util-tok | RB:' + (r.rb ? 'Y' : '-') + ' | ' + r.f
  );
}
console.log(`--- ИТОГО файлов с долгом: ${rows.length} | inline style={{: ${ti} | util-токенов (грубо): ${tu} | файлов с RB: ${nrb}`);
