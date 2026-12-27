import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('buyGood keeps the same key across an uncertain response and resets on a final result', async () => {
  const source = await readFile(new URL('../src/api/economy.js', import.meta.url), 'utf8');
  const module = source.replace(
    "import { sendApi, generateIdempotencyKey } from './pocketbase';",
    `export const calls = [];
    let sequence = 0;
    const generateIdempotencyKey = () => String(++sequence);
    const sendApi = async (path, opts) => {
      calls.push([path, opts.headers['Idempotency-Key']]);
      if (calls.length === 1) throw { status: 0 };
      if (calls.length === 2) throw { status: 503 };
      if (calls.length === 4) throw { status: 409 };
      if (calls.length === 5) return null;
      return { order: { id: "order" } };
    };`,
  );
  const { buyGood, calls } = await import('data:text/javascript;base64,' + Buffer.from(module).toString('base64'));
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
