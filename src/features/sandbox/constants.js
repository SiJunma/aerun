export const VIEWPORT_PRESETS = [
  { id: 'mobile-compact', labelKey: 'sandbox.viewport_mobile_compact', width: 375, height: 667 },
  { id: 'mobile-standard', labelKey: 'sandbox.viewport_mobile_standard', width: 390, height: 844 },
  { id: 'tablet', labelKey: 'sandbox.viewport_tablet', width: 768, height: 1024 },
  { id: 'desktop', labelKey: 'sandbox.viewport_desktop', width: 1080, height: 800 },
  { id: 'desktop-wide', labelKey: 'sandbox.viewport_desktop_wide', width: 1440, height: 900 },
  { id: 'fluid', labelKey: 'sandbox.viewport_fluid', width: null, height: null },
  { id: 'custom', labelKey: 'sandbox.viewport_custom', width: null, height: null },
];

export const DEFAULT_VIEWPORT_ID = 'desktop';

export const SANDBOX_ROLES = [
  { id: 'root', labelKey: 'sandbox.role_root' },
  { id: 'admin', labelKey: 'sandbox.role_admin' },
  { id: 'moderator', labelKey: 'sandbox.role_moderator' },
  { id: 'player', labelKey: 'sandbox.role_player' },
  { id: 'spectator', labelKey: 'sandbox.role_spectator' },
  { id: 'guest', labelKey: 'sandbox.role_guest' },
];

export const SANDBOX_STATUSES = [
  { id: 'active', labelKey: 'sandbox.status_active_account' },
  { id: 'pending', labelKey: 'sandbox.status_pending_account' },
  { id: 'banned', labelKey: 'sandbox.status_banned_account' },
];

export const SANDBOX_LANGUAGES = [
  { id: 'ru', label: 'RU' },
  { id: 'en', label: 'EN' },
];
