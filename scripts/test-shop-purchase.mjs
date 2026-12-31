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
