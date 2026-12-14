/* eslint-disable react-refresh/only-export-components */
import React, { useCallback, useContext, useMemo } from 'react';
import { AuthContext } from '../../../contexts/AuthProvider';
import { I18nContext } from '../../../contexts/I18nProvider';
import { DesignContext } from '../../../contexts/DesignProvider';
import { ThemeContext } from '../../../contexts/ThemeProvider';
import { ToastProvider, ToastContext } from '../../../contexts/ToastProvider';
import { SmilesContext } from '../../../contexts/SmilesProvider';
import { ReactionsContext } from '../../../contexts/ReactionsProvider';
import { TitleContext } from '../../../contexts/TitleProvider';
import { resolveActiveDesign, resolveDesignBaseTheme } from '../../../api/designs';
import { translations } from '../../../i18n/dictionary.js';
import {
  CHIEF_ADMIN_ID,
  DEFAULT_ROLES,
  MAX_ROLE_PERMISSIONS,
  PERMISSIONS,
  normalizePermissions,
} from '../../../constants/permissions';
import { buildMockActor, USERS, CUSTOM_ROLE_FIXTURE } from '../fixtures/users';
import { SandboxOptOutProvider } from '../../../contexts/SandboxOptOutContext';
import { makeSettingsFixture } from '../fixtures/settings';
import { CATEGORIES, CATEGORY_GROUPS } from '../fixtures/categories';
import { DEFAULT_SMILE_GROUPS, SMILES_MAP } from '../fixtures/smiles';
import {
  ITEMS_BY_GROUP,
  REACTION_GROUPS,
  REACTION_ITEMS,
  REACTIONS_BY_KEY,
  RECENT_REACTION_KEYS,
} from '../fixtures/reactions';

const INHERIT_ROLES = '__aerun_inherit_roles__';
const EMPTY_SET = new Set();
const EMPTY_MAP = new Map();
const EMPTY_LIST = [];
const EMPTY_OBJ = {};

const DEFAULT_READ_MAP = {
  'sbx-topic-locked': Date.parse('2026-12-11T00:00:00.000Z'),
};

const DEFAULT_ACTIVE_USERS = [
  USERS.root,
  USERS.moderator,
  USERS.player,
];

const DEFAULT_FORUM_STATS = {
  totalTopics: 19,
  totalPosts: 215,
  totalUsers: 42,
  newestMember: {
    id: USERS.player.id,
    nickname: USERS.player.nickname,
  },
};

export const makeTranslator = (lang) => (path, params = {}, fallback = null) => {
  let fallbackText = null;
  let actualParams = params;

  if (typeof params === 'string') {
    fallbackText = params;
    actualParams = (typeof fallback === 'object' && fallback !== null) ? fallback : {};
  } else if (typeof fallback === 'string') {
    fallbackText = fallback;
  }

  const keys = path.split('.');
  let result = translations[lang];
  for (const key of keys) {
    if (result) result = result[key];
  }

  if (!result && lang !== 'en') {
    let fallbackDict = translations.en;
    for (const key of keys) {
      if (fallbackDict) fallbackDict = fallbackDict[key];
    }
    result = fallbackDict;
  }

  if (typeof result === 'string') {
    Object.keys(actualParams).forEach((key) => {
      const regex = new RegExp(`{${key}}`, 'g');
      result = result.replace(regex, actualParams[key]);
    });
    return result;
  }

  if (result !== undefined && result !== null) {
    return result;
  }

  return fallbackText || path;
};

const MOCK_ROLES = [...DEFAULT_ROLES, CUSTOM_ROLE_FIXTURE];

