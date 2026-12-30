import { sendApi } from './pocketbase';
import { logAdminAction } from './audit';
import { DEFAULT_ROLES } from '../constants/permissions';

export const DEFAULT_GLOBAL_SETTINGS = {
  forumName: 'Aerun Forum',
  headerHtml: '',
  customFooterHtml: '',
  registrationEnabled: true,
  requireApproval: true,
  whitelistMode: false,
  maintenanceMode: false,
  maxCharsPerPost: 15000,
  postsPerPage: 20,
  topicsPerPage: 20,
  maxPostsPerTopic: 1000,
  maxCharactersPerUser: 10,
  enableReputation: true,
  reputationStyle: 'both',
  // Gamification systems: separate master toggles, off until the server
  // snapshot says otherwise (the snapshot spreads over these defaults).
  enableEconomy: false,
  enableRewards: false,
  enableInventory: false,
  enableAchievements: false,
  // Top page + general forum timezone (PLAN_TOP_PAGE.md).
  enableTopPage: false,
  topPageConfig: { order: [], disabled: [] },
  forumTimezone: 'UTC',
  enableCharacters: true,
  enableDice: true,
  enableReactions: true,
  showGamePostCountInPosts: false,
  allowGifAvatars: true,
  allowGifInPosts: true,
  allowUserCustomDesign: true,
  defaultDesignId: '',
  // Force marker (brief §2): the forced design IS the current default —
  // these two fields only say whether a force is active and which enable
  // it was. Only the force endpoint writes them, never the generic
  // settings PATCH.
  designForceEnabled: false,
  designForceVersion: 0,
  faviconUrl: '',
  spinnerUrl: '',
  navbarLogoUrl: '',
  // Admin-uploaded identity placeholder images (plan I5/D2). Empty means "no
  // custom image", and the frontend falls back to its neutral default. Read by
  // every visitor from the public settings snapshot, so guests render an
  // account without an avatar the same way a signed-in member does.
  noAvatarAvatar: '',
  guestAvatar: '',
  // Web Push / PWA (migration 1780100001). Empty text/icon fields mean "use
  // the built-in default" — the dynamic manifest resolves them server-side.
  pushEnabled: true,
  pwaName: '',
  pwaShortName: '',
  pwaDescription: '',
  pwaIcon192Url: '',
  pwaIcon512Url: '',
  pwaIconMaskableUrl: '',
  pwaIconAppleTouchUrl: '',
  pwaIconBadgeUrl: '',
  // Discoverability: noindex ON until the admin turns it off in
  // Settings -> Accessibility & SEO (snapshot overrides this).
  seoNoindex: true,
  metaDescriptionRu: '',
  metaDescriptionEn: '',
  metaOgImageUrl: '',
};

let _settingsCache = null;
const _settingsSubscribers = new Set();

export const fetchGlobalSettings = async () => {
  try {
    const res = await sendApi('/api/aerun/settings');
    if (res?.settings) {
      _settingsCache = { ...DEFAULT_GLOBAL_SETTINGS, ...res.settings };
    }
  } catch (err) {
    console.warn('[fetchGlobalSettings err]', err);
    if (!_settingsCache) {
      _settingsCache = DEFAULT_GLOBAL_SETTINGS;
    }
  }
  const snapshot = _settingsCache;
  _settingsSubscribers.forEach(cb => {
    try { cb(snapshot); } catch (e) { console.error(e); }
  });
  return snapshot;
};

export const getGlobalSettings = (callback) => {
  _settingsSubscribers.add(callback);
  if (_settingsCache) {
    callback(_settingsCache);
  } else {
    fetchGlobalSettings();
  }
  return () => {
    _settingsSubscribers.delete(callback);
  };
};

// Stored /llms.txt content for the SEO tab (manage-forum only). Kept
// out of the public settings snapshot: it can be large, and guests
// read the file itself at /llms.txt.
export const fetchAdminLlmsTxt = async () => sendApi('/api/aerun/admin/settings/llms-txt');

