import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('recent visits paginate in groups of 25 with one current page and inert boundaries', async t => {
  const vite = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  const { default: Table } = await vite.ssrLoadModule('/src/components/admin/RecentVisitsTable.jsx');
  const { I18nContext } = await vite.ssrLoadModule('/src/contexts/I18nProvider.jsx');
  const value = { t: (_, fallback) => fallback };
  const render = (total, page) => renderToStaticMarkup(
    createElement(I18nContext.Provider, { value }, createElement(Table, { total, page })),
  );

  assert.match(render(0, 1), /No visits found\./);
  for (const total of [0, 1, 25]) assert.doesNotMatch(render(total, 1), /forum-pagination/);

  const first = render(26, 1);
  assert.match(first, /forum-pagination-centered/);
  assert.match(first, /class="page-item first disabled"><span/);
  assert.match(first, /aria-current="page">1</);
  assert.match(first, /<button[^>]*>2<\/button>/);
  assert.match(first, /class="page-item last"><button/);

  const middle = render(226, 5);
  assert.equal(middle.match(/aria-current="page"/g)?.length, 1);
  assert.match(middle, /aria-current="page">5</);
  assert.deepEqual([...middle.matchAll(/forum-pagination__sr-only">([^<]+)</g)].map(m => m[1]),
    ['First', 'More', '(current)', 'More', 'Last']);
  const last = render(226, 10);
  assert.match(last, /class="page-item first"><button/);
  assert.match(last, /aria-current="page">10</);
  assert.match(last, /class="page-item last disabled"><span/);
});
