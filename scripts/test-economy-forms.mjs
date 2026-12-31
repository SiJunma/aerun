import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createServer } from 'vite';
import { ruleDraft, ruleRequest } from '../src/components/admin/gamification/ruleForm.js';
import { awardBody, awardToggle } from '../src/components/admin/gamification/awardForm.js';
import { goodBody, repairGoodLink } from '../src/components/admin/gamification/goodForm.js';

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const section = name => source('src/components/admin/gamification/' + name + 'Section.jsx');

async function exercise(t, name, path, field, methods, build) {
  const fixture = part => JSON.parse(source('backend/internal/platform/pocketbase/testdata/contracts/economy-' + name + '-' + part + '.json'));
  const server = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const api = await server.ssrLoadModule('/src/api/economy.js');
  const [list, create, update] = methods.map(method => api[method]);
  const { saved, empty, denied } = fixture('list');
  const { patch, conflict } = fixture('patch');
  const row = saved.items[0];
  const [post, edit] = build(fixture('create').create, patch.original ?? row);
  const keys = new Set();
  const calls = [];
  let reply, status;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, options]);
    return Response.json(reply, { status });
  });
  async function check(request, method, body, response, code) {
    reply = response;
    status = code;
    if (code >= 400) await assert.rejects(request(), { status: code });
    else assert.deepEqual(await request(), response);
    assert.equal(calls.length, 1);
    const [url, options] = calls.shift();
    const suffix = method === 'PATCH' ? '/' + (patch.original ?? row).id : '';
    assert.equal(url, 'http://127.0.0.1:8090/api/aerun/admin/' + path + suffix);
    assert.equal(options.method ?? 'GET', method);
    const key = options.headers['Idempotency-Key'];
    if (body === undefined) {
      assert.equal(options.body, undefined);
      assert.equal(key, undefined);
      return;
    }
    assert.deepEqual(JSON.parse(options.body), body);
    assert.match(key, /^idem_[a-zA-Z0-9_-]+$/);
    assert.ok(!keys.has(key));
    keys.add(key);
  }
  await check(list, 'GET', undefined, { ...empty, request_id: 'empty' }, 200);
  await check(list, 'GET', undefined, {}, denied.status);
  await check(() => create(post), 'POST', fixture('create').create.body, { [field]: row, request_id: 'post' }, 201);
  await check(list, 'GET', undefined, { ...saved, request_id: 'list' }, 200);
  await check(() => update(edit), 'PATCH', patch.body, { [field]: patch.saved, request_id: 'edit' }, 200);
  if (name === 'goods') {
    assert.match(section('Shop'), /onChange=\{set\('definitionId'\)\}/);
    assert.match(section('Shop'), /updateAdminGood\(repairGoodLink\(good, repair.definitionId\)\)/);
    const examples = JSON.parse(source('backend/internal/platform/pocketbase/testdata/contracts/economy-delivery.json'));
    for (const kind of ['item', 'award']) {
      const definitionId = kind + '-example';
      const body = goodBody({ kind, definitionId, titleEn: 'Shop', price: '1', stock: '2' });
      await check(() => create(body), 'POST', examples[kind], { good: { ...examples[kind], id: kind } }, 201);
      const patch = { [kind + '_def_id']: definitionId };
      await check(() => update(repairGoodLink({ ...row, kind }, definitionId)), 'PATCH', patch, { good: row }, 200);
    }
    assert.deepEqual(goodBody({ definitionId: 'stale' }), goodBody({}));
    assert.throws(() => goodBody({ kind: 'award', definitionId: ' ' }));
    assert.throws(() => goodBody({ kind: 'item' }));
  }
  if (name === 'awards') {
    const changed = { ...row, title: { en: 'Renamed' }, sort_order: 7 };
    for (const enabled of [true, false]) {
      await check(() => update(awardToggle(row, enabled)), 'PATCH', { enabled },
        { award_def: { ...changed, enabled }, request_id: 'toggle' }, 200);
    }
  }
  if (conflict) await check(() => update(edit), 'PATCH', patch.body, {}, conflict.status);
}

test('economy goods', t => exercise(t, 'goods', 'shop/goods', 'good',
  ['fetchAdminGoods', 'createAdminGood', 'updateAdminGood'], ({ kinds }, row) => {
    assert.match(section('Shop'), /createAdminGood\(goodBody\(goodForm\)\)/);
    const options = section('Shop').match(/options=\{(\[[^\]]+\])/)[1];
    assert.deepEqual(JSON.parse(options.replaceAll("'", '"')), kinds);
    const body = goodBody({ titleEn: 'Frame', price: '10', stock: '2', fieldKey: 'frame', fieldValue: 'blue', enabled: false });
    return [body, { ...body, id: row.id, enabled: true }];
  }));

test('economy rules', t => exercise(t, 'rules', 'economy/rules', 'rule',
  ['fetchAdminRules', 'createRule', 'updateRule'], (_, original) => {
    const triggers = section('Rules').match(/const triggers = (\[[^\]]+\])/)[1];
    assert.deepEqual(JSON.parse(triggers.replaceAll("'", '"')), ['post_created', 'topic_created']);
    assert.equal(original.trigger, 'post_created');
    assert.equal(original.moderated, false);
    const snapshot = structuredClone(original);
    const draft = { ...ruleDraft(original), titleEn: 'New' };
    const change = ruleRequest(draft);
    assert.deepEqual(original, snapshot);
    assert.deepEqual(change, { id: original.id, version: original.version, title: { en: 'New' } });
    return [ruleRequest({ titleEn: 'Start', trigger: 'topic_created', reward: '5', enabled: false }), change];
  }));

test('economy awards', t => exercise(t, 'awards', 'economy/awards', 'award_def',
  ['fetchAdminAwardDefs', 'createAwardDef', 'updateAwardDef'], (_, row) => {
    assert.match(section('Rewards'), /const payload = awardBody\(awardForm\)/);
    assert.match(section('Rewards'), /updateAwardDef\(awardToggle\(d, next\)\)/);
    const base = { titleEn: 'Winner', secret: true, enabled: false, levels: [{ titleEn: 'Next' }] };
    const body = awardBody({ ...base, mode: 'leveled' });
    assert.deepEqual(awardBody({ ...base, repeatable: true, leveled: true }), body);
    assert.deepEqual(awardBody({ ...base, mode: 'repeatable' }).levels, []);
    assert.equal(awardBody({ ...base, mode: 'single' }).repeatable, false);
    return [body, { id: row.id, ...awardBody({ ...base, mode: 'leveled', enabled: true }) }];
  }));
