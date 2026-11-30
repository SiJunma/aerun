import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTagParams } from '../src/utils/bbcodeParams.js';

// The parser fix: a positional value carrying '=' must land in default,
// not be misread as a named param.

test('url with a query string and custom text keeps the whole URL as default', () => {
  assert.deepEqual(parseTagParams('https://example.com/?a=b'), { default: 'https://example.com/?a=b' });
  assert.deepEqual(parseTagParams('"https://example.com/?a=b"'), { default: 'https://example.com/?a=b' });
  assert.deepEqual(parseTagParams('example.com/?a=b'), { default: 'example.com/?a=b' });
});

test('img: positional alt plus named quoted width', () => {
  assert.deepEqual(parseTagParams('Banner width="88px"'), { default: 'Banner', width: '88px' });
  assert.deepEqual(parseTagParams('alt="Banner" width="88px"'), { alt: 'Banner', width: '88px' });
  assert.deepEqual(parseTagParams('width="50px"'), { width: '50px' });
});

test('quoted values may contain spaces and =', () => {
  assert.deepEqual(parseTagParams('alt="say x = 1" width="50px"'), { alt: 'say x = 1', width: '50px' });
  assert.deepEqual(parseTagParams("alt='Banner' width='50px'"), { alt: 'Banner', width: '50px' });
});

test("apostrophes do not open a quote", () => {
  assert.deepEqual(parseTagParams("alt=Don't width=50px"), { alt: "Don't", width: '50px' });
});

test('spaces around = are tolerated, key is trimmed', () => {
  assert.deepEqual(parseTagParams('width = 88px'), { width: '88px' });
});

test('old forms keep their old meaning', () => {
  assert.deepEqual(parseTagParams('Banner,88px'), { default: 'Banner,88px' });
  assert.deepEqual(parseTagParams('a=b'), { a: 'b' });
  assert.deepEqual(parseTagParams('10'), { default: '10' });
  assert.deepEqual(parseTagParams(''), {});
  assert.deepEqual(parseTagParams(undefined), {});
});

test('table and hide named params', () => {
  assert.deepEqual(parseTagParams('layout="auto" width="100%" border="#ccc"'), { layout: 'auto', width: '100%', border: '#ccc' });
  assert.deepEqual(parseTagParams('@abc123uid nick="Name"'), { default: '@abc123uid', nick: 'Name' });
});

test('quoted positional value with = inside reads as default', () => {
  assert.deepEqual(parseTagParams('"#p1,t2,A=B"'), { default: '#p1,t2,A=B' });
});
