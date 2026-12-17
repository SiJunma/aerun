import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Admin route-param scheme (the URL is the tab state):
 *
 *   ?tab=<section>            level-2 section (src/config/adminNavigation.js)
 *   ?tab=<section>&sub=<sub>  level-3 child of a section that declares
 *                             children (settings / smiles / backups);
 *                             economy sections are flat level-2 paths
 *                             (economy-ledger, …) and carry no sub.
 *   &design=<id|key>          open design card, scoped to designs-* tabs.
 *
 * Rules every admin tab switcher follows through this hook:
 * - A user-initiated switch PUSHES a history entry, so Back/Forward walks
 *   tab history and a reload restores the exact tab.
 * - Normalization (legacy bookmarks, unknown values, permission fallback)
 *   REPLACES, so no junk entries land in history.
 * - Unrelated params are preserved; only the params a switch owns are
 *   written. Scoped params (sub, design) are deleted when leaving the
 *   surface that owns them, so they cannot resurrect stale state.
 * - Switching to the already-current value is a no-op (no duplicate
 *   history entries from clicking the open section).
 */
export function useAdminTabRoute() {
  const [searchParams, setSearchParams] = useSearchParams();

  /**
   * Apply param updates: a string sets, null/undefined deletes.
   * @param {Record<string, string | null | undefined>} updates
   * @param {{ replace?: boolean }} [options]
   */
  const navigateAdminParams = useCallback((updates, options = {}) => {
    const next = new URLSearchParams(searchParams);
    let changed = false;
    for (const [key, value] of Object.entries(updates)) {
      if (value == null) {
        if (next.has(key)) { next.delete(key); changed = true; }
      } else if (next.get(key) !== value) {
        next.set(key, value);
        changed = true;
      }
    }
    // setSearchParams navigates unconditionally, so an unchanged update
    // (re-clicking the open tab) must not call it at all — otherwise it
    // would push a duplicate history entry.
    if (!changed) return;
    setSearchParams(next, { replace: options.replace === true });
  }, [searchParams, setSearchParams]);

  return { searchParams, navigateAdminParams };
}
