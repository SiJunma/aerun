import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const original = globalThis.fetch;
const samples = name => JSON.parse(readFileSync(
  'backend/internal/platform/pocketbase/testdata/contracts/' + name + '.json', 'utf8'));
const api = name => server.ssrLoadModule('/src/api/' + name + '.js');
const keys = new Set();
const file = name => new File(['bytes'], name);

async function check(sample, method, path, invoke, expected = sample.reply) {
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls++;
    assert.equal(new URL(url).pathname, '/api/aerun/' + path);
    assert.equal(options.method, method);
    const key = options.headers['Idempotency-Key'];
    assert.match(key, /^idem_/);
    assert.ok(!keys.has(key));
    keys.add(key);
    if (sample.form) {
      assert.ok(options.body instanceof FormData);
      assert.equal(options.headers['Content-Type'], undefined);
      const fields = [];
      for (const [name, value] of options.body) {
        if (name === 'file') {
          assert.ok(value instanceof Blob);
          assert.equal(await value.text(), 'bytes');
        }
        fields.push([name, value instanceof Blob ? value.name : value]);
      }
      assert.deepEqual(fields, Object.entries(sample.form));
    } else {
      assert.deepEqual(options.body === undefined ? undefined : JSON.parse(options.body), sample.body);
    }
    return Response.json(sample.reply, { status: sample.status ?? 200 });
  };
  const result = await invoke();
  assert.equal(calls, 1);
  assert.deepEqual(result, expected === voidResult ? undefined : expected);
}
const voidResult = Symbol('void');

async function checkMaskUnsubscribe(masks) {
  const { sharedPoll } = await api('shared-poll');
  const pending = Promise.withResolvers();
  globalThis.fetch = () => pending.promise;
  const released = [];
  const active = [];
  const stopFirst = masks.subscribeToCharacter('reader', 'mask', row => released.push(row));
  const stopSecond = masks.subscribeToCharacter('reader', 'mask', row => active.push(row));
  const poll = sharedPoll('characters:reader');
  stopFirst();
  stopFirst();
  const mask = { id: 'mask', name: 'Updated' };
  pending.resolve(Response.json({ items: [mask] }));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(released, []);
  assert.deepEqual(active, [mask]);
  stopSecond();
  // Silencing a callback alone would still keep this resource running.
  assert.equal(poll.getTransport(), 'idle');
}

