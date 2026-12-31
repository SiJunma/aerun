import React from 'react';
import { Link } from 'react-router-dom';
import { Trash2, MessageSquare } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import { resolveField } from '../../../../utils/text';
import ForumEmptyState from '../../../common/ForumEmptyState';
import ForumPagination from '../../../common/ForumPagination';
import ForumCharacterBadge from '../../../common/ForumCharacterBadge';
import Skeleton from '../../../common/Skeleton';
import Timestamp from '../../../common/Timestamp';
import BBCode from '../../../common/BBCode';
import { CustomSelect } from '../../../../components/common/CustomSelect';

/**
 * ProfilePostsTab — paginated list of posts authored by the viewed profile,
 * filterable by account, specific character mask, or game topics.
 * The topics kind is a compact index, not a reading list: title,
 * section and timestamp only, no opening-post content (owner,
 * 2026-12-31).
 */
const ProfilePostsTab = ({
  characters,
  userPosts,
  totalUserPosts,
  currentPagePosts,
  setCurrentPagePosts,
  loadingUserPosts,
  postFilter,
  setPostFilter,
  postsPerPage,
  isDeletedProfile,
  canDeleteUsers,
  onDeleteAllPosts,
  kind = 'posts',
}) => {
  const { t, lang } = useI18n();
  const { categories, settings } = useAuth();

  const totalPagesPosts = Math.ceil(totalUserPosts / postsPerPage);

  return (
    <section className="ui-card profile-card">
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">{t(kind === 'topics' ? 'profile.tab_topics' : 'profile.tab_posts')}</h2>
        <div className="ui-actions ui-actions--wide profile-posts-controls">
          {kind !== 'topics' && (
          <CustomSelect
            id="profile-posts-filter"
            ariaLabel={t('profile.filter_all')}
            value={postFilter}
            onChange={setPostFilter}
            options={[
              { value: 'all', label: t('profile.filter_all') },
              ...(settings?.enableGameTopics
                ? [{ value: 'game', label: t('profile.filter_game') }]
                : []),
              { value: 'account', label: t('profile.filter_account') },
              ...(characters.length > 0
                ? [{
                    group: true,
                    label: t('profile.filter_masks'),
                    options: characters.map((c) => ({
                      value: `char_${c.id}`,
                      label: c.name,
                    })),
                  }]
                : []),
            ]}
          />
          )}

          {isDeletedProfile && canDeleteUsers && totalUserPosts > 0 && (
            <button
              type="button"
              className="ui-btn ui-btn--ghost ui-btn--danger ui-btn--sm"
              onClick={onDeleteAllPosts}
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>{t('profile.delete_all_posts')}</span>
            </button>
          )}
        </div>
      </header>

      {userPosts.length === 0 && !loadingUserPosts ? (
        <div className="profile-empty-wrap">
          <ForumEmptyState
            icon={MessageSquare}
            title={
              kind === 'topics'
                ? t('profile.no_topics_user')
                : postFilter === 'all'
                  ? t('profile.no_posts_user', 'Этот пользователь еще ничего не опубликовал.')
                  : t('profile.no_posts_filtered', 'Нет сообщений по этому фильтру.')
            }
          />
        </div>
      ) : (
        <div className="posts-history-list">
          {totalPagesPosts > 1 && (
            <div className="profile-rep-pagination">
              <ForumPagination
                currentPage={currentPagePosts}
                totalPages={totalPagesPosts}
                onPageChange={setCurrentPagePosts}
              />
            </div>
          )}

          {loadingUserPosts ? (
            <div className="profile-skeleton-wrap">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="profile-skeleton-row">
                  <Skeleton width="60%" height="1.5rem" />
                  <Skeleton width="40%" height="0.8rem" />
                  {kind !== 'topics' && <Skeleton count={2} height="0.8rem" />}
                </div>
              ))}
            </div>
          ) : (
            userPosts.map((post, idx) => {
              const category = categories.find((c) => c.id === post.category_id);
              const isLastItem = idx === userPosts.length - 1;
              const showBorder = !isLastItem || totalPagesPosts > 1;

              return (
                <article
                  key={post.id}
                  className={`profile-post-item ${!showBorder ? 'profile-post-item--last' : ''}`}
                >
                  <div className="profile-post-item__top">
                    <div className="profile-post-item__meta-col">
                      <Link
                        to={`/topic/${post.topic_id}?post=${post.id}`}
                        className="profile-post-item__title line-clamp-2"
                      >
                        {post.topic_title || '...'}
                      </Link>
                      <div className="profile-post-item__sub">
                        {category && (
                          <span className="profile-badge profile-badge--muted">
                            {resolveField(category.name || category.title, lang)}
                          </span>
                        )}
                        <span className="ui-muted">
                          {post.created_at ? <Timestamp date={post.created_at} /> : '...'}
                        </span>
                      </div>
                    </div>
                    {kind !== 'topics' && post.author?.is_character && (
                      <ForumCharacterBadge
                        characterName={post.author?.display_name}
                        ownerName={post.author?.owner_name}
                        size="sm"
                      />
                    )}
                  </div>
                  {kind !== 'topics' && (
                    <div className="profile-post-item__excerpt line-clamp-4">
                      <BBCode rolls={post.rolls} authorId={post.author?.user_id} authorRole={post.author?.role}>
                        {post.content}
                      </BBCode>
                    </div>
                  )}
                </article>
              );
            })
          )}

          {!loadingUserPosts && totalPagesPosts > 1 && (
            <div className="profile-rep-pagination profile-rep-pagination--bottom">
              <ForumPagination
                currentPage={currentPagePosts}
                totalPages={totalPagesPosts}
                onPageChange={setCurrentPagePosts}
              />
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export default ProfilePostsTab;
