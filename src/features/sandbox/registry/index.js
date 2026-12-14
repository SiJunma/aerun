import TopicRow from '../../../components/common/TopicRow';
import { TOPICS } from '../fixtures/topics';
import { CATEGORIES } from '../fixtures/categories';
import { BbcodePostStory, MediaStory, HideStory, DiceStory, MegaStory } from '../stories/bbcode';
import {
  ButtonsStory, BreadcrumbsStory, PaginationStory, RoleBadgesStory,
  AuthorStory, LastPostStory, TimestampStory, SkeletonStory,
  EmptyStateStory, SpinnerStory, ErrorCardStory, CustomSelectStory,
  TabsStory, ModalsStory, ToastTooltipStory,
} from '../stories/atoms';
import {
  NavbarStory, LayoutStory, MainPageStory, ForumStatsStory,
  TopicRowStatesStory, PostCardStatesStory, ComposerStory, MembersStory,
} from '../stories/blocks';
import {
  PendingGateStory, BannedGateStory, MaintenanceGateStory, LoginGateStory,
  CategoryPageStory, TopicPageStory, ProfilePageStory, SystemScenariosStory, NotificationsStory, DirectMessagesStory,
} from '../stories/pages';
import { EntityHooksStory, EntityPostRolesStory, EntityStressStory } from '../stories/entity';

