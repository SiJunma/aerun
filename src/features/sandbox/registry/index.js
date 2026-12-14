import TopicRow from '../../../components/common/TopicRow';
import { TOPICS } from '../fixtures/topics';
import { CATEGORIES } from '../fixtures/categories';
import { BbcodePostStory, MediaStory, HideStory, DiceStory, MegaStory } from '../stories/bbcode';

export const STORY_GROUPS = [
  {
    id: 'forum_blocks',
    labelKey: 'sandbox.group_forum_blocks',
  },
  {
    id: 'bbcode',
    labelKey: 'sandbox.group_bbcode',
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

  // S2 BBCode showcase (group `bbcode`). Each story is one fixture post
  // inside the real TopicPostCard; media/hide/dice get dedicated render
  // functions for their parser-specific behaviour.
  {
    id: 'bbcode/typography',
    group: 'bbcode',
    titleKey: 'sandbox.story_bbcode_typography',
    render: BbcodePostStory({ fixtureKey: 'typography' }),
  },
  {
    id: 'bbcode/align',
    group: 'bbcode',
    titleKey: 'sandbox.story_bbcode_align',
    render: BbcodePostStory({ fixtureKey: 'align' }),
  },
  {
    id: 'bbcode/quotes',
    group: 'bbcode',
    titleKey: 'sandbox.story_bbcode_quotes',
    render: BbcodePostStory({ fixtureKey: 'quotes' }),
  },
  {
    id: 'bbcode/code',
    group: 'bbcode',
    titleKey: 'sandbox.story_bbcode_code',
    render: BbcodePostStory({ fixtureKey: 'code' }),
  },
  {
    id: 'bbcode/spoilers',
    group: 'bbcode',
    titleKey: 'sandbox.story_bbcode_spoilers',
    render: BbcodePostStory({ fixtureKey: 'spoilers' }),
  },
  {
    id: 'bbcode/columns',
    group: 'bbcode',
    titleKey: 'sandbox.story_bbcode_columns',
    render: BbcodePostStory({ fixtureKey: 'columns' }),
  },
  {
    id: 'bbcode/lists',
    group: 'bbcode',
    titleKey: 'sandbox.story_bbcode_lists',
    render: BbcodePostStory({ fixtureKey: 'lists' }),
  },
  {
    id: 'bbcode/table',
    group: 'bbcode',
    titleKey: 'sandbox.story_bbcode_table',
    render: BbcodePostStory({ fixtureKey: 'table' }),
  },
  {
    id: 'bbcode/media',
    group: 'bbcode',
    titleKey: 'sandbox.story_bbcode_media',
    render: MediaStory,
  },
  {
    id: 'bbcode/smiles',
    group: 'bbcode',
    titleKey: 'sandbox.story_bbcode_smiles',
    render: BbcodePostStory({ fixtureKey: 'smiles' }),
  },
  {
    id: 'bbcode/dice',
    group: 'bbcode',
    titleKey: 'sandbox.story_bbcode_dice',
    controls: [
      { key: 'disableDice', type: 'boolean', labelKey: 'sandbox.ctrl_disable_dice', defaultValue: false },
    ],
    render: DiceStory,
  },
  {
    id: 'bbcode/html',
    group: 'bbcode',
    titleKey: 'sandbox.story_bbcode_html',
    render: BbcodePostStory({ fixtureKey: 'html' }),
  },
  {
    id: 'bbcode/hide',
    group: 'bbcode',
    titleKey: 'sandbox.story_bbcode_hide',
    controls: [
      {
        key: 'viewerPosts',
        type: 'select',
        labelKey: 'sandbox.ctrl_viewer_posts',
        defaultValue: '0',
        options: [
          { value: '0', labelKey: 'sandbox.ctrl_posts_0' },
          { value: '10', labelKey: 'sandbox.ctrl_posts_10' },
          { value: '25', labelKey: 'sandbox.ctrl_posts_25' },
          { value: '50', labelKey: 'sandbox.ctrl_posts_50' },
        ],
      },
    ],
    render: HideStory,
  },
  {
    id: 'bbcode/mega',
    group: 'bbcode',
    titleKey: 'sandbox.story_bbcode_mega',
    render: MegaStory,
  },
];

export const DEFAULT_STORY_ID = STORIES[0].id;

export const findStoryById = (storyId) =>
  STORIES.find((story) => story.id === storyId) || STORIES[0];
