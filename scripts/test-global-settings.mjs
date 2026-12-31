import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createServer } from 'vite';

const samples = JSON.parse(readFileSync(new URL(
  '../backend/internal/platform/pocketbase/testdata/contracts/global-settings.json', import.meta.url,
), 'utf8'));

test('global settings preserve sparse PATCH bodies and settings form commands and publish the returned snapshot', async t => {
  const server = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const api = await server.ssrLoadModule('/src/api/admin.js');
  const calls = [];
  let reply;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, options]);
    return Response.json(reply);
  });
  const keys = new Set();
  const check = (path, body) => {
    assert.equal(calls.length, 1);
    const [url, options] = calls.shift();
    assert.equal(url, 'http://127.0.0.1:8090/api/aerun/' + path);
    assert.equal(options.method ?? 'GET', body ? 'PATCH' : 'GET');
    const key = options.headers['Idempotency-Key'];
    if (!body) {
      assert.equal(options.body, undefined);
      assert.equal(key, undefined);
      return;
    }
    assert.deepEqual(JSON.parse(options.body), body);
    assert.match(key, /^idem_[a-zA-Z0-9_-]+$/);
    assert.ok(!keys.has(key));
    keys.add(key);
  };

  const fixture = name => JSON.parse(readFileSync(new URL(
    `../backend/internal/platform/pocketbase/testdata/contracts/${name}.json`, import.meta.url,
  ), 'utf8'));
  reply = fixture('settings-editor').empty;
  assert.deepEqual(await api.fetchAdminLlmsTxt(), reply);
  check('admin/settings/llms-txt');
  reply = fixture('settings-read').guest;
  const initial = await api.fetchGlobalSettings();
  check('settings');
  assert.deepEqual(initial, { ...api.DEFAULT_GLOBAL_SETTINGS, ...reply.settings });
  const updates = [];
  const stop = api.getGlobalSettings(value => updates.push(value));
  assert.deepEqual(updates.splice(0), [initial]);
  for (const { body, settings, llms } of Object.values(samples)) {
    reply = { settings };
    const expected = { ...api.DEFAULT_GLOBAL_SETTINGS, ...settings };
    assert.deepEqual(await api.updateGlobalSettings(structuredClone(body)), expected);
    check('admin/settings', body);
    assert.deepEqual(updates.splice(0), [expected]);
    assert.deepEqual(await api.fetchGlobalSettings(), expected);
    check('settings');
    assert.deepEqual(updates.splice(0), [expected]);
    reply = llms;
    assert.deepEqual(await api.fetchAdminLlmsTxt(), llms);
    check('admin/settings/llms-txt');
    assert.deepEqual(updates, []);
  }
  const { seoSettingsPatch } = await server.ssrLoadModule('/src/api/global-settings.js');
  const seo = samples.seed.settings;
  const editor = {
    noindex: true, metaRu: seo.metaDescriptionRu, metaEn: seo.metaDescriptionEn,
    ogImage: seo.metaOgImageUrl, llmsTxt: samples.seed.llms.content, originalLlms: samples.seed.llms.content,
  };
  assert.deepEqual(seoSettingsPatch(seo, editor), {});
  assert.deepEqual(seoSettingsPatch(seo, { ...editor, noindex: false }), samples.allow.body);
  assert.deepEqual(seoSettingsPatch(seo, {
    ...editor, noindex: false, originalLlms: null, llmsTxt: '',
  }), samples.allow.body);
  assert.deepEqual(seoSettingsPatch(seo, { ...editor, llmsTxt: '' }), samples.clear.body);
  assert.deepEqual(seoSettingsPatch(seo, { ...editor, originalLlms: '' }), { llmsTxt: editor.llmsTxt });
  assert.deepEqual(seoSettingsPatch(seo, { ...editor, metaEn: '' }), { metaDescriptionEn: '' });

  const { saveTopPageSettings, topSettingsPatch } = await server.ssrLoadModule('/src/api/top-settings.js');
  const { TOP_CATALOG } = await server.ssrLoadModule('/src/api/tops.js');
  const ids = TOP_CATALOG.map(row => row.id);
  const { order: first, disable } = fixture('settings-tops');
  const { reorder, off } = fixture('settings-top-edits');
  let previous = { enabled: initial.enableTopPage, ...initial.topPageConfig };
  await saveTopPageSettings(topSettingsPatch(previous, previous));
  assert.deepEqual(calls, []);
  const hidden = ['week-all', 'staff'];
  assert.deepEqual(topSettingsPatch(
    { ...previous, disabled: hidden }, { ...previous, disabled: [...hidden].reverse() },
  ), {});
  for (const { body, settings } of [first, reorder, disable, off]) {
    const { order, disabled } = settings.topPageConfig;
    assert.deepEqual([...order].sort(), [...ids].sort());
    assert.ok(disabled.every(id => ids.includes(id)));
    reply = { settings: { ...samples.clear.settings, ...settings } };
    const next = { enabled: settings.enableTopPage, order, disabled };
    assert.deepEqual(topSettingsPatch(previous, structuredClone(previous)), {});
    await saveTopPageSettings(topSettingsPatch(previous, next));
    previous = next;
    check('admin/settings', body);
    const snapshot = updates.pop();
    assert.equal(snapshot.enableTopPage, settings.enableTopPage);
    assert.deepEqual(snapshot.topPageConfig, settings.topPageConfig);
  }
  const { saveSystemToggle, economySettingsFormFrom, economySettingsPayload } =
    await server.ssrLoadModule('/src/api/gamification-settings.js');
  for (const { body, settings } of Object.values(fixture('settings-systems'))) {
    reply = { settings: { ...samples.clear.settings, ...settings } };
    await saveSystemToggle('enableEconomy', body.enableEconomy);
    check('admin/settings', body);
    assert.equal(updates.pop().enableEconomy, settings.enableEconomy);
  }
  const currency = await server.ssrLoadModule('/src/api/economy.js');
  const sample = fixture('settings-currency').automation;
  const path = 'admin/economy/settings';
  reply = { settings: sample.before };
  const draft = economySettingsFormFrom((await currency.fetchEconomySettings()).settings);
  check(path);
  assert.equal(draft.enable_automation, true);
  reply = { settings: sample.settings };
  const patch = economySettingsPayload(draft, { ...draft, starting_balance: '0', enable_automation: false });
  assert.deepEqual(await currency.updateEconomySettings(patch), reply);
  check(path, sample.body);
  const saved = economySettingsFormFrom((await currency.fetchEconomySettings()).settings);
  check(path);
  assert.deepEqual(saved, { ...draft, enable_automation: false });
  assert.deepEqual(economySettingsPayload(saved, { ...saved, starting_balance: '0' }), {});
  const edits = fixture('settings-currency-edits');
  const changed = { ...saved, name_en_one: 'token', starting_balance: '12', enable_shop: false };
  for (const [expected, before, after] of [
    [edits.currency, saved, changed],
    [edits.zero, changed, { ...changed, starting_balance: '0' }],
  ]) {
    reply = { settings: { ...sample.settings, ...expected.settings } };
    assert.deepEqual(await currency.updateEconomySettings(economySettingsPayload(before, after)), reply);
    check(path, expected.body);
    assert.deepEqual(await currency.fetchEconomySettings(), reply);
    check(path);
  }
  assert.equal(economySettingsFormFrom({ icon_url: '/old.png' }).icon_mode, 'image');
  assert.equal(economySettingsFormFrom({ icon_emoji: 'X' }).icon_text, 'X');
  assert.equal(economySettingsFormFrom().enable_shop, true);
  reply = { favicon_url: '/new.png' };
  assert.equal(await api.uploadSettingsFavicon(new Blob(['test'])), '/new.png');
  assert.equal(updates.length, 1);
  assert.equal(updates[0].faviconUrl, '/new.png');
  assert.equal(updates[0].seoNoindex, false);
  stop();
});