try {
  const masks = await api('character');
  await checkMaskUnsubscribe(masks);
  const c = samples('character');
  const draft = { ...c.create.body, name: ' Mask ', avatar_url: '/ignored' };
  for (const asStaff of [false, true]) {
    await check(c.create, 'POST', asStaff ? 'users/player/characters' : 'me/characters',
      () => masks.addCharacter('player', draft, { asStaff }), 'mask');
  }
  await check(c.clear, 'PATCH', 'characters/mask',
    () => masks.updateCharacter('player', 'mask', c.clear.body), voidResult);
  for (const body of [{ name: 'Renamed' }, { status_line: '' }, { signature: '' }]) {
    await check({ ...c.clear, body }, 'PATCH', 'characters/mask',
      () => masks.updateCharacter('player', 'mask', { ...body, avatar_url: '/ignored' }), voidResult);
  }
  await check(c.upload, 'PUT', 'characters/mask/avatar',
    () => masks.uploadCharacterAvatar('mask', file('mask.png')), '/mask');
  await check(c.remove, 'DELETE', 'characters/mask',
    () => masks.deleteCharacter('player', 'mask'), voidResult);

  const mail = await api('mailing');
  const m = samples('mailing');
  const prefix = 'admin/mailing/';
  await check(m.preview, 'POST', prefix + 'audience/preview',
    () => mail.previewMailingAudience(m.preview.body.audience));
  const campaign = { ...m.draft.body, recipients: ['ignored'] };
  await check(m.draft, 'POST', prefix + 'campaigns', () => mail.createMailCampaign(campaign));
  await check({ ...m.draft, status: 200 }, 'PATCH', prefix + 'campaigns/c',
    () => mail.updateMailCampaign('c', campaign));
  for (const [action, run] of Object.entries({
    launch: mail.launchMailCampaign, pause: mail.pauseMailCampaign,
    resume: mail.resumeMailCampaign, cancel: mail.cancelMailCampaign,
  })) {
    await check(m.action, 'POST', prefix + 'campaigns/c/' + action, () => run('c'));
  }
  await check(m.render, 'POST', prefix + 'preview-email', () => mail.previewMailingEmail(campaign));
  await check(m.test, 'POST', prefix + 'test', () => mail.sendMailingTest(campaign));
  await check(m.clear, 'PATCH', prefix + 'settings', () => mail.updateMailingSettings(m.clear.body));

  const backups = await api('backups');
  const b = samples('backups');
  const backup = (sample, method, suffix, invoke) =>
    check(sample, method, 'admin/backups' + suffix, invoke);
  await backup(b.create, 'POST', '', backups.createBackup);
  await backup(b.create, 'POST', '/run-now', backups.runBackupNow);
  await backup(b.settings, 'PATCH', '/settings', () => backups.updateBackupSettings(b.settings.body));
  await backup(b.restore, 'POST', '/archive.tgz/restore', () => backups.requestRestore('archive.tgz'));
  await backup(b.remove, 'DELETE', '/archive.tgz', () => backups.deleteBackup('archive.tgz'));
  await backup(b.clear, 'POST', '/restore-status/clear', backups.clearRestoreStatus);
  const archive = file(b.upload.form.file);
  await backup(b.upload, 'POST', '/upload', () => backups.uploadBackup(archive, { overwrite: true }));
  await backup({ ...b.upload, form: { file: archive.name } }, 'POST', '/upload',
    () => backups.uploadBackup(archive));
  for (const sample of [b.encrypt, b.reset]) {
    await backup(sample, 'PATCH', '/cloud/encryption', () => backups.updateCloudEncryption(sample.body));
  }
  for (const sample of [b.cloud, b.drive]) {
    await backup(sample, 'POST', '/cloud', () => backups.createCloudDestination(sample.body));
  }
  await backup(b.edit, 'PATCH', '/cloud/d', () => backups.updateCloudDestination('d', b.edit.body));
  await backup(b.drop, 'DELETE', '/cloud/d', () => backups.deleteCloudDestination('d'));
  await backup(b.test, 'POST', '/cloud/d/test', () => backups.testCloudDestination('d'));
  await backup(b.latest, 'POST', '/cloud/d/upload-latest', () => backups.uploadLatestToCloud('d'));
  await backup(b.start, 'POST', '/cloud/d/oauth/start', () => backups.startCloudOAuth('d'));
  await backup(b.exchange, 'POST', '/cloud/oauth/exchange', () => backups.exchangeCloudOAuth(b.exchange.body));

  const assets = await api('assets');
  const a = samples('assets');
  await check(a.upload, 'POST', 'forum-assets', () => assets.uploadAsset(file('image.png')), a.upload.reply.asset);
  await check(a.replace, 'POST', 'forum-assets/a/replace',
    () => assets.replaceAsset('a', file('new.png')), a.replace.reply.asset);
  await check(a.remove, 'DELETE', 'forum-assets/a', () => assets.deleteAsset('a'), voidResult);

  const pictures = await api('avatars');
  const images = samples('avatars');
  await check({ ...images.uploadMyHero, form: { file: 'cover.png' } }, 'PUT', 'me/hero',
    () => pictures.uploadMyHero(new Blob(['bytes']), 'cover.png'), '/image');
  for (const who of ['My', 'User']) {
    for (const kind of ['Avatar', 'Hero']) {
      const page = who === 'My' ? 'me/' : 'users/player/';
      const args = who === 'My' ? [] : ['player'];
      const upload = 'upload' + who + kind;
      const remove = 'delete' + who + kind;
      await check(images[upload], 'PUT', page + kind.toLowerCase(),
        () => pictures[upload](...args, new Blob(['bytes'])), '/image');
      await check(images[remove], 'DELETE', page + kind.toLowerCase(),
        () => pictures[remove](...args), '');
    }
  }
} finally {
  globalThis.fetch = original;
  await server.close();
}
