/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from './AuthProvider';
import {
  USER_SMILES_MAX_PER_GROUP,
  USER_SMILES_MAX_TOTAL,
  buildSmilesState,
  createMySmile,
  deleteMySmile,
  deleteMySmileGroup,
  fetchDefaultSmiles,
  fetchMySmiles,
  renameMySmileGroup,
  updateMySmile,
} from '../api/smiles';

export const SmilesContext = createContext(null);

export const useSmiles = () => useContext(SmilesContext);

export const SmilesProvider = ({ children }) => {
  const { user, profile, gateMode } = useAuth() || {};
  const uid = user?.uid || '';
  const status = profile?.status || '';
  const canLoadUserSmiles = Boolean(uid) && status !== 'banned' && status !== 'deleted';

  const [rawDefaultGroups, setRawDefaultGroups] = useState([]);
  const [defaultLoading, setDefaultLoading] = useState(true);
  const [defaultError, setDefaultError] = useState(null);

  const [userSmiles, setUserSmiles] = useState([]);
  const [userLoading, setUserLoading] = useState(false);
  const [userError, setUserError] = useState(null);
  const [limits, setLimits] = useState({
    maxTotal: USER_SMILES_MAX_TOTAL,
    maxPerGroup: USER_SMILES_MAX_PER_GROUP,
  });

  const refreshDefaultSmiles = useCallback(async () => {
    setDefaultLoading(true);
    try {
      const groups = await fetchDefaultSmiles();
      setRawDefaultGroups(groups);
      setDefaultError(null);
      return groups;
    } catch (err) {
      console.error('[SmilesProvider] Failed to fetch default smiles:', err);
      setDefaultError(err);
      return [];
    } finally {
      setDefaultLoading(false);
    }
  }, []);

  const refreshUserSmiles = useCallback(async () => {
    if (!canLoadUserSmiles) {
      setUserSmiles([]);
      setUserError(null);
      setUserLoading(false);
      return [];
    }
    setUserLoading(true);
    try {
      const res = await fetchMySmiles();
      setUserSmiles(res.items);
      setLimits({
        maxTotal: res.maxTotal,
        maxPerGroup: res.maxPerGroup,
      });
      setUserError(null);
      return res.items;
    } catch (err) {
      console.error('[SmilesProvider] Failed to fetch user smiles:', err);
      setUserError(err);
      return [];
    } finally {
      setUserLoading(false);
    }
  }, [canLoadUserSmiles]);

  useEffect(() => {
    // Behind the wall the sticker catalog is forum data the gate refuses;
    // the gate pages render no picker, so do not ask at all.
    if (gateMode === true) return;
    refreshDefaultSmiles();
  }, [refreshDefaultSmiles, gateMode]);

  useEffect(() => {
    if (!canLoadUserSmiles) {
      setUserSmiles([]);
      setUserError(null);
      setUserLoading(false);
      return;
    }
    refreshUserSmiles();
  }, [canLoadUserSmiles, refreshUserSmiles]);

  const addUserSmile = useCallback(async (payload) => {
    const item = await createMySmile(payload);
    await refreshUserSmiles();
    return item;
  }, [refreshUserSmiles]);

  const editUserSmile = useCallback(async (id, patch) => {
    const item = await updateMySmile(id, patch);
    await refreshUserSmiles();
    return item;
  }, [refreshUserSmiles]);

  const removeUserSmile = useCallback(async (id) => {
    await deleteMySmile(id);
    await refreshUserSmiles();
  }, [refreshUserSmiles]);

  const renameUserGroup = useCallback(async (oldName, newName) => {
    const res = await renameMySmileGroup(oldName, newName);
    await refreshUserSmiles();
    return res;
  }, [refreshUserSmiles]);

  const removeUserGroup = useCallback(async (groupName) => {
    const res = await deleteMySmileGroup(groupName);
    await refreshUserSmiles();
    return res;
  }, [refreshUserSmiles]);

  const derived = useMemo(
    () => buildSmilesState(rawDefaultGroups, userSmiles),
    [rawDefaultGroups, userSmiles]
  );

  const value = useMemo(() => ({
    uid,
    defaultGroups: derived.resolvedGroups,
    defaultSmilesMap: derived.defaultMap,
    smilesMap: derived.smilesMap,
    conflictingUserSmileIds: derived.conflictingUserSmileIds,
    userSmiles,
    userGroups: derived.userGroups,
    limits,
    loading: defaultLoading,
    error: defaultError,
    userLoading,
    userError,
    canUseCustomSmiles: canLoadUserSmiles,
    refreshDefaultSmiles,
    refreshUserSmiles,
    addUserSmile,
    editUserSmile,
    removeUserSmile,
    renameUserGroup,
    removeUserGroup,
  }), [
    uid,
    derived,
    userSmiles,
    limits,
    defaultLoading,
    defaultError,
    userLoading,
    userError,
    canLoadUserSmiles,
    refreshDefaultSmiles,
    refreshUserSmiles,
    addUserSmile,
    editUserSmile,
    removeUserSmile,
    renameUserGroup,
    removeUserGroup,
  ]);

  return (
    <SmilesContext.Provider value={value}>
      {children}
    </SmilesContext.Provider>
  );
};
