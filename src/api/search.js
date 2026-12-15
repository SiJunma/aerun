// Client for GET /api/aerun/search (PLAN_SEARCH_PAGE_SPRINTS.md Sprint 3).
//
// Goes through sendApi like every other Aerun command — PocketBase auth
// token, error contract, dead-session handling — instead of a raw pb.send
// (the plan's sketch; the live convention wins). Failures throw ApiError
// and the search page renders ErrorCard from it.

import { sendApi } from './pocketbase';

const SEARCH_SCOPES = new Set(['both', 'content', 'title']);
const SEARCH_SORTS = new Set(['created', 'relevance', 'author', 'title', 'category']);
const SEARCH_ORDERS = new Set(['desc', 'asc']);
const SEARCH_FORMATS = new Set(['posts', 'topics']);

/**
 * Normalize a search params object to the wire shape: unknown enum values
 * fall back to defaults, page/limit are clamped (server clamps again,
 * belt and braces). Empty strings are dropped by the query builder.
 *
 * @param {object} [params]
 * @returns {object} normalized params
 */
export function normalizeSearchParams(params = {}) {
  const pick = (value, allowed, fallback) => (allowed.has(value) ? value : fallback);
  const page = Number.parseInt(params.page, 10);
  const limit = Number.parseInt(params.limit, 10);
  return {
    q: typeof params.q === 'string' ? params.q : '',
    author: typeof params.author === 'string' ? params.author : '',
    exact_author: params.exact_author === true || params.exact_author === 1 || params.exact_author === '1',
    category_id: typeof params.category_id === 'string' ? params.category_id : '',
    topic_id: typeof params.topic_id === 'string' ? params.topic_id : '',
    in: pick(params.in, SEARCH_SCOPES, 'both'),
    sort: pick(params.sort, SEARCH_SORTS, 'created'),
    order: pick(params.order, SEARCH_ORDERS, 'desc'),
    as: pick(params.as, SEARCH_FORMATS, 'posts'),
    page: Number.isFinite(page) && page >= 1 ? page : 1,
    limit: Number.isFinite(limit) ? Math.min(50, Math.max(1, limit)) : 20,
  };
}

/**
 * Build the query string for a params object. Empty values are omitted so
 * the URL stays shareable and the server sees only real filters.
 *
 * @param {object} [params]
 * @returns {string}
 */
export function buildSearchQueryString(params = {}) {
  const p = normalizeSearchParams(params);
  const qs = new URLSearchParams();
  if (p.q) qs.set('q', p.q);
  if (p.author) qs.set('author', p.author);
  if (p.exact_author) qs.set('exact_author', '1');
  if (p.category_id) qs.set('category_id', p.category_id);
  if (p.topic_id) qs.set('topic_id', p.topic_id);
  if (p.in !== 'both') qs.set('in', p.in);
  if (p.sort !== 'created') qs.set('sort', p.sort);
  if (p.order !== 'desc') qs.set('order', p.order);
  if (p.as !== 'posts') qs.set('as', p.as);
  if (p.page !== 1) qs.set('page', String(p.page));
  if (p.limit !== 20) qs.set('limit', String(p.limit));
  return qs.toString();
}

/**
 * Run a forum search.
 *
 * @param {object} [params] see normalizeSearchParams
 * @returns {Promise<{as: string, page: number, per_page: number, total: number,
 *   total_pages: number, query: string, topic_id: string, items: object[],
 *   request_id?: string}>}
 */
export async function searchForum(params = {}) {
  const query = buildSearchQueryString(params);
  const path = query ? `/api/aerun/search?${query}` : '/api/aerun/search';
  return sendApi(path, { method: 'GET' });
}
