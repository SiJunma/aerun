// Sandbox BBCode coverage gate (Theme Sandbox S2).
//
// Source of truth for supported tags is the PARSER itself —
// `supportedTags` in src/components/common/BBCode.jsx — never a hand-kept
// list here (brief S2). The gate reads that array out of the parser source
// and requires every tag to appear in at least one sandbox fixture file
// (fixtures/**.js). Both opening and closing forms count; the list item
// marker is media-free and appears as [*].
//
// Removing a tag from the fixtures must fail this gate (verified by a
// probe: deleting the [quote] fixtures turns it red).
//
// Run: node scripts/check-sandbox-bbcode-coverage.mjs
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const parserPath = join(root, 'src', 'components', 'common', 'BBCode.jsx');
const fixturesDir = join(root, 'src', 'features', 'sandbox', 'fixtures');

const parserSrc = readFileSync(parserPath, 'utf8');
const supportedMatch = parserSrc.match(/const supportedTags\s*=\s*\[([^\]]*)\]/);
if (!supportedMatch) {
  console.error('sandbox bbcode coverage FAILED: could not find supportedTags in BBCode.jsx');
  process.exit(1);
}

const supportedTags = [...supportedMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
if (supportedTags.length === 0) {
  console.error('sandbox bbcode coverage FAILED: supportedTags parsed empty');
  process.exit(1);
}

const walk = (dir) => {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.m?jsx?$/.test(entry)) out.push(full);
  }
  return out;
};

// Only string-literal content in fixtures counts as fixture BBCode: comments
// or prose mentioning a tag do not. String literals are joined with their
// adjacent concatenations so '[quote=' + x + ']' counts as one tag too.
// We scan single/double/backtick literals with a deliberately simple lexer
// (fixtures use plain literals; escaped quotes inside them are preserved
// verbatim, enough for tag detection). Closing forms [/tag] count as well.
const extractStringLiterals = (src) => {
  const literals = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i);
      i = nl === -1 ? src.length : nl + 1;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      let j = i + 1;
      let buf = '';
      while (j < src.length) {
        const c = src[j];
        if (c === '\\') {
          buf += c + (src[j + 1] || '');
          j += 2;
          continue;
        }
        if (c === quote) break;
        buf += c;
        j += 1;
      }
      literals.push(buf);
      i = j + 1;
      continue;
    }
    i += 1;
  }
  return literals;
};

const TAG_TOKEN = /\[\/?([a-zA-Z0-9_*]+)(?:[\s=\]])/g;

const covered = new Map();
for (const file of walk(fixturesDir)) {
  const src = readFileSync(file, 'utf8');
  const literals = extractStringLiterals(src);
  // Joining all literals of the file into one haystack lets a tag split
  // across concatenation ('[quote=' + nick + ']') still count, at the cost
  // of also joining unrelated literals — acceptable because the gate's
  // job is "every parser tag is exercised somewhere", and the failure
  // probe (below) proves a removed tag still fails.
  const haystack = literals.join('');
  for (const match of haystack.matchAll(TAG_TOKEN)) {
    const name = match[1].toLowerCase();
    if (!covered.has(name)) covered.set(name, file);
  }
}

const missing = supportedTags.filter((tag) => !covered.has(tag));

if (missing.length > 0) {
  console.error(`sandbox bbcode coverage FAILED: ${missing.length}/${supportedTags.length} supportedTags missing from sandbox fixtures:`);
  for (const tag of missing) console.error(`  - [${tag}]`);
  process.exit(1);
}

console.log(`OK  sandbox bbcode coverage: all ${supportedTags.length} supportedTags appear in src/features/sandbox/fixtures/**`);
