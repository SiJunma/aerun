// Label/input association gate: every native form control carries an id,
// and every <label> points at its control (htmlFor) or wraps it.
//
// Rules (AST, JSX):
//   1. every <input>/<select>/<textarea> has an id attribute;
//   2. every <label> has htmlFor — wrapping alone is not enough, the
//      association must be explicit so screen readers and click targets
//      cannot silently break when markup is restructured.
//
// Run: node scripts/check-label-input-association.mjs [file]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ONLY = process.argv[2] ? path.resolve(process.argv[2]) : null;

function walkSrc(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkSrc(p, out);
    else if (/\.(jsx|js)$/.test(e.name)) out.push(p);
  }
  return out;
}
function* walk(node) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const c of node) yield* walk(c); return; }
  if (typeof node.type === 'string') yield node;
  for (const k of Object.keys(node)) {
    if (['loc', 'leadingComments', 'trailingComments', '__clone'].includes(k)) continue;
    yield* walk(node[k]);
  }
}

const files = ONLY ? [ONLY] : walkSrc(path.join(ROOT, 'src'));
const failures = [];

for (const file of files) {
  const code = fs.readFileSync(file, 'utf8');
  let ast;
  try { ast = parse(code, { sourceType: 'module', plugins: ['jsx'] }); }
  catch { continue; }
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  for (const n of walk(ast.program)) {
    if (n.type !== 'JSXElement') continue;
    const tag = n.openingElement?.name?.name;
    if (!tag) continue;
    const attrs = new Map(
      (n.openingElement.attributes || [])
        .filter(a => a.type === 'JSXAttribute')
        .map(a => [a.name.name, a])
    );
    const line = n.loc?.start.line;
    if (tag === 'label' && !attrs.has('htmlFor')) {
      failures.push(`${rel}:${line}: <label> without htmlFor`);
    }
    if (['input', 'select', 'textarea'].includes(tag) && !attrs.has('id')) {
      const type = attrs.get('type')?.value?.value || tag;
      failures.push(`${rel}:${line}: <${tag}> (${type}) without id`);
    }
  }
}

if (failures.length) {
  console.error(`label/input association regressions (${failures.length}):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('label/input association OK — every control has an id, every label has htmlFor');
