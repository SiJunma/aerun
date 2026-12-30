// Run after tsc. This counts explicit escape hatches, not inferred SDK types.
import { parse } from '@babel/parser';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(root + path, 'utf8');
const manifest = 'scripts/type-coverage.json';
const initial = [
  ['src/api/shared-poll.js', 'createSharedPoll', 'options.fetch', 'any', '()=>Promise<any>'],
  ['src/api/shared-poll.js', 'createSharedPoll', 'options.initialValue', 'any', 'any'],
  ['src/api/shared-poll.js', 'createSharedPoll', 'options.onError', 'any', '(err:any)=>void'],
  ['src/api/unsent-replies.js', 'isTopicUnavailableError', 'err', 'any', 'any'],
  ['src/utils/dates.js', 'toMillis', 'value', '*', '*'],
  ['src/utils/dates.js', 'unreadFloor', 'lastVisitMs', '*', '*'],
  ['src/utils/dates.js', 'unreadFloor', 'registrationAt', '*', '*'],
];
const key = item => JSON.stringify(item);

// Multiset subtraction: a second occurrence at the same site costs another slot.
function excess(items, allowed) {
  const pool = allowed.map(key);
  return items.filter(item => {
    const index = pool.indexOf(key(item));
    if (index < 0) return true;
    pool.splice(index, 1);
    return false;
  });
}

