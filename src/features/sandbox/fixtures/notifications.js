import { USERS } from './users';
import { makeAvatarDataUri } from './assets';

// Notification fixtures in the exact shape NotificationsPage consumes
// after toNotification(): id/type/read/created_at/payload/sender.
// created_at is epoch-ms-able ISO here (the page sorts by it and the
// Timestamp atom accepts both spellings).
const senderRef = (user) => ({
  kind: 'account',
  user_id: user.id,
  display_name: user.nickname,
  avatar_url: user.avatar_url,
});

const at = (iso) => Date.parse(iso);

export const NOTIFICATION_FIXTURES = [
  {
    id: 'sbx-notif-reply',
    type: 'topic_reply',
    read: false,
    created_at: at('2026-12-13T10:00:00.000Z'),
    payload: {
      topic_id: 'sbx-topic-pinned',
      topic_title: 'Chronicle of the Winter Solstice',
      post_id: 'sbx-post-2',
      first_post_id: 'sbx-post-2',
      author_nickname: USERS.player.nickname,
    },
    sender: senderRef(USERS.player),
  },
  {
    id: 'sbx-notif-reaction',
    type: 'post_reaction',
    read: false,
    created_at: at('2026-12-13T09:00:00.000Z'),
    payload: {
      topic_id: 'sbx-topic-pinned',
      topic_title: 'Chronicle of the Winter Solstice',
      post_id: 'sbx-post-1',
      reaction_emoji: '✨',
      reactions: [
        { reaction_key: 'sparkle', reaction_emoji: '✨' },
        { reaction_key: 'fire', reaction_emoji: '🔥' },
      ],
      reactor_nickname: USERS.moderator.nickname,
    },
    sender: null,
  },
  {
    id: 'sbx-notif-reputation',
    type: 'reputation_change',
    read: true,
    created_at: at('2026-12-13T08:00:00.000Z'),
    payload: {
      value: 1,
      comment: 'Helpful chronicle.',
      topic_id: 'sbx-topic-pinned',
      topic_title: 'Chronicle of the Winter Solstice',
      post_id: 'sbx-post-1',
      voter_nickname: USERS.admin.nickname,
    },
    sender: senderRef(USERS.admin),
  },
  {
    id: 'sbx-notif-role',
    type: 'role_change',
    read: true,
    created_at: at('2026-12-13T07:00:00.000Z'),
    payload: { new_role_name: 'Moderator', new_role: 'moderator' },
    sender: null,
  },
  {
    id: 'sbx-notif-mention',
    type: 'post_mentioned',
    read: true,
    created_at: at('2026-12-13T06:00:00.000Z'),
    payload: {
      topic_id: 'sbx-topic-pinned',
      topic_title: 'Chronicle of the Winter Solstice',
      post_id: 'sbx-post-3',
      author_nickname: USERS.moderator.nickname,
    },
    sender: senderRef(USERS.moderator),
  },
];

export const NOTIFICATION_SENDER_AVATAR = makeAvatarDataUri('AV', '#2563eb');
