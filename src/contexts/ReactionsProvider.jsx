/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from './AuthProvider';
import { fetchReactionCatalog, resolveReactionUrl } from '../api/reactions';

const ReactionsContext = createContext(null);

export const useReactions = () => useContext(ReactionsContext);

const RECENT_STORAGE_PREFIX = 'aerun:reactions:recent:';
const MAX_RECENT_KEYS = 24;

function readLocalRecentKeys(uid) {
  if (!uid || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${RECENT_STORAGE_PREFIX}${uid}`);
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed.filter((k) => typeof k === 'string' && k) : [];
  } catch {
    return [];
  }
}

function writeLocalRecentKeys(uid, keys) {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${RECENT_STORAGE_PREFIX}${uid}`, JSON.stringify(keys.slice(0, MAX_RECENT_KEYS)));
  } catch {
    /* ignore storage quota / private mode errors */
  }
}

function mergeRecentKeys(localKeys, serverKeys, validKeysSet) {
  const seen = new Set();
  const merged = [];
  for (const k of [...localKeys, ...serverKeys]) {
    if (!k || seen.has(k)) continue;
    if (validKeysSet && !validKeysSet.has(k)) continue;
    seen.add(k);
    merged.push(k);
    if (merged.length >= MAX_RECENT_KEYS) break;
  }
  return merged;
}

export const ReactionsProvider = ({ children }) => {
  const { user } = useAuth() || {};
  const uid = user?.uid || '';

  const [groups, setGroups] = useState([]);
  const [items, setItems] = useState([]);
  const [serverRecentKeys, setServerRecentKeys] = useState([]);
  const [localRecentKeys, setLocalRecentKeys] = useState(() => readLocalRecentKeys(uid));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    setLocalRecentKeys(readLocalRecentKeys(uid));
  }, [uid]);

  const refreshReactionsCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchReactionCatalog();
      setGroups(data.groups);
      setItems(data.items.map((it) => ({
        ...it,
        resolved_image_url: resolveReactionUrl(it.image_url),
      })));
      setServerRecentKeys(data.recentKeys);
      setError(null);
      return data;
    } catch (err) {
      console.error('[ReactionsProvider] Failed to fetch reactions catalog:', err);
      setError(err);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshReactionsCatalog();
  }, [uid, refreshReactionsCatalog]);

  const reactionsByKey = useMemo(() => {
    const map = {};
    for (const item of items) {
      if (item?.key) {
        map[item.key] = item;
      }
    }
    return map;
  }, [items]);

  const itemsByGroup = useMemo(() => {
    const map = new Map();
    for (const grp of groups) {
      map.set(grp.id, []);
    }
    for (const item of items) {
      if (!map.has(item.group_id)) {
        map.set(item.group_id, []);
      }
      map.get(item.group_id).push(item);
    }
    return map;
  }, [groups, items]);

  const recentKeys = useMemo(() => {
    const validSet = new Set(Object.keys(reactionsByKey));
    const merged = mergeRecentKeys(localRecentKeys, serverRecentKeys, validSet);
    if (merged.length > 0) return merged;
    return items.slice(0, 12).map((it) => it.key);
  }, [localRecentKeys, serverRecentKeys, reactionsByKey, items]);

  const recordRecentReaction = useCallback((reactionKey) => {
    if (!reactionKey || !uid) return;
    setLocalRecentKeys((prev) => {
      const next = [reactionKey, ...prev.filter((k) => k !== reactionKey)].slice(0, MAX_RECENT_KEYS);
      writeLocalRecentKeys(uid, next);
      return next;
    });
  }, [uid]);

  const value = useMemo(() => ({
    reactionGroups: groups,
    reactionItems: items,
    reactionsByKey,
    itemsByGroup,
    recentKeys,
    loading,
    error,
    refreshReactionsCatalog,
    recordRecentReaction,
  }), [
    groups,
    items,
    reactionsByKey,
    itemsByGroup,
    recentKeys,
    loading,
    error,
    refreshReactionsCatalog,
    recordRecentReaction,
  ]);

  return (
    <ReactionsContext.Provider value={value}>
      {children}
    </ReactionsContext.Provider>
  );
};
