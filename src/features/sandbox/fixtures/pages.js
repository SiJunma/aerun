import { USERS } from './users';

// S6 system/page fixtures. Gate pages themselves read the decided
// bootstrap from SandboxPage controls; these are only the viewed-profile
// and post-history shapes the real preview blocks consume.
export const VIEWED_PROFILE = {
  ...USERS.player,
  uid: USERS.player.id,
  bio: 'Chronicler of the Silver Spire and keeper of the winter road.',
  location: 'Silver Spire Tavern',
  birthday: '1994-03-18',
  occupation: 'Cartographer',
  contacts: '@aria_vane',
  interests: 'Maps, songs, old roads',
  game_post_count: 22,
  last_seen: '2026-12-13T16:45:00.000Z',
  custom_fields: [
    { key: 'faction', label: { en: 'Faction', ru: 'Фракция' }, type: 'text', value: 'Silver Spire' },
    { key: 'origin', label: { en: 'Origin', ru: 'Происхождение' }, type: 'text', value: 'Northern Marches' },
  ],
};

export const PROFILE_POST_FIXTURES = [
  {
    id: 'sbx-profile-post-1',
    topic_id: 'sbx-topic-pinned',
    topic_title: 'Chronicle of the Winter Solstice',
    category_id: 'sbx-cat-tavern',
    content: 'The road north opened at dawn.',
    created_at: '2026-12-12T18:00:00.000Z',
    author: { user_id: USERS.player.id, display_name: USERS.player.nickname, role: 'player', is_character: false },
  },
  {
    id: 'sbx-profile-post-2',
    topic_id: 'sbx-topic-unread',
    topic_title: 'Expedition to the Obsidian Gate',
    category_id: 'sbx-cat-tavern',
    content: 'The gate was sealed before moonrise.',
    created_at: '2026-12-11T10:00:00.000Z',
    author: { user_id: USERS.player.id, display_name: USERS.player.nickname, role: 'player', is_character: true },
  },
];

export const REPUTATION_FIXTURES = [
  {
    id: 'sbx-rep-1',
    created_at: '2026-12-10T12:00:00.000Z',
    value: 1,
    comment: 'Helpful chronicle.',
    voter_id: USERS.moderator.id,
    voter_nickname: USERS.moderator.nickname,
    post_id: 'sbx-post-1',
    topic_id: 'sbx-topic-pinned',
    topic_title: 'Chronicle of the Winter Solstice',
    post_number: 1,
    isAllowed: true,
  },
  {
    id: 'sbx-rep-2',
    created_at: '2026-12-09T12:00:00.000Z',
    value: -1,
    comment: '',
    voter_id: USERS.admin.id,
    voter_nickname: USERS.admin.nickname,
    post_id: '',
    topic_id: '',
    topic_title: '',
    post_number: 0,
    isAllowed: true,
  },
];
