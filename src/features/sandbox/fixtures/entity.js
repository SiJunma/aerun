import { USERS } from './users';

// S8 stress fixtures: the shapes stress the real blocks, not copies.
export const LONG_WORD_200 = 'a'.repeat(200);

export const STRESS_POST = {
  id: 'sbx-post-stress',
  topic_id: 'sbx-topic-pinned',
  content: `${LONG_WORD_200}\n[quote][quote][quote][quote]deep[/quote][/quote][/quote][/quote]\n[img]/smiles/jcdragon/48166312_jcdragon.gif[/img]`,
  guest_nickname: '',
  created_at: '2026-12-13T12:00:00.000Z',
  updated_at: '2026-12-13T12:00:00.000Z',
  edited_at: null,
  editor_id: null,
  hide_edited_note: false,
  hide_char_count_chip: false,
  is_draft: false,
  karma: 0,
  reputation_votes_count: 0,
  my_vote: null,
  rolls: null,
  reactions: [],
  author: {
    kind: 'account',
    user_id: USERS.longNickname.id,
    display_name: USERS.longNickname.nickname,
    avatar_url: '',
    is_character: false,
    posts_count: 0,
    reputation: 0,
    role: 'player',
    status_line: '',
    signature: '',
  },
};

export const ENTITY_AUTHOR_STATS = {
  [USERS.admin.id]: { post_count: USERS.admin.post_count, reputation: USERS.admin.reputation, role: 'admin', status: 'active' },
  [USERS.player.id]: { post_count: USERS.player.post_count, reputation: USERS.player.reputation, role: 'player', status: 'active' },
  [USERS.longNickname.id]: { post_count: 0, reputation: 0, role: 'player', status: 'active' },
};
