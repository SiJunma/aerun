import { makeAvatarDataUri } from './assets';

// 64-character nickname boundary fixture.
export const NICKNAME_64 = 'Aurelia_Maximilliana_Voronova_of_the_Silver_Spire_Chronicles_064';

export const CHARACTER_MASKS = {
  raven: {
    id: 'sbx-mask-1',
    user_id: 'sbx-user-player',
    name: 'Lady Corvus',
    avatar_url: makeAvatarDataUri('LC', '#4338ca'),
  },
  warden: {
    id: 'sbx-mask-2',
    user_id: 'sbx-user-mod',
    name: 'Watchman Vale',
    avatar_url: makeAvatarDataUri('WV', '#0f766e'),
  },
};

const makeMemberRecord = ({
  id,
  nickname,
  role,
  status = 'active',
  avatarUrl = '',
  postCount = 24,
  topicsCount = 4,
  reputation = 12,
  statusLine = '',
  signature = '',
  lastSelectedCharacterId = '',
}) => ({
  id,
  uid: id,
  email: `${id}@sandbox.local`,
  nickname,
  displayName: nickname,
  role,
  custom_role_id: '',
  status,
  verified: status === 'active',
  deleted: false,
  avatar_url: avatarUrl,
  hero_url: '',
  post_count: postCount,
  posts_count: postCount,
  topics_count: topicsCount,
  reputation,
  status_line: statusLine,
  bio: '',
  location: 'Aerun',
  birthday: '',
  occupation: '',
  interests: '',
  contacts: '',
  signature,
  last_selected_character_id: lastSelectedCharacterId,
  created_at: '2026-01-15',
  settings: {
    language: 'ru',
    theme: 'dark',
  },
});

// Custom (non-system) role fixture for ForumRoleBadge — resolves through
// the mock Auth `roles` list, like a designer-created role in production.
export const CUSTOM_ROLE_FIXTURE = {
  id: 'sbx-role-herald',
  nameKey: null,
  name: 'Herald of the Silver Spire',
  color: 'secondary',
  is_system: false,
  permissions: [],
};

export const USERS = {
  root: makeMemberRecord({
    id: 'sbx-user-root',
    nickname: 'Archivist Prime',
    role: 'root',
    avatarUrl: makeAvatarDataUri('AP', '#7c3aed'),
    postCount: 420,
    topicsCount: 38,
    reputation: 195,
    statusLine: 'Keeper of the Citadel',
    signature: '[i]Guard the archives.[/i]',
  }),
  admin: makeMemberRecord({
    id: 'sbx-user-admin',
    nickname: 'Magister Thorne',
    role: 'admin',
    avatarUrl: makeAvatarDataUri('MT', '#dc2626'),
    postCount: 210,
    topicsCount: 19,
    reputation: 84,
    statusLine: 'Council Steward',
    signature: 'Council decrees in force.',
  }),
  moderator: makeMemberRecord({
    id: 'sbx-user-mod',
    nickname: 'Warden Selene',
    role: 'moderator',
    avatarUrl: makeAvatarDataUri('WS', '#0284c7'),
    postCount: 145,
    topicsCount: 12,
    reputation: 63,
    statusLine: 'Patrolling the borderlands',
    signature: '[b]Keep the peace.[/b]',
    lastSelectedCharacterId: CHARACTER_MASKS.warden.id,
  }),
  player: makeMemberRecord({
    id: 'sbx-user-player',
    nickname: 'Aria Vane',
    role: 'player',
    avatarUrl: makeAvatarDataUri('AV', '#2563eb'),
    postCount: 34,
    topicsCount: 3,
    reputation: 17,
    statusLine: 'Wandering bard',
    signature: 'Songs of the northern stars.',
    lastSelectedCharacterId: CHARACTER_MASKS.raven.id,
  }),
  spectator: makeMemberRecord({
    id: 'sbx-user-spectator',
    nickname: 'Silent Observer',
    role: 'spectator',
    avatarUrl: makeAvatarDataUri('SO', '#64748b'),
    postCount: 0,
    topicsCount: 0,
    reputation: 0,
    statusLine: 'Watching from the gallery',
  }),
  guest: null,
  longNickname: makeMemberRecord({
    id: 'sbx-user-long',
    nickname: NICKNAME_64,
    role: 'player',
    avatarUrl: makeAvatarDataUri('AM', '#9333ea'),
    postCount: 12,
    topicsCount: 1,
    reputation: 5,
    statusLine: 'Testing 64-character boundary wrapping',
  }),
  specialChars: makeMemberRecord({
    id: 'sbx-user-special',
    nickname: '🦊 "Lyra" O\'Connor',
    role: 'player',
    avatarUrl: makeAvatarDataUri('LO', '#ea580c'),
    postCount: 18,
    topicsCount: 2,
    reputation: 9,
  }),
  noAvatar: makeMemberRecord({
    id: 'sbx-user-noavatar',
    nickname: 'Ash Without Portrait',
    role: 'player',
    avatarUrl: '',
    postCount: 7,
    topicsCount: 1,
    reputation: 2,
  }),
  withMask: makeMemberRecord({
    id: 'sbx-user-masked',
    nickname: 'Aria Vane',
    role: 'player',
    avatarUrl: makeAvatarDataUri('AV', '#2563eb'),
    postCount: 34,
    topicsCount: 3,
    reputation: 17,
    lastSelectedCharacterId: CHARACTER_MASKS.raven.id,
  }),
};

export const buildMockActor = ({ role = 'player', status = 'active' } = {}) => {
  if (role === 'guest') {
    return { user: null, profile: null };
  }
  const baseProfile = USERS[role] || USERS.player;
  const profile = {
    ...baseProfile,
    role,
    status,
    verified: status === 'active',
  };
  const user = {
    uid: profile.uid,
    id: profile.id,
    email: profile.email,
    displayName: profile.nickname,
    photoURL: profile.avatar_url || '',
    providerData: [{ providerId: 'password' }],
  };
  return { user, profile };
};
