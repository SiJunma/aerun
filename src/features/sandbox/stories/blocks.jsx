import React from 'react';
import Navigation from '../../../components/layout/Navbar';
import Layout from '../../../components/layout/Layout';
import ForumStats from '../../../components/layout/ForumStats';
import MainPage from '../../../pages/MainPage';
import TopicRow from '../../../components/common/TopicRow';
import { TopicPostCard } from '../../../components/topic/TopicPostCard';
import { TopicReplyComposer } from '../../../components/topic/TopicReplyComposer';
import { CATEGORIES } from '../fixtures/categories';
import { TOPICS } from '../fixtures/topics';
import { POSTS } from '../fixtures/posts';
import { USERS, CHARACTER_MASKS } from '../fixtures/users';

const noop = () => {};

// ── Navbar ─────────────────────────────────────────────────────────────────
// View follows the shell mock role/status toolbar (guest / player /
// admin / root); unread badges come from the mock auth.
export const NavbarStory = (_controlValues, _env) => <Navigation />;

// ── Layout frame ───────────────────────────────────────────────────────────
// Real Layout inside the canvas: in-canvas location is `/`, so the home
// header banner + home <h1> + footer render; the maintenance banner is
// the story's settingsOverrides flag (see SandboxPage).
export const LayoutStory = (_controlValues, _env) => (
  <Layout>
    <MainPage />
  </Layout>
);

// ── Main page states ───────────────────────────────────────────────────────
// State is driven by the story control → SandboxPage forumStateOverrides
// → mock auth (loading / error / empty / loaded). Realtime is opted out
// by SandboxOptOutProvider.
export const MainPageStory = (_controlValues, _env) => <MainPage />;

// ── Forum stats ────────────────────────────────────────────────────────────
export const ForumStatsStory = (_controlValues, _env) => <ForumStats />;

// ── TopicRow states ────────────────────────────────────────────────────────
// Full state set in one scroll: plain / pinned / locked / pinned+locked /
// unread(new) / read, plus long-title and guest-author fixtures. The
// pre-existing registry history stays the control-driven single row.
export const TopicRowStatesStory = (controlValues, env) => {
  const showCategory = Boolean(controlValues.showCategory ?? true);
  const cat = CATEGORIES[0];
  const categoryName = env.lang === 'ru' ? cat.title.ru : cat.title.en;
  const rows = [
    TOPICS.unread,
    { ...TOPICS.unread, id: 'sbx-topic-read', unread: false, is_pinned: false, is_locked: false },
    TOPICS.pinned,
    TOPICS.locked,
    TOPICS.pinnedLocked,
    TOPICS.longTitle,
    TOPICS.guestAuthor,
  ];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
      {rows.map((topic) => (
        <TopicRow
          key={topic.id}
          topic={topic}
          user={env.user}
          lang={env.lang}
          isManaging={false}
          isSelected={false}
          onSelect={noop}
          showCategory={showCategory}
          showCategoryInColumn={showCategory}
          categoryName={categoryName}
        />
      ))}
    </div>
  );
};

// ── TopicPostCard states ───────────────────────────────────────────────────
// By the component's actual props: first post (postNumber 1 +
// isPinnedFirstPost), mask post (author.character_id), signature
// (authorStats signature), reactions on/off (enableReactions prop),
// draft (isDraft). Deleted-author state has no dedicated prop — author
// deletion surfaces through authorStats=null, exercised by `deleted`.
const NOOP_HANDLERS = {
  onQuote: noop, onStartEdit: noop, onDeletePost: noop, onPublishDraft: noop,
  onShowVoters: noop, onShowVoteInfo: noop, onQuoteAuthor: noop,
  onOpenDm: noop, onOpenRepVote: noop, onToggleReaction: noop,
};

const renderPost = (env, post, extra = {}) => (
  <TopicPostCard
    post={post}
    postNumber={2}
    topic={TOPICS.pinned}
    topicId={TOPICS.pinned.id}
    user={env.user}
    profile={env.profile}
    settings={env.settings}
    hasPermission={env.hasPermission}
    PERMISSIONS={env.PERMISSIONS}
    authorStats={{}}
    getLiveAuthorSignature={(p) => Object.values(USERS).find((u) => u && u.id === p.author?.user_id)?.signature || null}
    getLiveAuthorStatus={noop}
    {...NOOP_HANDLERS}
    lang={env.lang}
    t={env.t}
    showToast={env.showToast}
    {...extra}
  />
);

export const PostCardStatesStory = (controlValues, env) => {
  const mode = controlValues.postCardMode || 'normal';
  const base = POSTS.firstPost;
  if (mode === 'first') return renderPost(env, base, { postNumber: 1, isPinnedFirstPost: true });
  if (mode === 'mask') return renderPost(env, { ...POSTS.withMask });
  if (mode === 'signature') {
    return renderPost(env, base, {
      authorStats: {
        [base.author.user_id]: {
          post_count: USERS.player.post_count,
          reputation: USERS.player.reputation,
          signature: USERS.player.signature,
          status: 'active',
        },
      },
    });
  }
  if (mode === 'reactions-off') return renderPost(env, base, { enableReactions: false });
  if (mode === 'draft') return renderPost(env, { ...base, is_draft: true }, { isDraft: true });
  if (mode === 'deleted') return renderPost(env, base, { authorStats: { [base.author.user_id]: null } });
  return renderPost(env, base);
};

// ── Reply composer ─────────────────────────────────────────────────────────
// Handlers are noop/report — submit, save-draft and mask selection never
// touch the network from the story. RichEditor edits local state only;
// its image/draft paths are not invoked by the story.
const ComposerCard = ({ env, topic, characters }) => {
  const [content, setContent] = React.useState('');
  const [guestNickname, setGuestNickname] = React.useState('');
  const [selectedCharacterId, setSelectedCharacterId] = React.useState(characters?.[0]?.id || '');
  const report = (name) => () => env.onAction?.(name, {});
  return (
    <TopicReplyComposer
      topic={topic}
      category={CATEGORIES[0]}
      user={env.user}
      profile={env.profile}
      settings={env.settings}
      characters={characters}
      selectedCharacterId={selectedCharacterId}
      setSelectedCharacterId={setSelectedCharacterId}
      setLastSelectedMask={report('composer.mask')}
      replyContent={content}
      setReplyContent={setContent}
      guestNickname={guestNickname}
      setGuestNickname={setGuestNickname}
      submitting={false}
      draftSaving={false}
      hasDraft={false}
      handleReply={report('composer.submit')}
      handleSaveDraft={report('composer.saveDraft')}
      hasPermission={env.hasPermission}
      PERMISSIONS={env.PERMISSIONS}
      computedMaxChars={1000}
      computedMinChars={0}
      t={env.t}
      placement={{ mode: 'bottom' }}
      onResetToBottom={noop}
      onToggleCollapse={noop}
    />
  );
};

export const ComposerStory = (controlValues, env) => {
  const mode = controlValues.composerMode || 'empty';
  const topic = mode === 'locked' ? { ...TOPICS.locked, viewer_can_post: true } : TOPICS.pinned;
  const characters = [CHARACTER_MASKS.raven, CHARACTER_MASKS.warden].map((m) => ({
    id: m.id,
    name: m.name,
    avatar_url: m.avatar_url,
  }));
  return (
    <ComposerCard
      env={env}
      topic={topic}
      characters={mode === 'mask' ? characters : []}
    />
  );
};