export const updateGlobalSettings = async (settings, _performerId) => {
  try {
    const res = await sendApi('/api/aerun/admin/settings', {
      method: 'PATCH',
      body: settings
    });
    if (res?.settings) {
      _settingsCache = { ...DEFAULT_GLOBAL_SETTINGS, ...res.settings };
      _settingsSubscribers.forEach(cb => {
        try { cb(_settingsCache); } catch (e) { console.error(e); }
      });
    }
    return _settingsCache;
  } catch (err) {
    console.warn('[updateGlobalSettings err]', err);
    throw err;
  }
};

// Force the current default design on everyone (brief §2/§3): enable
// rewrites every member's saved theme to the default and bumps the force
// version; disable only clears the flag, with no rewrite back. The server
// answers { designForceEnabled, designForceVersion, rewrittenCount,
// totalUsers }. The snapshot is refetched afterwards (same pattern as
// updateGlobalSettings) so AdminPage/DesignsTab see the new
// designForceEnabled/designForceVersion without a reload.
export const forceDesign = async ({ enabled }) => {
  try {
    const res = await sendApi('/api/aerun/settings/design-force', {
      method: 'POST',
      body: { enabled }
    });
    await fetchGlobalSettings();
    return res;
  } catch (err) {
    console.warn('[forceDesign err]', err);
    throw err;
  }
};

/**
 * uploadIdentityPlaceholder stores an admin-uploaded image as one of the two
 * identity placeholder avatars and returns the new reference.
 *
 * `kind` is 'no-avatar' (shown for an account without an avatar) or 'guest'
 * (shown for an anonymous visitor). The bytes go to the server as multipart, exactly like a
 * user avatar: the reference column is a short /api/files path and can never
 * hold the bytes themselves, so a client-side data URL is never produced. The
 * command is a replace, so a retried upload converges on one stored file.
 */
export const uploadIdentityPlaceholder = async (kind, blob, filename = `${kind}.png`) => {
  const form = new FormData();
  form.append('file', blob, filename);
  const res = await sendApi(`/api/aerun/admin/settings/placeholder/${kind}`, {
    method: 'PUT',
    body: form
    // No Content-Type: the browser sets it with the multipart boundary.
  });
  // Refresh the shared cache so every subscriber (including the forum chrome)
  // sees the new placeholder without a second round trip.
  if (res?.avatar_url) {
    _settingsCache = { ...DEFAULT_GLOBAL_SETTINGS, ...(_settingsCache || {}), [kind === 'guest' ? 'guestAvatar' : 'noAvatarAvatar']: res.avatar_url };
    _settingsSubscribers.forEach(cb => {
      try { cb(_settingsCache); } catch (e) { console.error(e); }
    });
  }
  return res?.avatar_url || '';
};

/**
 * uploadGateImage stores an admin-uploaded gate-page image (side image or
 * page background) on the forum_settings singleton and returns the new
 * `/api/files/...` path. That server-returned path is the ONLY way an
 * image path enters the gatePages config (plan Sprint 4 step 3): the
 * gate editor never accepts a typed URL.
 */
export const uploadGateImage = async (blob, filename = 'gate.png', page = '', slot = 'image') => {
  const form = new FormData();
  form.append('file', blob, filename);
  // The server stores one file per gate page AND slot (gate_image_<page>
  // for the side image, gate_background_<page> for the background): a
  // shared field would delete the other slot's file on every new upload.
  if (page) form.append('page', page);
  if (slot) form.append('slot', slot);
  const res = await sendApi('/api/aerun/admin/settings/gate-image', {
    method: 'PUT',
    body: form
  });
  return res?.path || '';
};

/**
 * uploadSettingsFavicon stores an admin-uploaded favicon image on the
 * forum_settings singleton and returns the new `/api/files/...` path.
 */
