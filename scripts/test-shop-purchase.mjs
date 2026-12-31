import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

test('buyGood keeps the same key across an uncertain response and resets on a final result', async t => {
  const mock = `export const calls = [];
    let sequence = 0;
    export const generateIdempotencyKey = () => String(++sequence);
    export const sendApi = async (path, opts) => {
      calls.push([path, opts.headers['Idempotency-Key']]);
      if (calls.length === 1) throw { status: 0 };
      if (calls.length === 2) throw { status: 503 };
      if (calls.length === 4) throw { status: 409 };
      if (calls.length === 5) return null;
      return { order: { id: "order" } };
    };`;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === './pocketbase') return { shortCircuit: true, url: 'data:text/javascript;base64,' + Buffer.from(mock).toString('base64') };
      return next(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  const { buyGood } = await import('../src/api/economy.js');
  const { calls } = await import('./pocketbase');
  const buy = () => buyGood({ buyerId: 'one', goodId: 'shield' });
  await assert.rejects(buy());
  await assert.rejects(buy());
  await buy();
  await assert.rejects(buy());
  await assert.rejects(buy());
  await buy();
  assert.deepEqual(calls.map(([, key]) => key), ['1', '1', '1', '2', '3', '3']);
  assert.ok(calls.every(([path]) => path === '/api/aerun/shop/buy'));
});

test('shop purchase wire, simultaneous retry and anonymous receipt', async t => {
  const server = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const { fetchShopGoods, buyGood, fetchMyOrders } = await server.ssrLoadModule('/src/api/economy.js');
  const read = name => JSON.parse(readFileSync(new URL(
    `../backend/internal/platform/pocketbase/testdata/contracts/shop-${name}.json`, import.meta.url), 'utf8'));
  const { self, gift } = read('buy');
  const calls = [];
  let reply;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([new URL(url).pathname, options]);
    if (!reply) throw new Error('dropped');
    return Response.json(reply);
  });
  const { buyGift, buyForSelf } = await server.ssrLoadModule('/src/pages/shopPurchase.js');
  const user = { uid: 'buyer' }, good = read('list').player.items[0], recipient = { id: 'friend' };
  const args = { buyerId: 'buyer', goodId: 'good', price: 1, balance: 500 };
  const send = () => buyGood({ ...args, recipientId: 'friend', anonymous: true, giftMessage: 'Enjoy' });
  const storage = new Map();
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  } });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'sessionStorage', prior);
    else delete globalThis.sessionStorage;
  });
  const pending = send();
  assert.equal(send(), pending);
  await assert.rejects(pending, { status: 0 });
  const slot = 'shop:purchase:' + JSON.stringify(['buyer', gift.body]);
  assert.equal(storage.get(slot), calls[0][1].headers['Idempotency-Key']);
  reply = { order: self.order, request_id: 'self' };
  assert.deepEqual(await buyForSelf(user, good), reply);
  reply = { order: gift.order, request_id: 'gift' };
  assert.deepEqual(await buyGift(user, {
    good, users: [recipient], anonymous: true, message: ' Enjoy ',
  }, recipient), reply);
  assert.equal(storage.size, 0);
  assert.deepEqual(calls.map(([path, o]) => [path, o.method, JSON.parse(o.body)]),
    [gift, self, gift].map(row => ['/api/aerun/shop/buy', 'POST', row.body]));
  const keys = calls.map(([, o]) => o.headers['Idempotency-Key']);
  assert.match(keys[0], /^idem_/);
  assert.equal(keys[0], keys[2]);
  assert.notEqual(keys[0], keys[1]);
  for (const [readPage, path, sample] of [[fetchShopGoods, '/shop', read('list').player],
    [fetchMyOrders, '/me/shop/orders', read('orders').received]]) {
    reply = sample;
    assert.deepEqual(await readPage(), sample);
    assert.equal(calls.at(-1)[0], '/api/aerun' + path);
  }
});
