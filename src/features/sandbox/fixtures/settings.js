import { DEFAULT_GLOBAL_SETTINGS } from '../../../api/admin';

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
    defaultDesignId: 'dark',
  },
  white_wall: {
    ...DEFAULT_GLOBAL_SETTINGS,
    forumName: 'Aerun Private Realm',
    whitelistMode: true,
    maintenanceMode: false,
    registrationEnabled: true,
    requireApproval: true,
    defaultDesignId: 'dark',
  },
  maintenance: {
    ...DEFAULT_GLOBAL_SETTINGS,
    forumName: 'Aerun Roleplay',
    whitelistMode: true,
    maintenanceMode: true,
    showMaintenanceMessage: true,
    maintenanceMessage: 'Scheduled world maintenance in progress.',
    defaultDesignId: 'dark',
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
    defaultDesignId: 'dark',
  },
};

export const makeSettingsFixture = (variant = 'open', overrides = {}) => {
  const base = SETTINGS_VARIANTS[variant] || SETTINGS_VARIANTS.open;
  return {
    ...base,
    ...(overrides || {}),
  };
};