export const uploadSettingsFavicon = async (blob, filename = 'favicon.png') => {
  const form = new FormData();
  form.append('file', blob, filename);
  const res = await sendApi('/api/aerun/admin/settings/favicon', {
    method: 'PUT',
    body: form
  });
  if (res?.favicon_url) {
    _settingsCache = { ...DEFAULT_GLOBAL_SETTINGS, ...(_settingsCache || {}), faviconUrl: res.favicon_url };
    _settingsSubscribers.forEach(cb => {
      try { cb(_settingsCache); } catch (e) { console.error(e); }
    });
  }
  return res?.favicon_url || '';
};

/**
 * uploadSettingsSpinner stores an admin-uploaded spinner image on the
 * forum_settings singleton and returns the new `/api/files/...` path.
 */
export const uploadSettingsSpinner = async (blob, filename = 'spinner.png') => {
  const form = new FormData();
  form.append('file', blob, filename);
  const res = await sendApi('/api/aerun/admin/settings/spinner', {
    method: 'PUT',
    body: form
  });
  if (res?.spinner_url) {
    _settingsCache = { ...DEFAULT_GLOBAL_SETTINGS, ...(_settingsCache || {}), spinnerUrl: res.spinner_url };
    _settingsSubscribers.forEach(cb => {
      try { cb(_settingsCache); } catch (e) { console.error(e); }
    });
  }
  return res?.spinner_url || '';
};

/**
 * uploadSettingsNavbarLogo stores an admin-uploaded navbar logo on the
 * forum_settings singleton and returns the new `/api/files/...` path. The
 * navbar renders it (capped at 135x40) in place of the home icon; an empty
 * `navbarLogoUrl` in settings means "no logo, show the icon".
 */
export const uploadSettingsNavbarLogo = async (blob, filename = 'logo.png') => {
  const form = new FormData();
  form.append('file', blob, filename);
  const res = await sendApi('/api/aerun/admin/settings/navbar-logo', {
    method: 'PUT',
    body: form
  });
  if (res?.navbar_logo_url) {
    _settingsCache = { ...DEFAULT_GLOBAL_SETTINGS, ...(_settingsCache || {}), navbarLogoUrl: res.navbar_logo_url };
    _settingsSubscribers.forEach(cb => {
      try { cb(_settingsCache); } catch (e) { console.error(e); }
    });
  }
  return res?.navbar_logo_url || '';
};

/**
 * uploadPwaIcon stores an admin-uploaded PWA icon on the forum_settings
 * singleton and returns the new `/api/files/...` path.
 *
 * `kind` is one of 'icon-192', 'icon-512', 'icon-maskable', 'apple-touch',
 * 'badge'. The bytes go to the server as multipart, exactly like the
 * favicon: the reference column is a short /api/files path and can never
 * hold the bytes themselves.
 */
export const uploadPwaIcon = async (kind, blob, filename = `${kind}.png`) => {
  const form = new FormData();
  form.append('file', blob, filename);
  const res = await sendApi(`/api/aerun/admin/settings/pwa-icon/${kind}`, {
    method: 'PUT',
    body: form
  });
  if (res?.icon_url) {
    const key = {
      'icon-192': 'pwaIcon192Url',
      'icon-512': 'pwaIcon512Url',
      'icon-maskable': 'pwaIconMaskableUrl',
      'apple-touch': 'pwaIconAppleTouchUrl',
      badge: 'pwaIconBadgeUrl',
    }[kind];
    if (key) {
      _settingsCache = { ...DEFAULT_GLOBAL_SETTINGS, ...(_settingsCache || {}), [key]: res.icon_url };
      _settingsSubscribers.forEach(cb => {
        try { cb(_settingsCache); } catch (e) { console.error(e); }
      });
    }
  }
  return res?.icon_url || '';
};

// --- Admin Secrets & Integrations ---

export const fetchAdminSecrets = async () => {
  return await sendApi('/api/aerun/admin/secrets');
};

