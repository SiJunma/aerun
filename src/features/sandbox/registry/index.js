import TopicRow from '../../../components/common/TopicRow';
import { TOPICS } from '../fixtures/topics';
import { CATEGORIES } from '../fixtures/categories';

export const STORY_GROUPS = [
  {
    id: 'forum_blocks',
    labelKey: 'sandbox.group_forum_blocks',
  },
];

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
      {
        key: 'manageMode',
        type: 'select',
        labelKey: 'sandbox.ctrl_managing',
        defaultValue: 'auto',
        options: [
          { value: 'auto', labelKey: 'sandbox.ctrl_manage_auto' },
          { value: 'on', labelKey: 'sandbox.ctrl_manage_on' },
          { value: 'off', labelKey: 'sandbox.ctrl_manage_off' },
        ],
      },
    ],
    getProps: (controlValues, env) => {
      const cat = CATEGORIES[0];
      const categoryName = env.lang === 'ru' ? cat.title.ru : cat.title.en;
      const manageMode = controlValues.manageMode || 'auto';
      const isManaging = manageMode === 'auto'
        ? Boolean(env.hasPermission?.(env.PERMISSIONS.MOVE_TOPICS))
        : manageMode === 'on';

      return {
        topic: {
          ...TOPICS.pinned,
          is_pinned: controlValues.isPinned ?? true,
          is_locked: controlValues.isLocked ?? false,
          unread: controlValues.isUnread ?? true,
        },
        user: env.user,
        lang: env.lang,
        isManaging,
        isSelected: false,
        onSelect: (topicId) => env.onAction?.('topic.select', { topicId }),
        showCategory: Boolean(controlValues.showCategory ?? true),
        showCategoryInColumn: Boolean(controlValues.showCategory ?? true),
        categoryName,
      };
    },
  },
];

export const DEFAULT_STORY_ID = STORIES[0].id;

export const findStoryById = (storyId) =>
  STORIES.find((story) => story.id === storyId) || STORIES[0];
