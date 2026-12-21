import { DEFAULT_GLOBAL_SETTINGS } from '../../../api/admin';
import { makeAvatarDataUri } from './assets';

// Local identity placeholders (data-URI): a photoless fixture author must
// resolve to these, never to the DiceBear external fallback in identity.js —
// the sandbox makes no external requests (check-sandbox-isolation).
export const SANDBOX_NO_AVATAR_PLACEHOLDER = makeAvatarDataUri('?', '#6b7280');
export const SANDBOX_GUEST_PLACEHOLDER = makeAvatarDataUri('G', '#374151');

export const SETTINGS_VARIANTS = {
  open: {
    ...DEFAULT_GLOBAL_SETTINGS,
    forumName: 'Aerun Roleplay',
    whitelistMode: false,
    maintenanceMode: false,
    enableDice: true,
    enableCharacters: true,
    enableReputation: true,
    enableReactions: true,
    enableAchievements: true,
    defaultDesignId: 'dark',
    noAvatarAvatar: SANDBOX_NO_AVATAR_PLACEHOLDER,
    guestAvatar: SANDBOX_GUEST_PLACEHOLDER,
  },
  white_wall: {
    ...DEFAULT_GLOBAL_SETTINGS,
    forumName: 'Aerun Private Realm',
    whitelistMode: true,
    maintenanceMode: false,
    registrationEnabled: true,
    requireApproval: true,
    defaultDesignId: 'dark',
    noAvatarAvatar: SANDBOX_NO_AVATAR_PLACEHOLDER,
    guestAvatar: SANDBOX_GUEST_PLACEHOLDER,
  },
  maintenance: {
    ...DEFAULT_GLOBAL_SETTINGS,
    forumName: 'Aerun Roleplay',
    whitelistMode: true,
    maintenanceMode: true,
    showMaintenanceMessage: true,
    maintenanceMessage: 'Scheduled world maintenance in progress.',
    defaultDesignId: 'dark',
    noAvatarAvatar: SANDBOX_NO_AVATAR_PLACEHOLDER,
    guestAvatar: SANDBOX_GUEST_PLACEHOLDER,
  },
  features_off: {
    ...DEFAULT_GLOBAL_SETTINGS,
    forumName: 'Aerun Minimal',
    whitelistMode: false,
    maintenanceMode: false,
    enableDice: false,
    enableCharacters: false,
    enableReputation: false,
    enableReactions: false,
    enableAchievements: false,
    defaultDesignId: 'dark',
    noAvatarAvatar: SANDBOX_NO_AVATAR_PLACEHOLDER,
    guestAvatar: SANDBOX_GUEST_PLACEHOLDER,
  },
};

export const makeSettingsFixture = (variant = 'open', overrides = {}) => {
  const base = SETTINGS_VARIANTS[variant] || SETTINGS_VARIANTS.open;
  return {
    ...base,
    ...(overrides || {}),
  };
};