export const updateAdminSecrets = async (payload) => {
  return await sendApi('/api/aerun/admin/secrets', {
    method: 'PATCH',
    body: payload
  });
};

export const downloadGeoIPDatabase = async () => {
  return await sendApi('/api/aerun/admin/geoip/download', {
    method: 'POST',
    body: {}
  });
};

// --- Sign-in providers (Sprint 7) ---

export const fetchAdminAuthProviders = async () => {
  return await sendApi('/api/aerun/admin/auth-providers');
};

export const updateAdminAuthProvider = async (payload) => {
  return await sendApi('/api/aerun/admin/auth-providers', {
    method: 'PATCH',
    body: payload
  });
};

// --- Root handover ---

/**
 * The exact phrase the server requires to confirm a root handover.
 *
 * Exported so the modal asks for the same string the backend demands. A second
 * hardcoded copy would be free to drift, and the failure would be a dialog that
 * says "confirmed" while the server answers 400 — which is precisely the kind
 * of false success this command is meant to prevent.
 */
export const TRANSFER_PHRASE = 'TRANSFER ROOT';

/**
 * Hand the chief-admin role to another account. ONE-WAY and irreversible: the
 * caller becomes an admin and cannot take the role back, because
 * `PATCH /admin/users/{id}` refuses to write `root` for anybody.
 *
 * @param {{successorId: string, password: string, confirmPhrase: string}} input
 */
export const transferRoot = async ({ successorId, password, confirmPhrase }) => {
  return await sendApi('/api/aerun/admin/transfer-root', {
    method: 'POST',
    body: {
      successor_id: successorId,
      password,
      confirm_phrase: confirmPhrase
    }
  });
};

// --- User Management ---

/**
 * Read ONE page of the staff list: GET /admin/users?page=N&search=…
 *
 * The server caps a page at 30 (and clamps perPage, not honours it), so the
 * table paginates server-side: the caller asks for the page it renders and
 * counts on `totalPages` for the footer. This is the LIST endpoint — the
 * moderation columns (`status`, `verified`) and NO email come with it, per
 * the same whitelist every other admin users route speaks.
 *
 * `search` narrows by nickname substring before the page is cut (server
 * side), so the pagination the client renders counts the narrowed set.
 *
 * The path is a literal prefix with the query appended, not an opaque
 * parameter: scripts/audit-endpoints.mjs resolves routes by reading the
 * string literal inside each sendApi call.
 *
 * @param {{page?: number, perPage?: number, search?: string}} [query]
 */
export const fetchAdminUsers = async ({ page = 1, perPage = 30, search = '' } = {}) => {
  const params = new URLSearchParams({ page: String(page), perPage: String(perPage) });
  if (search) params.set('search', search);
  try {
    return await sendApi(`/api/aerun/admin/users?${params.toString()}`);
  } catch (err) {
    console.warn('[fetchAdminUsers err]', err);
    throw err;
  }
};

// Approving clears the STATUS only. The account was already created with the
// player role (register.go), so naming a role here would also overwrite it —
// which is invisible in the common case and destructive for an admin who
// happens to approve an account that was manually re-roled meanwhile.
export const approveUser = async (uid, performerId) => {
  await sendApi(`/api/aerun/admin/users/${uid}`, {
    method: 'PATCH',
    body: { status: 'active' }
  });
  await logAdminAction('user_approved', performerId, { targetId: uid });
};

export const deleteUser = async (uid, performerId, { deletePosts = false } = {}) => {
  await sendApi(`/api/aerun/admin/users/${uid}`, {
    method: 'DELETE',
    body: { delete_posts: deletePosts }
  });
  await logAdminAction('user_deleted', performerId, { targetId: uid, delete_posts: deletePosts });
};

