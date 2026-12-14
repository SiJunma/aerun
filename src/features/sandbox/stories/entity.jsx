import React from 'react';
import MainPage from '../../../pages/MainPage';
import TopicRow from '../../../components/common/TopicRow';
import { TopicPostCard } from '../../../components/topic/TopicPostCard';
import ProfileCustomFieldsCard from '../../../components/profile/preview/ProfileCustomFieldsCard';
import { CATEGORIES } from '../fixtures/categories';
import { TOPICS } from '../fixtures/topics';
import { POSTS } from '../fixtures/posts';
import { VIEWED_PROFILE } from '../fixtures/pages';
import { STRESS_POST, ENTITY_AUTHOR_STATS } from '../fixtures/entity';
import { USERS } from '../fixtures/users';

const noop = () => {};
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
    authorStats={ENTITY_AUTHOR_STATS}
    getLiveAuthorStatus={noop}
    {...NOOP_HANDLERS}
    lang={env.lang}
    t={env.t}
    showToast={env.showToast}
    {...extra}
  />
);

// Category/group hooks live in MainPage itself (.forum-item-<id>,
// .category-<groupId>, [data-category-id]=groupId): mount it on the
// mock forum state and show one TopicRow + profile fields beside it.
export const EntityHooksStory = (_controlValues, env) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
    <MainPage />
    <TopicRow
      topic={TOPICS.pinned}
      user={env.user}
      lang={env.lang}
      isManaging={false}
      isSelected={false}
      onSelect={noop}
      showCategory
      showCategoryInColumn={false}
      categoryName={env.lang === 'ru' ? CATEGORIES[0].title.ru : CATEGORIES[0].title.en}
    />
    <ProfileCustomFieldsCard viewedProfile={VIEWED_PROFILE} />
  </div>
);

// data-user-role per post: admin author, player mask (account role),
// long-nick player and guest.
export const EntityPostRolesStory = (_controlValues, env) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
    {renderPost(env, { ...POSTS.firstPost, author: { ...POSTS.firstPost.author, user_id: USERS.admin.id, display_name: USERS.admin.nickname, role: 'admin' } })}
    {renderPost(env, POSTS.withMask)}
    {renderPost(env, POSTS.guest)}
  </div>
);

// Stress: 200-char unspaced word, deep quotes, local image, 64-char nick
// in the narrow author column, empty avatar/status/signature.
export const EntityStressStory = (_controlValues, env) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
    {renderPost(env, STRESS_POST, { authorStats: ENTITY_AUTHOR_STATS })}
  </div>
);
