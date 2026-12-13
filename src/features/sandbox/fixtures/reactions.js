import { LOCAL_SMILE_ASSETS } from './assets';

export const REACTION_GROUPS = [
  {
    id: 'sbx-rx-grp-emoji',
    slug: 'emoji',
    name: { en: 'Standard', ru: 'Стандартные' },
  },
  {
    id: 'sbx-rx-grp-stickers',
    slug: 'stickers',
    name: { en: 'Stickers', ru: 'Стикеры' },
  },
];

export const REACTION_ITEMS = [
  {
    id: 'rx-1',
    group_id: 'sbx-rx-grp-emoji',
    key: 'sparkle',
    kind: 'unicode',
    emoji: '✨',
    label: { en: 'Sparkle', ru: 'Искра' },
    keywords: 'sparkle star magic',
  },
  {
    id: 'rx-2',
    group_id: 'sbx-rx-grp-emoji',
    key: 'heart',
    kind: 'unicode',
    emoji: '❤️',
    label: { en: 'Heart', ru: 'Сердце' },
    keywords: 'heart love like',
  },
  {
    id: 'rx-3',
    group_id: 'sbx-rx-grp-emoji',
    key: 'fire',
    kind: 'unicode',
    emoji: '🔥',
    label: { en: 'Fire', ru: 'Огонь' },
    keywords: 'fire hot awesome',
  },
  {
    id: 'rx-4',
    group_id: 'sbx-rx-grp-stickers',
    key: 'dragon_hi',
    kind: 'image',
    image_url: LOCAL_SMILE_ASSETS.hi,
    resolved_image_url: LOCAL_SMILE_ASSETS.hi,
    label: { en: 'Hi', ru: 'Привет' },
    keywords: 'hi wave dragon',
  },
  {
    id: 'rx-5',
    group_id: 'sbx-rx-grp-stickers',
    key: 'dragon_hug',
    kind: 'image',
    image_url: LOCAL_SMILE_ASSETS.hug,
    resolved_image_url: LOCAL_SMILE_ASSETS.hug,
    label: { en: 'Hug', ru: 'Обнимашки' },
    keywords: 'hug dragon',
  },
];

export const REACTIONS_BY_KEY = REACTION_ITEMS.reduce((acc, item) => {
  acc[item.key] = item;
  return acc;
}, {});

export const ITEMS_BY_GROUP = REACTION_GROUPS.reduce((map, grp) => {
  map.set(
    grp.id,
    REACTION_ITEMS.filter((item) => item.group_id === grp.id)
  );
  return map;
}, new Map());

export const RECENT_REACTION_KEYS = ['sparkle', 'heart', 'dragon_hi'];