// deleteUserPosts removes every post and topic a member owns, for the
// "Delete all posts" button on a deleted member's profile (ProfilePage).
// The server answers { deleted_topics, deleted_posts, request_id }; the
// caller reads deleted_posts for the toast. The audit record is written
// server-side inside the endpoint, like every other mutation;
// logAdminAction here is the same no-op every other admin call carries.
export const deleteUserPosts = async (uid, performerId) => {
  const result = await sendApi(`/api/aerun/admin/users/${uid}/posts`, {
    method: 'DELETE'
  });
  await logAdminAction('user_posts_deleted', performerId, { targetId: uid });
  return result;
};

export const rejectUser = async (uid, performerId) => {
  await deleteUser(uid, performerId);
};

// `banned` and `pending` are ACCOUNT STATUSES, not roles (see the Role/Status
// split in internal/auth: the legacy pseudo-roles are deliberately absent from
// the role vocabulary). Sending role:'banned' made every ban fail with 400
// "invalid role value", because the role column validates against the roles
// registry, where no such row exists.
//
// The role is left untouched. NarrowForStatus strips EVERY permission for a
// banned account, so the role never decides what a ban grants; keeping it is
// what lets Unban restore the account to where it actually was instead of
// flattening everyone to Player.
export const banUser = async (uid, performerId, { reason = '', until = '' } = {}) => {
  await sendApi(`/api/aerun/admin/users/${uid}`, {
    method: 'PATCH',
    body: { status: 'banned', ban_reason: reason, ban_until: until }
  });
  await logAdminAction('user_banned', performerId, { targetId: uid });
};

export const unbanUser = async (uid, performerId) => {
  // status only, for the same reason: the role was never changed by the ban.
  await sendApi(`/api/aerun/admin/users/${uid}`, {
    method: 'PATCH',
    body: { status: 'active' }
  });
  await logAdminAction('user_unbanned', performerId, { targetId: uid });
};

// The role and the status are separate axes. Only a change to the ROLE implies
// a status flip; assigning a real role never implies banning anyone.
// notifyRoleChange defaults to true (the AdminPage checkbox is checked by
// default); omitting the flag still notifies the member.
export const updateUserRole = async (uid, roleId, performerId, notifyRoleChange = true) => {
  await sendApi(`/api/aerun/admin/users/${uid}`, {
    method: 'PATCH',
    body: { role: roleId, notify_role_change: notifyRoleChange }
  });
  await logAdminAction('user_role_updated', performerId, { targetId: uid, roleId });
};

let _rolesCache = null;

// The role registry is mutable, so this is not a load-once subscription: the
// admin panel creates, edits and deletes roles, and AuthProvider holds the
// single copy every consumer renders from. Keeping the fetch fire-and-forget
// meant a mutation cleared _rolesCache and nothing re-read it, so the table
// kept painting the pre-mutation list until a full page reload.
//
// Subscribers are kept in a set rather than in per-subscription closures so
// refreshRoles() can push to all of them. Without that, each caller would need
// its own timer and they would drift.
const _roleSubscribers = new Set();

const normalizeRole = d => ({
  id: d.role_id || d.id,
  name: d.name,
  color: d.color,
  rank: d.rank,
  is_system: d.is_system,
  // The base role is what the admin panel pre-fills a derived role from and
  // what the delete-revert falls back to. Dropping it here made both read
  // undefined for every role that had one.
  base_role_id: d.base_role_id || '',
  max_characters_limit: d.max_characters_limit,
  permissions: d.permissions || []
});

// The role EDITOR's list: GET /admin/roles, behind `manage_roles`.
//
// The public `/roles` route now serves badge fields only (role_id, name, rank,
// color) because it is ungated — a badge must render for a signed-out visitor.
// Everything the editor needs beyond that (permissions, is_system, base_role_id,
// max_characters_limit, and the record `id` the mutation routes address) lives
// here.
//
// It is a separate read rather than a wider public one because those fields ARE
// the security model: publishing them to everyone let a guest read exactly what
// each role may do and which roles are privileged, before choosing an account to
// target. A member's own effective permission set comes from `/me` instead, which
// is the answer to a different question — see subscribeToEffectivePermissions.
export const fetchAdminRoles = async () => {
  const res = await sendApi('/api/aerun/admin/roles');
  const records = res?.items || [];
  return records.map(normalizeRole);
};

