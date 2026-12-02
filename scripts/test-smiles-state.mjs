// Regression tests for smiles customization: URL resolution, state merging
// (default wins on collision), custom URL validation, and UI hygiene
// (no react-bootstrap, no inline style={{...}}, no Bootstrap utility classes
// in SmilesPicker.jsx / SmilesTab.jsx).
//
// Run: node --test --experimental-test-module-mocks scripts/test-smiles-state.mjs
import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

mock.module('../src/api/pocketbase.js', {
  namedExports: {
    pbUrl: 'http://127.0.0.1:8090',
    sendApi: async () => ({}),
  },
});

const {
  resolveSmileUrl,
  validateCustomSmileUrl,
  buildSmilesState,
  DEFAULT_USER_SMILE_GROUP,
} = await import('../src/api/smiles.js');

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('resolveSmileUrl', () => {
  it('prefixes /api/ PocketBase file paths with pbUrl', () => {
    assert.equal(
      resolveSmileUrl('/api/files/col1/rec1/smile.png'),
      'http://127.0.0.1:8090/api/files/col1/rec1/smile.png'
    );
  });

  it('keeps /smiles/ public static paths relative to the frontend origin', () => {
    assert.equal(
      resolveSmileUrl('/smiles/jcdragon/48166312_jcdragon.gif'),
      '/smiles/jcdragon/48166312_jcdragon.gif'
    );
  });

  it('passes external http(s) URLs through unchanged', () => {
    assert.equal(
      resolveSmileUrl('https://cdn.example.com/sticker.webp?v=2'),
      'https://cdn.example.com/sticker.webp?v=2'
    );
  });
});

describe('validateCustomSmileUrl', () => {
  it('accepts valid http/https image URLs', () => {
    assert.equal(validateCustomSmileUrl('https://example.com/a.png').ok, true);
    assert.equal(validateCustomSmileUrl('http://example.com/b.GIF?size=1').ok, true);
    assert.equal(validateCustomSmileUrl('https://example.com/c.webp').ok, true);
    assert.equal(validateCustomSmileUrl('https://example.com/d.jpeg').ok, true);
  });

  it('rejects javascript:, data:, non-image URLs, and oversized URLs', () => {
    assert.equal(validateCustomSmileUrl('javascript:alert(1)').ok, false);
    assert.equal(validateCustomSmileUrl('data:image/png;base64,AAA').ok, false);
    assert.equal(validateCustomSmileUrl('https://example.com/page.html').ok, false);
    assert.equal(validateCustomSmileUrl(`https://example.com/${'a'.repeat(2040)}.png`).ok, false);
  });
});

describe('buildSmilesState', () => {
  it('merges default and user smiles with default winning on code collision', () => {
    const defaultGroups = [
      {
        id: 'g1',
        name: 'Possum',
        slug: 'possum',
        items: [
          { id: 'd1', code: '[possumhappy]', image_url: '/smiles/possum/possumhappy.png' },
          { id: 'd2', code: '[uploaded]', image_url: '/api/files/smile_items/d2/smile.gif' },
        ],
      },
    ];
    const userSmiles = [
      { id: 'u1', group_name: '', image_url: 'https://example.com/override.png', code: '[possumhappy]' },
      { id: 'u2', group_name: 'Cats', image_url: 'https://example.com/cat.gif', code: '[cat]' },
    ];

    const state = buildSmilesState(defaultGroups, userSmiles);
    assert.equal(state.smilesMap['[possumhappy]'], '/smiles/possum/possumhappy.png');
    assert.equal(state.smilesMap['[uploaded]'], 'http://127.0.0.1:8090/api/files/smile_items/d2/smile.gif');
    assert.equal(state.smilesMap['[cat]'], 'https://example.com/cat.gif');
    assert.equal(state.conflictingUserSmileIds.has('u1'), true);
    assert.equal(state.conflictingUserSmileIds.has('u2'), false);
    assert.equal(state.userGroups.length, 2);
    assert.equal(state.userGroups[0].name, DEFAULT_USER_SMILE_GROUP);
    assert.equal(state.userGroups[1].name, 'Cats');
  });
});

describe('Smiles UI hygiene', () => {
  it('SmilesPicker.jsx and SmilesTab.jsx use zero react-bootstrap, inline styles, or Bootstrap utilities', () => {
    for (const rel of ['../src/components/common/SmilesPicker.jsx', '../src/components/admin/SmilesTab.jsx']) {
      const src = read(rel);
      assert.equal(/from\s*['"]react-bootstrap['"]/.test(src), false, `${rel} must not import react-bootstrap`);
      assert.equal(/style=\{\{/.test(src), false, `${rel} must not use inline styles`);
      assert.equal(/\b(d-flex|gap-2|p-2|mb-\d|mt-\d|fw-bold|text-muted)\b/.test(src), false, `${rel} must not use Bootstrap utility classes`);
    }
  });
});