function inspect(file, source, checked) {
  const findings = [];
  const report = (line, kind, owner = '', param = '', type = '') =>
    findings.push({ line, site: [file, owner, param, kind, type] });
  const plugins = [];
  if (/\.[cm]?tsx?$/.test(file)) plugins.push('typescript');
  if (/\.[jt]sx$/.test(file)) plugins.push('jsx');
  const ast = parse(source, { sourceType: 'unambiguous', plugins, attachComment: false });
  function visit(node, onAny = line => report(line, 'any')) {
    if (!node?.type) return;
    if (node.type === 'TSAnyKeyword') onAny(node.loc.start.line);
    if (checked) {
      if (node.type === 'TSNonNullExpression') report(node.loc.start.line, 'non-null');
      if (node.type === 'TSModuleDeclaration' && node.id.value?.includes('*'))
        report(node.loc.start.line, 'ambient wildcard');
      if (['TSAsExpression', 'TSTypeAssertion'].includes(node.type)
          && node.expression.typeAnnotation?.type === 'TSUnknownKeyword')
        report(node.loc.start.line, 'double cast');
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(item => visit(item, onAny));
      else if (child?.type) visit(child, onAny);
    }
  }
  if (plugins.includes('typescript')) visit(ast.program);

  let optedIn = false;
  for (const comment of ast.comments) {
    const { value, loc, end } = comment;
    for (const match of value.matchAll(/@ts-(ignore|nocheck|expect-error|check)\b/gi)) {
      if (match[1].toLowerCase() !== 'check') report(loc.start.line, match[0]);
      else if (loc.start.line === 1 && comment.type === 'CommentLine'
          && /^\s*@ts-check\s*$/.test(value)) optedIn = true;
    }
    if (comment.type !== 'CommentBlock' || !value.startsWith('*')) continue;
    const doc = value.replace(/\r?\n[ \t]*\*[ \t]?/g, '\n');
    const owner = source.slice(end).match(/^\s*(?:export\s+)?(?:const|function)\s+(\w+)/)?.[1] ?? '';
    const tags = /@(param|arg|argument|returns?|type|typedef|property|prop|satisfies|callback|template|this|enum|extends|implements|throws|yields?)\b\s*\{/g;
    for (const tag of doc.matchAll(tags)) {
      const line = loc.start.line + doc.slice(0, tag.index).split('\n').length - 1;
      const start = tag.index + tag[0].length;
      let depth = 1, i = start, quote = '';
      for (; depth && i < doc.length; i++) {
        const ch = doc[i];
        if (quote) {
          if (ch === '\\') i++;
          else if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
        else if (ch === '{') depth++;
        else if (ch === '}') depth--;
      }
      if (depth) throw Error(file + ':' + line + ' unbalanced JSDoc');
      const type = doc.slice(start, i - 1);
      const name = doc.slice(i).match(/^\s*\[?([\w.]+)/)?.[1] ?? '';
      const hit = kind => report(line, kind, owner, name, type.replace(/\s/g, ''));
      if (checked && tag[1] === 'type' && /^\s*\(/.test(source.slice(end))) hit('JSDoc cast');
      // Parse types separately so optional properties and literal strings don't count.
      try {
        const expr = parse('type Value = ' + type, { plugins: ['typescript'] });
        visit(expr.program, () => hit('any'));
      } catch {
        const legacy = [...type.matchAll(/(?:^|[<(|,:&\s])(\*|\?|\bany\b)(?=$|[\s>,|)&[\]])/g)];
        for (const m of legacy) hit(m[1]);
        if (checked && !legacy.length) hit('unsupported JSDoc');
      }
    }
  }
  return { findings, optedIn };
}

function probes() {
  const kinds = source => inspect('probe.ts', source, true).findings.map(f => f.site[3]);
  const tests = [
    ['type X = Promise<any>', 'any'], ['/** @param {*} x */', '*'],
    ['/** @param {?} x */', '?'], ['/** @type {number} */ (response)', 'JSDoc cast'],
    ['const n = x as unknown as number', 'double cast'], ['const n = x!', 'non-null'],
    ['declare module "*"', 'ambient wildcard'],
    ...['@ts-ignore', '@ts-nocheck', '@ts-expect-error'].map(tag => ['// ' + tag, tag]),
  ];
  const rejected = tests.flatMap(([source]) => kinds(source));
  assert.deepEqual(rejected, tests.map(([, expected]) => expected));
  assert.deepEqual(kinds('type T = { field?: unknown }; const anyOf = "@ts-ignore"'), []);
  assert.deepEqual(kinds('/** @param {{ field?: string }} item */'), []);
  const moved = ['new.js', ...initial[0].slice(1)];
  assert.deepEqual(excess([...initial, initial[0]], initial), [initial[0]]);
  assert.deepEqual(excess([moved, ...initial.slice(1)], initial), [moved]);
  console.log('rejected: ' + rejected.join(',') + ',increase,transfer');
  if (rejected.length) process.exitCode = 1;
}

const gitOptions = { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 };
function git(...args) {
  return execFileSync('git', args, gitOptions).trimEnd();
}

function baseline() {
  if (process.env.TYPE_BUDGET_BASE) return git('rev-parse', '--verify', process.env.TYPE_BUDGET_BASE + '^{commit}');
  if (process.env.GITHUB_ACTIONS) {
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    const sha = event.pull_request?.base.sha ?? event.before;
    if (sha && !/^0+$/.test(sha)) {
      assert.match(sha, /^[0-9a-f]{40}$/);
      // actions/checkout fetches only the tip. Fetch just the missing comparison commit.
      if (spawnSync('git', ['cat-file', '-e', sha + '^{commit}'], gitOptions).status !== 0)
        git('fetch', '--no-tags', '--no-write-fetch-head', '--depth=1', 'origin', sha);
      return sha;
    }
    if (git('rev-parse', '--is-shallow-repository') === 'true')
      git('fetch', '--no-tags', '--no-write-fetch-head', '--deepen=1', 'origin', git('rev-parse', 'HEAD'));
    return git('rev-parse', '--verify', 'HEAD^');
  }
  const branch = git('branch', '--show-current');
  if (branch && branch !== 'main') return git('merge-base', 'HEAD', 'origin/main');
  return git('rev-parse', '--verify', 'HEAD');
}

const isImplementation = path => /^src\/(?!contracts\/).*\.[jt]sx?$/.test(path) && !path.endsWith('.d.ts');
const lines = text => text.split('\n').length - Number(text.endsWith('\n'));
function previous(base) {
  const paths = git('ls-tree', '-r', '--name-only', base, '--', 'src', manifest, 'tsconfig.json').split('\n');
  const registry = paths.includes(manifest) ? JSON.parse(git('show', base + ':' + manifest))
    : { checked: [], types: [], projections: [], exceptions: initial };
  const flags = paths.includes('tsconfig.json') ? JSON.parse(git('show', base + ':tsconfig.json')).compilerOptions : {};
  // One git process for all original sources, without creating a checkout.
  const files = paths.filter(p => isImplementation(p) || p.endsWith('.mjs'));
  const input = files.map(p => base + ':' + p + '\n').join('');
  const data = execFileSync('git', ['cat-file', '--batch'], { ...gitOptions, input, encoding: null });
  let offset = 0;
  const sizes = new Map();
  for (const path of files) {
    const end = data.indexOf(10, offset);
    const length = Number(data.toString('ascii', offset, end).split(' ')[2]);
    assert.ok(Number.isInteger(length), 'missing base blob: ' + path);
    sizes.set(path, lines(data.toString('utf8', end + 1, end + 1 + length)));
    offset = end + length + 2;
  }
  return { registry, flags, sizes };
}

function metrics(registry, sizes) {
  const stats = {};
  for (const [label, accept] of [
    ['src', isImplementation],
    ['without dictionary', p => isImplementation(p) && p !== 'src/i18n/dictionary.js'],
    ['auxiliary mjs', p => p.endsWith('.mjs')],
  ]) {
    const files = [...sizes.keys()].filter(accept);
    const checked = files.filter(p => registry.checked.includes(p));
    const loc = list => list.reduce((total, p) => total + sizes.get(p), 0);
    stats[label + ' files'] = [checked.length, files.length];
    stats[label + ' LOC'] = [loc(checked), loc(files)];
  }
  stats['projections'] = [registry.projections.length];
  stats['role variants'] = [registry.projections.reduce((n, p) => n + p.variants.length, 0)];
  stats['complete endpoints'] = [0]; // No full request/response/client chain in phases 0–1.
  stats['legacy exceptions'] = [registry.exceptions.length];
  return stats;
}

function check() {
  const base = baseline();
  const prior = previous(base);
  const current = JSON.parse(read(manifest));
  const config = JSON.parse(read('tsconfig.json'));
  const required = ['strict', 'noEmit', 'isolatedModules', 'verbatimModuleSyntax', 'allowJs', 'resolveJsonModule'];
  if (current.projections.length) required.push('exactOptionalPropertyTypes', 'noUncheckedIndexedAccess', 'noPropertyAccessFromIndexSignature');
  required.push('noImplicitReturns', 'noFallthroughCasesInSwitch');
  for (const [flag, value] of Object.entries(prior.flags)) {
    if (value === true) required.push(flag);
  }
  for (const flag of required) assert.equal(config.compilerOptions[flag], true, flag);
  // Explicit overrides take precedence over strict.
  for (const flag of ['noImplicitAny', 'strictNullChecks', 'strictFunctionTypes', 'strictBindCallApply',
    'strictPropertyInitialization', 'strictBuiltinIteratorReturn', 'noImplicitThis', 'alwaysStrict',
    'useUnknownInCatchVariables'])
    assert.notEqual(config.compilerOptions[flag], false, flag);
  assert.equal(config.compilerOptions.skipLibCheck, false);
  assert.equal(config.compilerOptions.checkJs, false);
  assert.ok(!config.compilerOptions.noCheck && !config.exclude && !config.extends);
  assert.deepEqual(config.include, ['src/**/*.ts', 'src/**/*.tsx', 'scripts/contracts/**/*.ts']);
  assert.deepEqual([...config.files].sort(), [...current.checked].sort());
  for (const field of ['checked', 'types', 'projections']) {
    assert.deepEqual(excess(prior.registry[field], current[field]), [], 'lost coverage: ' + field);
    assert.equal(new Set(current[field].map(key)).size, current[field].length, 'duplicate: ' + field);
  }
  for (const allowed of [initial, prior.registry.exceptions])
    assert.deepEqual(excess(current.exceptions, allowed), [], 'type budget: new or moved exception');
  assert.ok(current.exceptions.length <= 7);
  for (const p of current.projections) {
    assert.ok(current.checked.includes(p.adapter) && current.types.includes(p.contract));
    assert.ok(current.types.includes(p.typeTest) && read(p.goFile).includes('func ' + p.goTest + '('));
    assert.ok(read(p.consumer).includes(p.fn) && read(p.nodeTest).includes(p.fnTest));
    assert.deepEqual(Object.keys(JSON.parse(read(p.fixture))).sort(), [...p.variants].sort());
  }

  const seen = [], types = [], problems = [], sizes = new Map();
  const left = current.exceptions.map(key);
  for (const dir of ['src', 'scripts/contracts']) {
    if (!existsSync(root + dir)) continue;
    for (const rel of readdirSync(root + dir, { recursive: true })) {
      if (!/\.[cm]?[jt]sx?$/.test(rel)) continue;
      const path = dir + '/' + rel.replaceAll('\\', '/');
      const source = read(path);
      const typed = /\.[cm]?tsx?$/.test(path);
      if (typed) types.push(path);
      const checked = typed || current.checked.includes(path);
      const result = inspect(path, source, checked);
      if (result.optedIn) seen.push(path);
      if (dir === 'src') sizes.set(path, lines(source));
      for (const { line, site } of result.findings) {
        const index = left.indexOf(key(site));
        if (checked || index < 0) problems.push(path + ':' + line + ' ' + site[3]);
        else left.splice(index, 1);
      }
    }
  }
  assert.deepEqual(seen.sort(), [...current.checked].sort(), 'missing or unregistered @ts-check');
  assert.deepEqual(types.sort(), [...current.types].sort(), 'unregistered or missing types');
  if (left.length || problems.length) throw Error('type budget: ' + [...problems, ...left.map(x => 'remove stale ' + x)].join('\n'));
  const before = metrics(prior.registry, prior.sizes);
  const after = metrics(current, sizes);
  console.log('Type budget OK | base ' + base.slice(0, 8) + ' | server reference: 339 routes');
  console.table(Object.fromEntries(Object.keys(after).map(k => [k, {
    before: before[k].join('/'), after: after[k].join('/'), delta: after[k][0] - before[k][0],
  }])));
}

if (process.argv[2] === '--probe') probes();
else {
  const child = spawnSync(process.execPath, [process.argv[1], '--probe'], { encoding: 'utf8' });
  assert.equal(child.status, 1, child.stderr);
  assert.equal(child.stdout.trim(), 'rejected: any,*,?,JSDoc cast,double cast,non-null,ambient wildcard,@ts-ignore,@ts-nocheck,@ts-expect-error,increase,transfer', child.stderr);
  check();
}