const fetchRoles = async () => {
  try {
    const res = await sendApi('/api/aerun/roles');
    const records = res?.items || [];
    // An empty registry is a real state (every role deleted is impossible —
    // system roles cannot be deleted — but a failed read is not), so the
    // fallback only guards the error path and a genuinely empty response.
    _rolesCache = records.length > 0 ? records.map(normalizeRole) : DEFAULT_ROLES;
  } catch {
    _rolesCache = DEFAULT_ROLES;
  }
  // One call per subscriber with the whole list, matching what
  // subscribeToRoles delivers on first paint. Iterating the roles instead would
  // fire N callbacks each carrying the full array, so a five-role registry
  // would re-render AuthProvider five times per mutation.
  const snapshot = _rolesCache;
  _roleSubscribers.forEach(cb => cb(snapshot));
  return snapshot;
};

// Forces a re-read and notifies every subscriber. Called after each mutation so
// the panel reflects the change without a reload.
export const refreshRoles = async () => {
  _rolesCache = null;
  return fetchRoles();
};

export const subscribeToRoles = (callback) => {
  _roleSubscribers.add(callback);

  if (_rolesCache) {
    callback(_rolesCache);
  } else {
    fetchRoles();
  }

  return () => {
    _roleSubscribers.delete(callback);
  };
};

// Each mutation re-reads the registry rather than just clearing the cache.
// These functions used to swallow the error into console.warn and fall through,
// which hid two failures at once: a rejected request still resolved, so the
// caller showed a success toast, and nothing re-read the cache, so the table
// kept the stale list. The error is re-thrown for the caller to surface.
export const addRole = async (roleData, performerId) => {
  try {
    const res = await sendApi('/api/aerun/roles', {
      method: 'POST',
      body: {
        ...roleData,
        role_id: roleData.name.toLowerCase().replace(/[^a-z0-9]/g, '_')
      }
    });
    await logAdminAction('role_created', performerId, { targetId: res?.id, roleName: roleData.name });
    await refreshRoles();
    return res?.id;
  } catch (err) {
    console.warn('[addRole err]', err);
    throw err;
  }
};

export const updateRole = async (id, roleData, performerId) => {
  try {
    await sendApi(`/api/aerun/roles/${id}`, {
      method: 'PATCH',
      body: roleData
    });
    await logAdminAction('role_updated', performerId, { targetId: id, roleName: roleData.name });
    await refreshRoles();
  } catch (err) {
    console.warn('[updateRole err]', err);
    throw err;
  }
};

export const deleteRole = async (id, isSystem, performerId) => {
  if (isSystem) {
    throw new Error('System roles cannot be deleted');
  }
  try {
    const result = await sendApi(`/api/aerun/roles/${id}`, {
      method: 'DELETE'
    });
    await logAdminAction('role_deleted', performerId, { targetId: id });
    await refreshRoles();
    return result;
  } catch (err) {
    console.warn('[deleteRole err]', err);
    // A refusal (a category still grants this role, or holders have no base
    // to fall back to) is an expected outcome the admin needs to read, not a
    // warning to swallow.
    throw err;
  }
};

export const seedSystemRoles = async (_defaultRoles) => {
  // System roles are already seeded by Go backend migration
};

// --- Email Template Management ---

/**
 * Fetches the current email wrapper, whether it's custom, and the default wrapper.
 * @returns {{ wrapper: string, is_custom: boolean, default_wrapper: string }}
 */
export const fetchEmailTemplates = async () => {
  try {
    return await sendApi('/api/aerun/admin/email-templates');
  } catch (err) {
    console.warn('[fetchEmailTemplates err]', err);
    throw err;
  }
};

