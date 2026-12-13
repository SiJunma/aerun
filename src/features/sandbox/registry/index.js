import TopicRow from '../../../components/common/TopicRow';

export const STORY_GROUPS = [
  {
    id: 'forum_blocks',
    labelKey: 'sandbox.group_forum_blocks',
  },
];

// Temporary S0 proof fixture for TopicRow; replaced in S1 by centralized fixtures/topics.js.
const S0_TOPIC_FIXTURE = {
  id: 'sbx-topic-1',
  category_id: 'sbx-cat-1',
  title: 'Theme Sandbox proof story: Pinned & Active Roleplay Chronicle',
  description: 'Verifies canvas stylesheet isolation, card CSS injection, and responsive breakpoints.',
  posts_count: 42,
  is_pinned: true,
  is_locked: false,
  unread: true,
  created_at: new Date(Date.now() - 86400000 * 3).toISOString(),
  last_post_at: new Date(Date.now() - 1800000).toISOString(),
  author: {
    kind: 'account',
    user_id: 'sbx-user-1',
    display_name: 'Aria Vane',
    avatar_url: '',
  },
  last_post_author_ref: {
    kind: 'account',
    user_id: 'sbx-user-2',
    display_name: 'Kaelen Thorne',
    avatar_url: '',
  },
};

export const STORIES = [
  {
    id: 'forum-blocks/topic-row',
    group: 'forum_blocks',
    titleKey: 'sandbox.story_topic_row',
    component: TopicRow,
    controls: [
      { key: 'isPinned', type: 'boolean', labelKey: 'sandbox.ctrl_pinned', defaultValue: true },
      { key: 'isLocked', type: 'boolean', labelKey: 'sandbox.ctrl_locked', defaultValue: false },
      { key: 'isUnread', type: 'boolean', labelKey: 'sandbox.ctrl_unread', defaultValue: true },
      { key: 'showCategory', type: 'boolean', labelKey: 'sandbox.ctrl_show_category', defaultValue: true },
      { key: 'isManaging', type: 'boolean', labelKey: 'sandbox.ctrl_managing', defaultValue: false },
    ],
    getProps: (controlValues, env) => ({
      topic: {
        ...S0_TOPIC_FIXTURE,
        is_pinned: controlValues.isPinned ?? true,
        is_locked: controlValues.isLocked ?? false,
        unread: controlValues.isUnread ?? true,
      },
      user: env.user,
      lang: env.lang,
      isManaging: Boolean(controlValues.isManaging),
      isSelected: false,
      onSelect: () => {},
      showCategory: Boolean(controlValues.showCategory ?? true),
      showCategoryInColumn: Boolean(controlValues.showCategory ?? true),
      categoryName: env.lang === 'ru' ? 'Игровая таверна' : 'Roleplay Tavern',
    }),
  },
];

export const DEFAULT_STORY_ID = STORIES[0].id;

export const findStoryById = (storyId) =>
  STORIES.find((story) => story.id === storyId) || STORIES[0];
