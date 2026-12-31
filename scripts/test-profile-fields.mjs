import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createServer } from 'vite';

const read = (suffix = '') => JSON.parse(readFileSync(new URL(
  `../backend/internal/platform/pocketbase/testdata/contracts/profile-fields${suffix}.json`, import.meta.url,
), 'utf8'));

// Vite resolves the real JSX and import.meta.env. Intercept only the final fetch.
test('profile fields use the edit projection and preserve PATCH values', async t => {
  const server = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const { fetchEditableProfileFields, saveMyProfileFieldValues, saveUserProfileFieldValues } =
    await server.ssrLoadModule('/src/api/profile-fields.js');
  const calls = [];
  let reply, status;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, options]);
    return Response.json(reply, { status });
  });
  const staff = '/api/aerun/users/member/profile-fields';
  const self = '/api/aerun/me/profile-fields';
  const keys = new Set();
  const exercise = async (sample, path, run) => {
    status = sample.status ?? 200;
    reply = sample.status ? { message: 'refused' } : sample.response ?? sample;
    if (sample.status) await assert.rejects(run(), { status });
    else assert.deepEqual(await run(), sample.body ? reply.values : reply.editable_fields ?? []);
    assert.equal(calls.length, 1);
    const [url, options] = calls.shift();
    assert.equal(url, 'http://127.0.0.1:8090' + path);
    const key = options.headers['Idempotency-Key'];
    if (sample.body) {
      assert.equal(options.method, 'PATCH');
      assert.deepEqual(JSON.parse(options.body), sample.body);
      assert.match(key, /^idem_[a-zA-Z0-9_-]+$/);
      assert.ok(!keys.has(key));
      keys.add(key);
    } else {
      assert.equal(options.method ?? 'GET', 'GET');
      assert.equal(options.body, undefined);
      assert.equal(key, undefined);
    }
  };
  const edit = read();
  for (const sample of [...Object.values(edit), {}])
    await exercise(sample, staff + '?mode=edit', () => fetchEditableProfileFields('member'));
  for (const sample of Object.values(read('-self')))
    await exercise(sample, self, () => saveMyProfileFieldValues(sample.body.values));
  for (const sample of [...Object.values(read('-staff')), ...Object.values(read('-staff-edits'))])
    await exercise(sample, staff, () => saveUserProfileFieldValues('member', sample.body.values));

  const { default: render } = await server.ssrLoadModule('/src/components/common/ProfileFieldValue.jsx');
  const { resolveField } = await server.ssrLoadModule('/src/utils/text.js');
  const { filled, absent } = read('-public');
  assert.equal(render({ field: absent.custom_fields[0] }), null);
  assert.equal(render({ field: { ...edit.owner.editable_fields[0], label: 'alias' } }), null);
  const row = filled.custom_fields[0];
  const label = resolveField(row.label, 'en');
  const types = read('-types');
  assert.deepEqual(types.visibility, ['all', 'members', 'roles']);
  assert.deepEqual(types.types, ['text', 'textarea', 'url', 'image_url', 'html']);
  const field = { ...row, label };
  assert.equal(render({ field }).props.children, 'Note');
  assert.match(render({ field: { ...field, type: 'textarea' } }).props.className, /multiline/);
  assert.equal(render({ field: { ...field, type: 'url' } }).props.href, 'Note');
  const image = render({ field: { ...field, type: 'image_url' } });
  assert.equal(image.props.alt, 'alias');
  assert.equal(image.props.src, 'Note');
  assert.equal(render({ field: { ...field, type: 'html' } }), null); // No DOM in Node.
});