/**
 * Saves a new global email wrapper. The wrapper must contain {CONTENT}.
 * Sending an empty string resets to the built-in default.
 * @param {string} wrapper - The HTML wrapper string.
 * @returns {{ wrapper: string, is_custom: boolean }}
 */
export const updateEmailWrapper = async (wrapper) => {
  try {
    return await sendApi('/api/aerun/admin/email-templates', {
      method: 'PUT',
      body: { wrapper }
    });
  } catch (err) {
    console.warn('[updateEmailWrapper err]', err);
    throw err;
  }
};

/**
 * Sends a test email to the current admin's address using the active wrapper.
 * @returns {{ sent_to: string }}
 */
export const sendTestEmail = async () => {
  try {
    return await sendApi('/api/aerun/admin/email-templates/test', {
      method: 'POST'
    });
  } catch (err) {
    console.warn('[sendTestEmail err]', err);
    throw err;
  }
};

/**
 * bulkUpdateUsers performs one bulk operation (role change or ban/unban) over
 * a list of users. The server answers 200 even when individual targets fail,
 * so the promise resolves with { processed, succeeded, failed, items } and
 * the caller must inspect `res.failed` / `res.items`. It rejects only on a bad
 * body (400) or a missing actor-level right (403).
 */
export const bulkUpdateUsers = async (ids, { role, status, notify_role_change = true } = {}) => {
  return await sendApi('/api/aerun/admin/users/bulk', {
    method: 'PATCH',
    body: { ids, role, status, notify_role_change }
  });
};

/**
 * bulkDeleteUsers soft-deletes a list of users in one command, optionally
 * purging their content. Same error contract as bulkUpdateUsers.
 */
export const bulkDeleteUsers = async (ids, { delete_posts = false } = {}) => {
  return await sendApi('/api/aerun/admin/users/bulk', {
    method: 'DELETE',
    body: { ids, delete_posts }
  });
};

/**
 * fetchUsersContentCounts asks the server how much content the
 * "delete all their content" option would destroy for each account:
 * { items: [{ id, topics, posts }] } — owned topics and owned posts.
 * Read-only, no idempotency key needed.
 */
export const fetchUsersContentCounts = async (ids) => {
  return await sendApi('/api/aerun/admin/users/content-counts', {
    method: 'POST',
    body: { ids }
  });
};

// ── Custom profile field definitions (manage_profile_fields) ──────────────
// The server owns every rule (key grammar, type set, per-type ceilings,
// the 50-active cap, delete-with-values refusal). These helpers only move
// the payload and hand back the confirmed definition.

/**
 * fetchProfileFieldDefinitions lists every definition (including inactive
 * ones) with its filled-value count: { fields: [...] }.
 */
export const fetchProfileFieldDefinitions = async () => {
  const res = await sendApi('/api/aerun/admin/profile-fields');
  return Array.isArray(res?.fields) ? res.fields : [];
};

/**
 * createProfileFieldDefinition creates one field. The server answers the
 * stored definition (with per-type max_length default applied).
 */
export const createProfileFieldDefinition = async (definition) => {
  const res = await sendApi('/api/aerun/admin/profile-fields', {
    method: 'POST',
    body: definition,
  });
  return res?.field || null;
};

/**
 * updateProfileFieldDefinition patches one definition by its record id.
 * `key` is immutable server-side; a changed key is a 400 there.
 */
export const updateProfileFieldDefinition = async (id, definition) => {
  const res = await sendApi(`/api/aerun/admin/profile-fields/${id}`, {
    method: 'PATCH',
    body: definition,
  });
  return res?.field || null;
};

/**
 * deleteProfileFieldDefinition deletes a definition that holds no values.
 * The server refuses with 409 while values exist (deactivate instead).
 */
export const deleteProfileFieldDefinition = async (id) => {
  return sendApi(`/api/aerun/admin/profile-fields/${id}`, {
    method: 'DELETE',
  });
};
