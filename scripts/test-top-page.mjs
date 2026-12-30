import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock, test } from 'node:test';

const read = name => JSON.parse(readFileSync(new URL(
  `../backend/internal/platform/pocketbase/testdata/contracts/${name}.json`, import.meta.url,
), 'utf8'));
const examples = read('tops');
const calls = [];
let response;
mock.module('../src/api/pocketbase.js', { namedExports: {
  sendApi: async (...args) => {
    calls.push(args);
    if (response === examples.disabled) throw response;
    return response;
  },
} });
const { fetchTops, projectTops, TOP_CATALOG, topTitleKey } = await import('../src/api/tops.js');

test('all 16 tops match the Go catalog in order, with empty system mapped to null', () => {
  const catalog = read('tops-catalog');
  assert.equal(catalog.length, 16);
  assert.deepEqual(TOP_CATALOG, catalog.map(([id, system]) => ({ id, system: system === '' ? null : system })));
  assert.equal(topTitleKey('prev-week-all'), 'tops.prev_week_all');
});

test('projects /tops without dropping staff, periods, empty entries or own place', async () => {
  const isKnown = id => TOP_CATALOG.some(row => row.id === id);
  for (const sample of [examples.guest, examples.member, examples.zero, examples.private, examples.absent, null]) {
    response = sample;
    const expected = structuredClone(sample?.blocks ?? []);
    const view = await fetchTops().then(projectTops);
    assert.deepEqual(calls.splice(0), [['/api/aerun/tops']]);
    assert.deepEqual(view, { blocks: expected });
    for (const block of view.blocks) {
      assert.ok(isKnown(block.id));
      if (block.id === 'staff') {
        assert.ok(!('entries' in block) && !('mine' in block));
        for (const { group, members } of block.groups) {
          assert.ok(['admins', 'moderators'].includes(group));
          for (const member of members)
            assert.ok((group === 'admins' ? ['root', 'admin'] : ['moderator']).includes(member.role));
        }
      } else if (block.id === 'week-all' || block.id === 'month-all') {
        assert.equal(block.period.kind, block.id.split('-')[0]);
      } else {
        assert.ok(!('period' in block));
      }
    }
  }
  response = examples.disabled;
  await assert.rejects(fetchTops().then(projectTops), err => err === response && err.status === 404);
  assert.deepEqual(calls.splice(0), [['/api/aerun/tops']]);
});
