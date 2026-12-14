import { USERS, NICKNAME_64, CUSTOM_ROLE_FIXTURE } from './users';

// Member fixtures in the exact public board shape produced by
// toMembersRow(), plus the legacy created_at alias withLegacyDates adds
// in MembersPage before rendering. No email/settings/profile fields:
// the public DTO whitelist deliberately excludes them.
const daysAgo = (days) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

const memberRow = (user, extra = {}) => ({
  id: user.id,
  nickname: user.nickname,
  avatar_url: user.avatar_url,
  role: user.role,
  status: user.status,
  status_line: user.status_line,
  post_count: user.post_count,
  game_post_count: extra.game_post_count ?? 0,
  topics_count: user.topics_count,
  reputation: user.reputation,
  verified: user.verified,
  created: daysAgo(extra.createdDaysAgo ?? 400),
  created_at: daysAgo(extra.createdDaysAgo ?? 400),
  last_seen: daysAgo(extra.lastSeenDaysAgo ?? 2),
  ...extra.overrides,
});

export const MEMBER_FIXTURES = [
  memberRow(USERS.root, { createdDaysAgo: 900, lastSeenDaysAgo: 0, overrides: { game_post_count: 301 } }),
  memberRow(USERS.admin, { createdDaysAgo: 820, lastSeenDaysAgo: 3, overrides: { game_post_count: 128 } }),
  memberRow(USERS.moderator, { createdDaysAgo: 700, lastSeenDaysAgo: 0, overrides: { game_post_count: 91 } }),
  memberRow(USERS.player, { createdDaysAgo: 430, lastSeenDaysAgo: 1, overrides: { game_post_count: 22 } }),
  memberRow(USERS.spectator, { createdDaysAgo: 120, lastSeenDaysAgo: 8 }),
  memberRow(USERS.noAvatar, { createdDaysAgo: 210, lastSeenDaysAgo: 4 }),
  memberRow(USERS.longNickname, { createdDaysAgo: 90, lastSeenDaysAgo: 6, overrides: { game_post_count: 4 } }),
  memberRow(USERS.specialChars, { createdDaysAgo: 75, lastSeenDaysAgo: 5 }),
  {
    ...memberRow(USERS.player, { createdDaysAgo: 300, lastSeenDaysAgo: 2 }),
    id: 'sbx-member-custom-role',
    nickname: 'Herald of the Silver Spire',
    role: CUSTOM_ROLE_FIXTURE.id,
    avatar_url: USERS.player.avatar_url,
    status_line: 'Announces council decrees',
    game_post_count: 17,
  },
  {
    ...memberRow(USERS.player, { createdDaysAgo: 180, lastSeenDaysAgo: 30 }),
    id: 'sbx-member-pending',
    nickname: 'Awaiting Approval',
    role: 'player',
    status: 'pending',
    avatar_url: '',
    verified: false,
    status_line: 'Profile under review',
  },
  {
    ...memberRow(USERS.player, { createdDaysAgo: 660, lastSeenDaysAgo: 45 }),
    id: 'sbx-member-banned',
    nickname: 'Banished Archivist',
    role: 'player',
    status: 'banned',
    avatar_url: '',
    status_line: 'Access suspended',
  },
];

export const MEMBER_FIXTURE_ONLINE_IDS = new Set([
  MEMBER_FIXTURES[0].id,
  MEMBER_FIXTURES[2].id,
]);