export const STORY_GROUPS = [
  {
    id: 'forum_blocks',
    labelKey: 'sandbox.group_forum_blocks',
  },
  {
    id: 'bbcode',
    labelKey: 'sandbox.group_bbcode',
  },
  {
    id: 'atoms',
    labelKey: 'sandbox.group_atoms',
  },
  {
    id: 'pages',
    labelKey: 'sandbox.group_pages',
  },
  {
    id: 'entity',
    labelKey: 'sandbox.group_entity',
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

  // S4 atoms (group `atoms`). Real common/ components; stateful ones
  // (select/tabs/modals) live in dedicated component instances.
  { id: 'atoms/buttons', group: 'atoms', titleKey: 'sandbox.story_atom_buttons', render: ButtonsStory },
  { id: 'atoms/breadcrumbs', group: 'atoms', titleKey: 'sandbox.story_atom_breadcrumbs', render: BreadcrumbsStory },
  {
    id: 'atoms/pagination',
    group: 'atoms',
    titleKey: 'sandbox.story_atom_pagination',
    controls: [
      {
        key: 'pagePosition',
        type: 'select',
        labelKey: 'sandbox.story_atom_pagination',
        defaultValue: 'middle',
        options: [
          { value: 'first', labelKey: 'sandbox.ctrl_page_first' },
          { value: 'middle', labelKey: 'sandbox.ctrl_page_middle' },
          { value: 'last', labelKey: 'sandbox.ctrl_page_last' },
        ],
      },
    ],
    render: PaginationStory,
  },
  { id: 'atoms/role-badges', group: 'atoms', titleKey: 'sandbox.story_atom_role_badges', render: RoleBadgesStory },
  { id: 'atoms/author', group: 'atoms', titleKey: 'sandbox.story_atom_author', render: AuthorStory },
  { id: 'atoms/last-post', group: 'atoms', titleKey: 'sandbox.story_atom_last_post', render: LastPostStory },
  { id: 'atoms/timestamp', group: 'atoms', titleKey: 'sandbox.story_atom_timestamp', render: TimestampStory },
  { id: 'atoms/skeleton', group: 'atoms', titleKey: 'sandbox.story_atom_skeleton', render: SkeletonStory },
  { id: 'atoms/empty-state', group: 'atoms', titleKey: 'sandbox.story_atom_empty_state', render: EmptyStateStory },
  { id: 'atoms/spinner', group: 'atoms', titleKey: 'sandbox.story_atom_spinner', render: SpinnerStory },
  {
    id: 'atoms/error-card',
    group: 'atoms',
    titleKey: 'sandbox.story_atom_error_card',
    controls: [
      {
        key: 'withRetry',
        type: 'select',
        labelKey: 'sandbox.ctrl_err_with_retry',
        defaultValue: 'yes',
        options: [
          { value: 'yes', labelKey: 'sandbox.ctrl_err_with_retry' },
          { value: 'no', labelKey: 'sandbox.ctrl_err_no_retry' },
        ],
      },
      {
        key: 'withDetails',
        type: 'select',
        labelKey: 'sandbox.ctrl_err_with_details',
        defaultValue: 'yes',
        options: [
          { value: 'yes', labelKey: 'sandbox.ctrl_err_with_details' },
          { value: 'no', labelKey: 'sandbox.ctrl_err_no_details' },
        ],
      },
    ],
    render: ErrorCardStory,
  },
  { id: 'atoms/custom-select', group: 'atoms', titleKey: 'sandbox.story_atom_custom_select', render: CustomSelectStory },
  { id: 'atoms/tabs', group: 'atoms', titleKey: 'sandbox.story_atom_tabs', render: TabsStory },
  { id: 'atoms/modals', group: 'atoms', titleKey: 'sandbox.story_atom_modals', render: ModalsStory },
  { id: 'atoms/toast-tooltip', group: 'atoms', titleKey: 'sandbox.story_atom_toast_tooltip', render: ToastTooltipStory },

  // S5 blocks (group `forum_blocks`). Navbar/Layout/MainPage read the
  // mock environment (role/status toolbar + forum-state controls);
  // realtime is opted out by SandboxOptOutProvider.
  { id: 'forum-blocks/navbar', group: 'forum_blocks', titleKey: 'sandbox.story_block_navbar', render: NavbarStory },
  {
    id: 'forum-blocks/layout',
    group: 'forum_blocks',
    titleKey: 'sandbox.story_block_layout',
    controls: [
      { key: 'maintenanceOn', type: 'boolean', labelKey: 'sandbox.ctrl_maintenance_on', defaultValue: false },
    ],
    render: LayoutStory,
  },
  {
    id: 'forum-blocks/main-page',
    group: 'forum_blocks',
    titleKey: 'sandbox.story_block_main_page',
    controls: [
      {
        key: 'mainState',
        type: 'select',
        labelKey: 'sandbox.story_block_main_state',
        defaultValue: 'loaded',
        options: [
          { value: 'loaded', labelKey: 'sandbox.ctrl_main_loaded' },
          { value: 'loading', labelKey: 'sandbox.ctrl_main_loading' },
          { value: 'empty', labelKey: 'sandbox.ctrl_main_empty' },
          { value: 'error', labelKey: 'sandbox.ctrl_main_error' },
        ],
      },
    ],
    render: MainPageStory,
  },
  { id: 'forum-blocks/forum-stats', group: 'forum_blocks', titleKey: 'sandbox.story_block_forum_stats', render: ForumStatsStory },
  {
    id: 'forum-blocks/topic-row-states',
    group: 'forum_blocks',
    titleKey: 'sandbox.story_block_topic_row',
    controls: [
      { key: 'showCategory', type: 'boolean', labelKey: 'sandbox.ctrl_show_category', defaultValue: true },
    ],
    render: TopicRowStatesStory,
  },
  {
    id: 'forum-blocks/post-card-states',
    group: 'forum_blocks',
    titleKey: 'sandbox.story_block_post_card',
    controls: [
      {
        key: 'postCardMode',
        type: 'select',
        labelKey: 'sandbox.story_block_post_card',
        defaultValue: 'normal',
        options: [
          { value: 'first', labelKey: 'sandbox.ctrl_postcard_first' },
          { value: 'normal', labelKey: 'sandbox.ctrl_postcard_normal' },
          { value: 'mask', labelKey: 'sandbox.ctrl_postcard_mask' },
          { value: 'signature', labelKey: 'sandbox.ctrl_postcard_signature' },
          { value: 'reactions-off', labelKey: 'sandbox.ctrl_postcard_reactions_off' },
          { value: 'draft', labelKey: 'sandbox.ctrl_postcard_draft' },
          { value: 'pending-author', labelKey: 'sandbox.ctrl_postcard_premod_pending_author' },
          { value: 'pending-staff', labelKey: 'sandbox.ctrl_postcard_premod_pending_staff' },
          { value: 'rejected', labelKey: 'sandbox.ctrl_postcard_premod_rejected' },
          { value: 'deleted', labelKey: 'sandbox.ctrl_postcard_deleted' },
        ],
      },
    ],
    render: PostCardStatesStory,
  },
  {
    id: 'forum-blocks/composer',
    group: 'forum_blocks',
    titleKey: 'sandbox.story_block_composer',
    controls: [
      {
        key: 'composerMode',
        type: 'select',
        labelKey: 'sandbox.story_block_composer',
        defaultValue: 'empty',
        options: [
          { value: 'empty', labelKey: 'sandbox.ctrl_composer_empty' },
          { value: 'mask', labelKey: 'sandbox.ctrl_composer_mask' },
          { value: 'locked', labelKey: 'sandbox.ctrl_composer_locked' },
          { value: 'guest', labelKey: 'sandbox.ctrl_composer_guest' },
        ],
      },
    ],
    render: ComposerStory,
  },
  {
    id: 'forum-blocks/members',
    group: 'forum_blocks',
    titleKey: 'sandbox.story_block_members',
    controls: [
      {
        key: 'membersView',
        type: 'select',
        labelKey: 'sandbox.ctrl_members_view',
        defaultValue: 'list',
        options: [
          { value: 'list', labelKey: 'forum.view_list' },
          { value: 'cards', labelKey: 'forum.view_cards' },
        ],
      },
      {
        key: 'membersState',
        type: 'select',
        labelKey: 'sandbox.ctrl_members_state',
        defaultValue: 'loaded',
        options: [
          { value: 'loaded', labelKey: 'sandbox.ctrl_members_loaded' },
          { value: 'loading', labelKey: 'sandbox.ctrl_members_loading' },
          { value: 'empty', labelKey: 'sandbox.ctrl_members_empty' },
          { value: 'filtered-empty', labelKey: 'sandbox.ctrl_members_filtered_empty' },
        ],
      },
    ],
    render: MembersStory,
  },
  // S6 pages. Gate stories mount the real pages; SandboxPage feeds them
  // the decided bootstrap/settings from these controls. Assembled pages
  // use extracted preview/topic blocks only — no page fetch/subscription.
  {
    id: 'pages/gate-pending',
    group: 'pages',
    titleKey: 'sandbox.story_page_gate_pending',
    controls: [
      { key: 'gateWallOn', type: 'boolean', labelKey: 'sandbox.ctrl_gate_wall', defaultValue: true },
      { key: 'gateMaintenanceOn', type: 'boolean', labelKey: 'sandbox.ctrl_gate_maintenance', defaultValue: false },
      {
        key: 'gateMaintenanceMessage',
        type: 'select',
        labelKey: 'sandbox.ctrl_gate_maintenance_message',
        defaultValue: 'shown',
        options: [
          { value: 'shown', labelKey: 'sandbox.ctrl_gate_maintenance_message_shown' },
          { value: 'hidden', labelKey: 'sandbox.ctrl_gate_maintenance_message_hidden' },
        ],
      },
    ],
    render: PendingGateStory,
  },
  {
    id: 'pages/gate-banned',
    group: 'pages',
    titleKey: 'sandbox.story_page_gate_banned',
    controls: [
      { key: 'gateWallOn', type: 'boolean', labelKey: 'sandbox.ctrl_gate_wall', defaultValue: true },
      { key: 'gateMaintenanceOn', type: 'boolean', labelKey: 'sandbox.ctrl_gate_maintenance', defaultValue: false },
      {
        key: 'gateMaintenanceMessage',
        type: 'select',
        labelKey: 'sandbox.ctrl_gate_maintenance_message',
        defaultValue: 'shown',
        options: [
          { value: 'shown', labelKey: 'sandbox.ctrl_gate_maintenance_message_shown' },
          { value: 'hidden', labelKey: 'sandbox.ctrl_gate_maintenance_message_hidden' },
        ],
      },
    ],
    render: BannedGateStory,
  },
  {
    id: 'pages/gate-maintenance',
    group: 'pages',
    titleKey: 'sandbox.story_page_gate_maintenance',
    controls: [
      { key: 'gateWallOn', type: 'boolean', labelKey: 'sandbox.ctrl_gate_wall', defaultValue: true },
      { key: 'gateMaintenanceOn', type: 'boolean', labelKey: 'sandbox.ctrl_gate_maintenance', defaultValue: false },
      {
        key: 'gateMaintenanceMessage',
        type: 'select',
        labelKey: 'sandbox.ctrl_gate_maintenance_message',
        defaultValue: 'shown',
        options: [
          { value: 'shown', labelKey: 'sandbox.ctrl_gate_maintenance_message_shown' },
          { value: 'hidden', labelKey: 'sandbox.ctrl_gate_maintenance_message_hidden' },
        ],
      },
      { key: 'gateMaintenanceOn', type: 'boolean', labelKey: 'sandbox.ctrl_gate_maintenance', defaultValue: true },
    ],
    render: MaintenanceGateStory,
  },
  {
    id: 'pages/gate-login',
    group: 'pages',
    titleKey: 'sandbox.story_page_gate_login',
    controls: [
      { key: 'gateWallOn', type: 'boolean', labelKey: 'sandbox.ctrl_gate_wall', defaultValue: true },
      { key: 'gateMaintenanceOn', type: 'boolean', labelKey: 'sandbox.ctrl_gate_maintenance', defaultValue: false },
      {
        key: 'gateMaintenanceMessage',
        type: 'select',
        labelKey: 'sandbox.ctrl_gate_maintenance_message',
        defaultValue: 'shown',
        options: [
          { value: 'shown', labelKey: 'sandbox.ctrl_gate_maintenance_message_shown' },
          { value: 'hidden', labelKey: 'sandbox.ctrl_gate_maintenance_message_hidden' },
        ],
      },
    ],
    render: LoginGateStory,
  },
  { id: 'pages/category', group: 'pages', titleKey: 'sandbox.story_page_category', render: CategoryPageStory },
  {
    id: 'pages/topic',
    group: 'pages',
    titleKey: 'sandbox.story_page_topic',
    controls: [
      {
        key: 'topicState',
        type: 'select',
        labelKey: 'sandbox.ctrl_page_topic_closed',
        defaultValue: 'open',
        options: [
          { value: 'open', labelKey: 'sandbox.ctrl_page_topic_open' },
          { value: 'locked', labelKey: 'sandbox.ctrl_page_topic_locked' },
        ],
      },
    ],
    render: TopicPageStory,
  },
  { id: 'pages/profile', group: 'pages', titleKey: 'sandbox.story_page_profile', render: ProfilePageStory },
  {
    id: 'pages/system-scenarios',
    group: 'pages',
    titleKey: 'sandbox.story_page_system_scenarios',
    controls: [
      {
        key: 'systemScenario',
        type: 'select',
        labelKey: 'sandbox.story_page_system_scenarios',
        defaultValue: 'network',
        options: [
          { value: 'network', labelKey: 'sandbox.ctrl_page_system_network' },
          { value: 'banners', labelKey: 'sandbox.ctrl_page_system_banners' },
          { value: 'maintenance-modal', labelKey: 'sandbox.ctrl_page_system_maintenance_modal' },
          { value: 'banned-modal', labelKey: 'sandbox.ctrl_page_system_banned_modal' },
        ],
      },
    ],
    render: SystemScenariosStory,
  },

  {
    id: 'pages/notifications',
    group: 'pages',
    titleKey: 'sandbox.story_page_notifications',
    controls: [
      {
        key: 'notifState',
        type: 'select',
        labelKey: 'sandbox.ctrl_notif_state',
        defaultValue: 'loaded',
        options: [
          { value: 'loaded', labelKey: 'sandbox.ctrl_notif_loaded' },
          { value: 'all-read', labelKey: 'sandbox.ctrl_notif_all_read' },
          { value: 'loading', labelKey: 'sandbox.ctrl_notif_loading' },
          { value: 'empty', labelKey: 'sandbox.ctrl_notif_empty' },
        ],
      },
    ],
    render: NotificationsStory,
  },

  {
    id: 'pages/messages',
    group: 'pages',
    titleKey: 'sandbox.story_page_messages',
    controls: [
      {
        key: 'dmState',
        type: 'select',
        labelKey: 'sandbox.ctrl_dm_state',
        defaultValue: 'inbox',
        options: [
          { value: 'inbox', labelKey: 'sandbox.ctrl_dm_inbox' },
          { value: 'chat', labelKey: 'sandbox.ctrl_dm_chat' },
          { value: 'empty-inbox', labelKey: 'sandbox.ctrl_dm_empty_inbox' },
          { value: 'empty-chat', labelKey: 'sandbox.ctrl_dm_empty_chat' },
          { value: 'peer-locked', labelKey: 'sandbox.ctrl_dm_peer_locked' },
        ],
      },
    ],
    render: DirectMessagesStory,
  },

  { id: 'entity/hooks', group: 'entity', titleKey: 'sandbox.story_entity_hooks', render: EntityHooksStory },
  { id: 'entity/post-roles', group: 'entity', titleKey: 'sandbox.story_entity_post_roles', render: EntityPostRolesStory },
  { id: 'entity/stress', group: 'entity', titleKey: 'sandbox.story_entity_stress', render: EntityStressStory },

];

export const DEFAULT_STORY_ID = STORIES[0].id;

export const findStoryById = (storyId) =>
  STORIES.find((story) => story.id === storyId) || STORIES[0];
