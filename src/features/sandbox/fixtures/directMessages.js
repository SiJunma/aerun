import { USERS } from './users';

// DM fixtures in the exact shapes DirectMessages consumes after the
// api/dms.js mappers: conversations carry participants/names/avatars/
// lastTimestamp/lastMessage/unread; messages carry sender_uid/text/
// timestamp/sequence/deleted/edited. No network fields beyond those.
const mine = USERS.player.id;

export const DM_CONVERSATION_FIXTURES = [
  {
    id: 'sbx-dm-c1',
    participants: [mine, USERS.moderator.id],
    participantNames: { [USERS.moderator.id]: USERS.moderator.nickname },
    participantAvatars: { [USERS.moderator.id]: USERS.moderator.avatar_url },
    lastTimestamp: '2026-12-13T10:00:00.000Z',
    lastMessage: 'See you at the gate',
    unread: { [mine]: 2 },
    __draft: false,
    clearedAt: {},
  },
  {
    id: 'sbx-dm-c2',
    participants: [mine, USERS.player.id],
    participantNames: { [USERS.player.id]: USERS.player.nickname },
    participantAvatars: { [USERS.player.id]: USERS.player.avatar_url },
    lastTimestamp: '2026-12-13T09:00:00.000Z',
    lastMessage: 'Songs of the northern stars',
    unread: { [mine]: 0 },
    __draft: false,
    clearedAt: {},
  },
  {
    id: 'sbx-dm-draft',
    __draft: true,
    participants: [mine, USERS.spectator.id],
    participantNames: { [USERS.spectator.id]: USERS.spectator.nickname },
    participantAvatars: { [USERS.spectator.id]: USERS.spectator.avatar_url },
    lastTimestamp: '2026-12-13T11:00:00.000Z',
    lastMessage: '',
    unread: {},
    clearedAt: {},
  },
];

export const DM_MESSAGE_FIXTURES = [
  {
    id: 'sbx-dm-m1',
    conversation_id: 'sbx-dm-c1',
    sender_uid: USERS.moderator.id,
    text: 'Hello at the gate — the patrol is ready.',
    timestamp: '2026-12-13T09:50:00.000Z',
    sequence: 1,
    deleted: false,
  },
  {
    id: 'sbx-dm-m2',
    conversation_id: 'sbx-dm-c1',
    sender_uid: mine,
    text: 'On my way with [b]the map[/b].',
    timestamp: '2026-12-13T09:55:00.000Z',
    sequence: 2,
    deleted: false,
    edited: true,
  },
  {
    id: 'sbx-dm-m3',
    conversation_id: 'sbx-dm-c1',
    sender_uid: USERS.moderator.id,
    text: 'Bring the winter charter too.',
    timestamp: '2026-12-13T10:00:00.000Z',
    sequence: 3,
    deleted: false,
  },
];
