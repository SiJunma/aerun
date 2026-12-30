// @ts-check
// Top page client (PLAN_TOP_PAGE.md). One public read: the server
// decides which blocks render (page switch, configurator, system
// gates, balance visibility) and answers guests and members alike;
// the caller's own place rides along when signed in.

import { sendApi } from './pocketbase.js';

/** { blocks: [{ id, period?, entries? | groups?, mine? }],
 *    forum_timezone } — a disabled page answers 404. */
export const fetchTops = () => sendApi('/api/aerun/tops');

// sendApi returns unchecked JSON. The HTTP tests cover the input below.
/**
 * @param {import('../contracts/tops').TopsResponse | null} res
 * @returns {import('../contracts/tops').TopsView}
 */
export const projectTops = (res) => ({ blocks: res?.blocks || [] });

// The catalog the admin configurator renders, in catalog order. The
// server owns the same list and refuses unknown ids on write; this
// copy only names the rows and their gate systems.
/** @satisfies {import('../contracts/tops').CatalogEntry[]} */
export const TOP_CATALOG = [
  { id: 'prev-week-game', system: 'game_topics' },
  { id: 'prev-week-all', system: null },
  { id: 'week-game', system: 'game_topics' },
  { id: 'week-all', system: null },
  { id: 'month-game', system: 'game_topics' },
  { id: 'month-all', system: null },
  { id: 'alltime-game', system: 'game_topics' },
  { id: 'alltime-all', system: null },
  { id: 'reputation', system: 'reputation' },
  { id: 'money-earned', system: 'economy' },
  { id: 'money-balance', system: 'economy' },
  { id: 'money-spent', system: 'economy' },
  { id: 'rewards', system: 'rewards' },
  { id: 'achievements', system: 'achievements' },
  { id: 'visit-streak', system: null },
  { id: 'staff', system: null },
];

/** @param {import('../contracts/tops').TopId} id */
export const topTitleKey = (id) => `tops.${id.replace(/-/g, '_')}`;