export const makeMockAuth = ({
  role = 'player',
  status = 'active',
  settings: settingsInput = null,
  categories = CATEGORIES,
  categoryGroups = CATEGORY_GROUPS,
  readMap = DEFAULT_READ_MAP,
  forumStats = DEFAULT_FORUM_STATS,
  activeUsers = DEFAULT_ACTIVE_USERS,
  roles = MOCK_ROLES,
  // S2 hide story: a per-story viewerPosts control may override the
  // fixture post counter the PARSER reads for [hide=<n>] thresholds.
  profileOverrides = null,
  // S5 forum-state stories drive MainPage states through the mock auth —
  // loading / error / empty are story controls, never component edits.
  forumState = null,
  // S6 gate stories drive the bootstrap exactly as the server sends it:
  // gateMode/gate stay decided booleans/objects, never setters or fetches.
  gateBootstrap = null,
  onAction,
} = {}) => {
  const settings = settingsInput || makeSettingsFixture('open');
  const { user, profile: baseProfile } = buildMockActor({ role, status });
  const profile = baseProfile && profileOverrides
    ? { ...baseProfile, ...profileOverrides }
    : baseProfile;

  const noop = (name) => (...args) => {
    onAction?.(name, args);
  };
  const noopAsync = (name, result = null) => (...args) => {
    onAction?.(name, args);
    return Promise.resolve(result);
  };

  const isStaffRole = role === 'root' || role === 'admin' || role === 'moderator';
  const canPostGlobally = Boolean(
    profile && (isStaffRole || (profile.status === 'active' && profile.verified === true))
  );

  const hasPermission = (perm, category) => {
    if (!perm) return false;
    if (perm === PERMISSIONS.USE_DICE && settings?.enableDice === false) {
      return false;
    }

    if (user && status === 'banned') {
      return false;
    }

    if (user && status === 'pending') {
      const pendingAllowed = MAX_ROLE_PERMISSIONS.pending || [];
      if (!pendingAllowed.includes(perm)) return false;
    }

    if (!canPostGlobally && category && (perm === PERMISSIONS.CREATE_TOPIC || perm === PERMISSIONS.POST_REPLY)) {
      const catId = typeof category === 'string' ? category : category?.id;
      if (catId) {
        const cat = categories.find((c) => c.id === catId);
        const override = cat?.permissions?.[perm];
        if (Array.isArray(override) && override.includes('guest')) {
          return true;
        }
      }
      return false;
    }

    if (perm === PERMISSIONS.VIEW_FORUM && category) {
      return true;
    }

    if (category) {
      const catId = typeof category === 'string' ? category : category?.id;
      if (catId) {
        const cat = categories.find((c) => c.id === catId);
        const override = cat?.permissions?.[perm];
        if (
          override !== undefined &&
          override !== null &&
          Array.isArray(override) &&
          !override.includes(INHERIT_ROLES)
        ) {
          const effectiveRoleId = user ? (profile?.role || 'player') : 'guest';
          if (effectiveRoleId === 'root' || effectiveRoleId === CHIEF_ADMIN_ID) return true;
          if (override.length === 0) return false;
          return override.includes(effectiveRoleId);
        }
      }
    }

    if (!user) {
      const guestRole = DEFAULT_ROLES.find((r) => r.id === 'guest');
      return normalizePermissions(guestRole?.permissions || []).includes(perm);
    }

    if (role === 'root' || role === CHIEF_ADMIN_ID) {
      return true;
    }

    const roleDef = roles.find((r) => r.id === role);
    return normalizePermissions(roleDef?.permissions || []).includes(perm);
  };

  const activeUserIds = new Set(activeUsers.map((u) => u.id));
  const isUserOnline = (uid) => Boolean(uid && activeUserIds.has(uid));

  return {
    user,
    profile,
    meRole: user ? role : '',
    setProfile: noop('auth.setProfile'),
    authError: null,
    isRootAdmin: Boolean(user && role === CHIEF_ADMIN_ID && status !== 'banned'),
    settings,
    loading: false,
    readMap,
    readMapReady: true,
    categories,
    categoryGroups,
    forumStateLoading: false,
    forumStateError: null,
    ...(gateBootstrap ? {
      gateMode: gateBootstrap.gateMode,
      gate: gateBootstrap.gate,
    } : {
      gateMode: false,
      gate: null,
    }),
    unreadTopicsCount: user ? 2 : 0,
    dmUnread: user ? { total: 1, conversations: {}, topics: 2, notifications: 1 } : { total: 0, conversations: {}, topics: 0, notifications: 0 },
    activeDmConvId: null,
    setActiveDmConvId: noop('auth.setActiveDmConvId'),
    isMarkingAllRead: false,
    markTopicRead: noopAsync('auth.markTopicRead'),
    markAllRead: noopAsync('auth.markAllRead'),
    loginWithGoogle: noopAsync('auth.loginWithGoogle'),
    loginWithProvider: noopAsync('auth.loginWithProvider'),
    loginWithTelegram: noopAsync('auth.loginWithTelegram'),
    registerWithEmail: noopAsync('auth.registerWithEmail'),
    loginWithEmail: noopAsync('auth.loginWithEmail'),
    resetPassword: noopAsync('auth.resetPassword'),
    resendVerificationEmail: noopAsync('auth.resendVerificationEmail'),
    checkVerificationStatus: noopAsync('auth.checkVerificationStatus', false),
    emailUnverified: false,
    setEmailUnverified: noop('auth.setEmailUnverified'),
    pendingEmail: '',
    isPendingApproval: Boolean(user && status === 'pending'),
    canPostGlobally,
    logout: noopAsync('auth.signOut'),
    updateSettings: noopAsync('auth.updateSettings'),
    updateProfile: noopAsync('auth.updateProfile'),
    applyOwnAvatarUrl: noop('auth.applyOwnAvatarUrl'),
    applyOwnHeroUrl: noop('auth.applyOwnHeroUrl'),
    setLastSelectedMask: noopAsync('auth.setLastSelectedMask'),
    recordActivity: noop('auth.recordActivity'),
    refreshForumState: noopAsync('auth.refreshForumState'),
    scheduleForumStateRefresh: noop('auth.scheduleForumStateRefresh'),
    applyForumState: noop('auth.applyForumState'),
    forumStats,
    ...(forumState ? {
      categories: forumState.categories ?? categories,
      categoryGroups: forumState.categoryGroups ?? categoryGroups,
      forumStateLoading: Boolean(forumState.loading),
      forumStateError: forumState.error ?? null,
    } : {}),
    dailyActiveUsers: activeUsers,
    updateLocalTopicLastPost: noop('auth.updateLocalTopicLastPost'),
    updateLocalTopicPostsCount: noop('auth.updateLocalTopicPostsCount'),
    hasPermission,
    roles,
    activeUsers,
    activeUserIds,
    isUserOnline,
    PERMISSIONS,
    DEFAULT_ROLES,
  };
};

