// Economy fixtures for the sandbox canvas (CONCEPT_ECONOMY.md). Pure
// data — no network, no live queries (the sandbox isolation gate forbids
// them). The currency descriptor mirrors the server's currencyPayload
// shape; the wallet rows mirror the profile/post DTO keys the server
// sends when the surface is on.

export const ECONOMY_CURRENCY_FIXTURE = {
  enabled: true,
  names: {
    ru_one: 'монета',
    ru_few: 'монеты',
    ru_many: 'монет',
    en_one: 'coin',
    en_other: 'coins',
  },
  symbol: '¤',
  icon_emoji: '🪙',
  icon_url: '',
  icon_color: '',
  show_in_posts: true,
  show_in_members: true,
  show_in_navbar: true,
  balance_visibility: 'members',
  starting_balance: 25,
  max_transfer_amount: 0,
  daily_transfer_limit: 0,
  enable_transfers: true,
  enable_shop: true,
  enable_automation: true,
  forum_timezone: 'America/Toronto',
};

export const ECONOMY_WALLET_FIXTURE = {
  balance: 1250,
  earned_total: 3400,
  held: 150,
  available: 1100,
};

export const ECONOMY_LEDGER_FIXTURE = [
  {
    id: 'sbx-ledger-1',
    type: 'grant',
    status: 'completed',
    currency_id: 'main',
    amount: 150,
    balance_after: 1250,
    earned_after: 3400,
    source: 'admin',
    source_id: 'sbx-post-1',
    reason: 'Event reward',
    created: '2026-12-10T12:00:00.000Z',
  },
  {
    id: 'sbx-ledger-2',
    type: 'welcome',
    status: 'completed',
    currency_id: 'main',
    amount: 25,
    balance_after: 1100,
    earned_after: 3250,
    source: 'rule',
    source_id: '',
    reason: 'starting balance',
    created: '2026-11-02T09:00:00.000Z',
  },
];

export const ECONOMY_GOODS_FIXTURE = [
  {
    id: 'sbx-good-1',
    title: { en: 'Golden Frame', ru: 'Золотая рамка' },
    price: 500,
    stock: 12,
    kind: 'profile_field',
  },
  {
    id: 'sbx-good-2',
    title: { en: 'Lucky Charm', ru: 'Талисман удачи' },
    price: 120,
    stock: null,
    kind: 'item',
  },
];

export const ECONOMY_ITEMS_FIXTURE = [
  {
    id: 'sbx-item-1',
    item_def_id: 'sbx-def-sword',
    quantity: 1,
    serial: 'sbx-def-sword-sbx-item-1',
    origin: 'shop',
    equipped_slot: 'hand',
    created: '2026-12-01T10:00:00.000Z',
    def: {
      id: 'sbx-def-sword',
      name: { en: 'Steel Sword', ru: 'Стальной меч' },
      description: { en: 'A trusty blade.', ru: 'Надёжный клинок.' },
      icon: '🗡️',
      rarity_tier: 'rare',
      stackable: false,
      can_gift: true,
      tradeable: false,
      sellable_back: true,
      destructible: true,
      account_bound: false,
      equip_slot: 'hand',
      enabled: true,
    },
  },
  {
    id: 'sbx-item-2',
    item_def_id: 'sbx-def-potion',
    quantity: 4,
    serial: '',
    origin: 'admin',
    equipped_slot: '',
    created: '2026-12-02T10:00:00.000Z',
    def: {
      id: 'sbx-def-potion',
      name: { en: 'Health Potion', ru: 'Зелье здоровья' },
      icon: '🧪',
      rarity_tier: 'common',
      stackable: true,
      can_gift: true,
      tradeable: false,
      sellable_back: false,
      destructible: true,
      account_bound: false,
      equip_slot: '',
      enabled: true,
    },
  },
];

export const ECONOMY_RULES_FIXTURE = [
  {
    id: 'sbx-rule-1',
    title: { en: 'Long post bonus', ru: 'Бонус за длинный пост' },
    trigger: 'post_created',
    conditions: { min_signs: 500 },
    rewards: { currency_fixed: 25 },
    frequency_every: 0,
    cap_total_per_user: 0,
    cap_per_day_per_user: 3,
    cooldown_hours: 0,
    chance_bps: 0,
    once_per: '',
    mode: 'all',
    moderated: false,
    enabled: true,
    version: 2,
  },
  {
    id: 'sbx-rule-2',
    title: { en: '100 posts milestone', ru: 'Рубеж 100 постов' },
    trigger: 'post_count_milestone',
    conditions: { threshold: 100 },
    rewards: { currency_fixed: 500 },
    once_per: 'account',
    enabled: true,
    version: 1,
  },
];

export const ECONOMY_AWARDS_FIXTURE = [
  {
    id: 'sbx-award-1',
    award_def_id: 'sbx-awarddef-1',
    source: 'manual',
    source_id: 'sbx-post-1',
    reason: 'Welcome aboard',
    level: 1,
    created: '2026-11-02T09:00:00.000Z',
    def: {
      id: 'sbx-awarddef-1',
      title: { en: 'First Steps', ru: 'Первые шаги' },
      description: { en: 'Your first post.', ru: 'Ваш первый пост.' },
      icon: '🏅',
      color: '',
      rarity_tier: 'common',
      category_id: '',
      repeatable: false,
      secret: false,
      grant_mode: 'manual',
      enabled: true,
    },
  },
  {
    id: 'sbx-award-2',
    award_def_id: 'sbx-awarddef-2',
    source: 'rule',
    source_id: 'sbx-rule-1',
    reason: 'Night owl',
    level: 3,
    created: '2026-12-01T02:00:00.000Z',
    def: {
      id: 'sbx-awarddef-2',
      title: { en: 'Night Owl', ru: 'Ночная сова' },
      icon: '🦉',
      rarity_tier: 'rare',
      repeatable: true,
      secret: true,
      grant_mode: 'auto',
      enabled: true,
    },
  },
];
