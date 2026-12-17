/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from './AuthProvider';
import {
  addToBlacklist,
  fetchMyBlacklist,
  removeFromBlacklist,
  updateBlacklistPrefs,
} from '../api/blacklist';

/**
 * BlacklistProvider — the signed-in member's personal filters
 * (CONCEPT_Blacklist.md): blocked accounts, hidden topics, hidden
 * categories, plus the Settings-tab preferences.
 *
 * The whole surface is gated by the enable_blacklist forum toggle:
 * while it is off (or signed out) every set is empty, nothing is
 * fetched, and every predicate answers false — posts do not collapse,
 * feeds are not filtered, no menu entries render. Stored rows are
 * untouched server-side, so re-enabling restores them.
 */

export const BlacklistContext = createContext(null);

export const useBlacklist = () => useContext(BlacklistContext);

const DEFAULT_PREFS = {
  block_dms: true,
  mute_notifications: true,
  hidden_topics_in_category: 'stub',
  hidden_categories_footer: true,
};

const EMPTY = {
  items: [],
  prefs: DEFAULT_PREFS,
  blockedUserIds: new Set(),
  blockedNames: new Set(),
  hiddenTopicIds: new Set(),
  hiddenCategoryIds: new Set(),
  loaded: false,
};

function deriveState(items, prefs) {
  const blockedUserIds = new Set();
  const blockedNames = new Set();
  const hiddenTopicIds = new Set();
  const hiddenCategoryIds = new Set();
  for (const item of items) {
    if (item.target_type === 'user') {
      blockedUserIds.add(item.target_id);
      for (const name of item.names || []) {
        if (name) blockedNames.add(name);
      }
      if (item.nickname) blockedNames.add(item.nickname);
    } else if (item.target_type === 'topic') {
      hiddenTopicIds.add(item.target_id);
    } else if (item.target_type === 'category') {
      hiddenCategoryIds.add(item.target_id);
    }
  }
  return {
    items,
    prefs: { ...DEFAULT_PREFS, ...(prefs || {}) },
    blockedUserIds,
    blockedNames,
    hiddenTopicIds,
    hiddenCategoryIds,
    loaded: true,
  };
}

export const BlacklistProvider = ({ children }) => {
  const { user, settings, gateMode } = useAuth() || {};
  const uid = user?.uid || '';
  const enabled = Boolean(uid) && gateMode !== true && settings?.enableBlacklist !== false
    && settings?.enableBlacklist === true;
  const [state, setState] = useState(EMPTY);

  const refresh = useCallback(async () => {
    if (!enabled) {
      setState(EMPTY);
      return null;
    }
    try {
      const res = await fetchMyBlacklist();
      const next = deriveState(res?.items || [], res?.prefs);
      setState(next);
      return next;
    } catch {
      // A failed read (toggle flipped off mid-flight, network) leaves
      // the forum unfiltered rather than half-filtered.
      setState(EMPTY);
      return null;
    }
  }, [enabled]);

  useEffect(() => {
    refresh();
  }, [refresh, uid]);

  const add = useCallback(async (targetType, targetId, reason = '') => {
    const res = await addToBlacklist({ targetType, targetId, reason });
    await refresh();
    return res?.item || null;
  }, [refresh]);

  const remove = useCallback(async (targetType, targetId) => {
    await removeFromBlacklist({ targetType, targetId });
    await refresh();
  }, [refresh]);

  const savePrefs = useCallback(async (prefs) => {
    const res = await updateBlacklistPrefs(prefs);
    setState((prev) => ({ ...prev, prefs: { ...DEFAULT_PREFS, ...(res?.prefs || prefs) } }));
    return res?.prefs || prefs;
  }, []);

  const value = useMemo(() => ({
    enabled,
    loaded: state.loaded,
    items: state.items,
    prefs: state.prefs,
    blockedUserIds: state.blockedUserIds,
    blockedNames: state.blockedNames,
    hiddenTopicIds: state.hiddenTopicIds,
    hiddenCategoryIds: state.hiddenCategoryIds,
    isUserBlocked: (id) => enabled && Boolean(id) && id !== uid && state.blockedUserIds.has(id),
    isNameBlocked: (name) => enabled && Boolean(name) && state.blockedNames.has(name),
    isTopicHidden: (id) => enabled && Boolean(id) && state.hiddenTopicIds.has(id),
    isCategoryHidden: (id) => enabled && Boolean(id) && state.hiddenCategoryIds.has(id),
    refresh,
    add,
    remove,
    savePrefs,
  }), [enabled, state, uid, refresh, add, remove, savePrefs]);

  return <BlacklistContext.Provider value={value}>{children}</BlacklistContext.Provider>;
};