const ToastLoggerBridge = ({ onAction, children }) => {
  const parentToast = useContext(ToastContext);
  const showToast = useCallback((message, variant = 'success', duration = 4000) => {
    onAction?.('toast.show', { message, variant, duration });
    parentToast?.showToast?.(message, variant, duration);
  }, [onAction, parentToast]);

  const value = useMemo(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
    </ToastContext.Provider>
  );
};

const SandboxProviders = ({
  card,
  role = 'player',
  status = 'active',
  lang = 'ru',
  onSelectLang,
  settingsVariant = 'open',
  settingsOverrides = null,
  profileOverrides = null,
  forumStateOverrides = null,
  gateBootstrapOverrides = null,
  previewHeaderOverride = null,
  previewFooterOverride = null,
  reactionsEnabled = true,
  onAction,
  children,
}) => {
  const settings = useMemo(
    () => makeSettingsFixture(settingsVariant, settingsOverrides),
    [settingsVariant, settingsOverrides]
  );

  const authValue = useMemo(
    () => makeMockAuth({ role, status, settings, profileOverrides, forumState: forumStateOverrides, gateBootstrap: gateBootstrapOverrides, onAction }),
    [role, status, settings, profileOverrides, forumStateOverrides, gateBootstrapOverrides, onAction]
  );

  const i18nValue = useMemo(() => ({
    lang,
    setLang: async (nextLang) => {
      onAction?.('i18n.setLang', { lang: nextLang });
      onSelectLang?.(nextLang);
    },
    t: makeTranslator(lang),
    translations,
  }), [lang, onSelectLang, onAction]);

  const designValue = useMemo(() => {
    const resolved = resolveActiveDesign(settings, card || null);
    return {
      activeDesign: card || null,
      resolvedDesign: {
        ...resolved,
        headerHtml: previewHeaderOverride ?? resolved.headerHtml,
        footerHtml: previewFooterOverride ?? resolved.footerHtml,
      },
      previewDesignId: null,
    };
  }, [settings, card, previewHeaderOverride, previewFooterOverride]);

  const themeValue = useMemo(() => {
    const baseTheme = card?.isDefaultDesign
      ? (card.key || 'dark')
      : resolveDesignBaseTheme(card, settings);
    return {
      theme: baseTheme,
      setTheme: (nextTheme) => onAction?.('theme.setTheme', { theme: nextTheme }),
      changeGuestTheme: (nextTheme) => onAction?.('theme.changeGuestTheme', { theme: nextTheme }),
    };
  }, [card, settings, onAction]);

  const titleValue = useMemo(() => ({
    setPageTitle: (nextTitle) => onAction?.('title.setPageTitle', { title: nextTitle }),
    unreadCount: 0,
  }), [onAction]);

  const smilesValue = useMemo(() => ({
    uid: authValue.user?.uid || '',
    defaultGroups: DEFAULT_SMILE_GROUPS,
    defaultSmilesMap: SMILES_MAP,
    smilesMap: SMILES_MAP,
    conflictingUserSmileIds: EMPTY_SET,
    userSmiles: EMPTY_LIST,
    userGroups: EMPTY_LIST,
    limits: { maxTotal: 10000, maxPerGroup: 10000 },
    loading: false,
    error: null,
    userLoading: false,
    userError: null,
    canUseCustomSmiles: Boolean(authValue.user),
    refreshDefaultSmiles: () => Promise.resolve(DEFAULT_SMILE_GROUPS),
    refreshUserSmiles: () => Promise.resolve(EMPTY_LIST),
    addUserSmile: () => Promise.resolve(null),
    editUserSmile: () => Promise.resolve(null),
    removeUserSmile: () => Promise.resolve(null),
    renameUserGroup: () => Promise.resolve(null),
    removeUserGroup: () => Promise.resolve(null),
  }), [authValue.user]);

  const reactionsValue = useMemo(() => {
    const enabled = Boolean(settings?.enableReactions !== false && reactionsEnabled);
    return {
      reactionsEnabled: enabled,
      reactionGroups: enabled ? REACTION_GROUPS : EMPTY_LIST,
      reactionItems: enabled ? REACTION_ITEMS : EMPTY_LIST,
      reactionsByKey: enabled ? REACTIONS_BY_KEY : EMPTY_OBJ,
      itemsByGroup: enabled ? ITEMS_BY_GROUP : EMPTY_MAP,
      recentKeys: enabled ? RECENT_REACTION_KEYS : EMPTY_LIST,
      loading: false,
      error: null,
      refreshReactionsCatalog: () => Promise.resolve(null),
      recordRecentReaction: (reactionKey) => onAction?.('reactions.recordRecent', { reactionKey }),
    };
  }, [settings?.enableReactions, reactionsEnabled, onAction]);

  return (
    <SandboxOptOutProvider>
    <AuthContext.Provider value={authValue}>
      <I18nContext.Provider value={i18nValue}>
        <DesignContext.Provider value={designValue}>
          <ThemeContext.Provider value={themeValue}>
            <TitleContext.Provider value={titleValue}>
              <ToastProvider>
                <ToastLoggerBridge onAction={onAction}>
                  <SmilesContext.Provider value={smilesValue}>
                    <ReactionsContext.Provider value={reactionsValue}>
                      {children}
                    </ReactionsContext.Provider>
                  </SmilesContext.Provider>
                </ToastLoggerBridge>
              </ToastProvider>
            </TitleContext.Provider>
          </ThemeContext.Provider>
        </DesignContext.Provider>
      </I18nContext.Provider>
    </AuthContext.Provider>
    </SandboxOptOutProvider>
  );
};

export default SandboxProviders;
