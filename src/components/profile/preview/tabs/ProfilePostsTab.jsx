import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Trash2, MessageSquare, ListTree } from 'lucide-react';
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
import TopicRow from '../../../../components/common/TopicRow';
import { searchForum } from '../../../../api/search';

/**
 * ProfilePostsTab — paginated list of posts authored by the viewed profile,
 * filterable by account, specific character mask, or game topics.
 */
const ProfilePostsTab = ({
  characters,
  authorName = '',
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
}) => {
  const { t, lang } = useI18n();
  const { categories, settings, user } = useAuth();

  const totalPagesPosts = Math.ceil(totalUserPosts / postsPerPage);

  // Сообщения автора / Темы автора (Sprint 6, §7.3 концепта): темы того же
  // автора — через поисковый API (author + as=topics), рендер строками
  // TopicRow. Переключатель живёт внутри таба и не меняет URL профиля.
  const [mode, setMode] = useState('posts');
  const [authorTopics, setAuthorTopics] = useState([]);
  const [authorTopicsTotal, setAuthorTopicsTotal] = useState(0);
  const [authorTopicsPage, setAuthorTopicsPage] = useState(1);
  const [topicsRequestKey, setTopicsRequestKey] = useState('');
  const AUTHOR_TOPICS_PER_PAGE = 20;
  const currentTopicsKey = `${mode}|${authorName}|${authorTopicsPage}`;
  const loadingTopics = mode === 'topics' && topicsRequestKey !== currentTopicsKey;

  useEffect(() => {
    if (mode !== 'topics' || !authorName) return undefined;
    let alive = true;
    // Loading is derived below from the request identity (mode+page), so
    // the effect never sets state synchronously — the fetch itself does.
    searchForum({
      author: authorName,
      exact_author: true,
      as: 'topics',
      page: authorTopicsPage,
      limit: AUTHOR_TOPICS_PER_PAGE,
    })
      .then((res) => {
        if (!alive) return;
        setAuthorTopics(res.items || []);
        setAuthorTopicsTotal(res.total || 0);
        setTopicsRequestKey(currentTopicsKey);
      })
      .catch(() => {
        if (alive) {
          setAuthorTopics([]);
          setAuthorTopicsTotal(0);
          setTopicsRequestKey(currentTopicsKey);
        }
      });
    return () => {
      alive = false;
    };
  }, [mode, authorName, authorTopicsPage, currentTopicsKey]);

  const authorTopicsTotalPages = Math.ceil(authorTopicsTotal / AUTHOR_TOPICS_PER_PAGE);

  return (
    <section className="ui-card profile-card">
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">{t('profile.tab_posts')}</h2>
        <div className="ui-actions profile-posts-mode-switch" role="tablist" aria-label={t('profile.tab_posts')}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'posts'}
            className={`ui-btn ui-btn--sm ${mode === 'posts' ? 'ui-btn--primary' : 'ui-btn--outline-secondary'}`}
            onClick={() => setMode('posts')}
          >
            <MessageSquare size={14} aria-hidden="true" />
            <span>{t('search.author_posts_tab')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'topics'}
            className={`ui-btn ui-btn--sm ${mode === 'topics' ? 'ui-btn--primary' : 'ui-btn--outline-secondary'}`}
            onClick={() => {
              setMode('topics');
              setAuthorTopicsPage(1);
            }}
          >
            <ListTree size={14} aria-hidden="true" />
            <span>{t('search.author_topics_tab')}</span>
          </button>
        </div>
        <div className="ui-actions ui-actions--wide profile-posts-controls">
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

      {mode === 'topics' ? (
        loadingTopics ? (
          <div className="profile-skeleton-wrap">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="profile-skeleton-row">
                <Skeleton width="60%" height="1.5rem" />
                <Skeleton width="40%" height="0.8rem" />
              </div>
            ))}
          </div>
        ) : authorTopics.length === 0 ? (
          <div className="profile-empty-wrap">
            <ForumEmptyState icon={ListTree} title={t('profile.no_posts_user', 'Этот пользователь еще ничего не опубликовал.')} />
          </div>
        ) : (
          <div className="posts-history-list">
            {authorTopicsTotalPages > 1 && (
              <div className="profile-rep-pagination">
                <ForumPagination currentPage={authorTopicsPage} totalPages={authorTopicsTotalPages} onPageChange={setAuthorTopicsPage} />
              </div>
            )}
            <div className="search-results-list">
              {authorTopics.map((topic) => (
                <TopicRow key={topic.id} topic={topic} user={user} lang={lang} showCategory categoryName={topic.category_name} />
              ))}
            </div>
            {authorTopicsTotalPages > 1 && (
              <div className="profile-rep-pagination profile-rep-pagination--bottom">
                <ForumPagination currentPage={authorTopicsPage} totalPages={authorTopicsTotalPages} onPageChange={setAuthorTopicsPage} />
              </div>
            )}
          </div>
        )
      ) : userPosts.length === 0 && !loadingUserPosts ? (
        <div className="profile-empty-wrap">
          <ForumEmptyState
            icon={MessageSquare}
            title={
              postFilter === 'all'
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
                  <Skeleton count={2} height="0.8rem" />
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
                    {post.author?.is_character && (
                      <ForumCharacterBadge
                        characterName={post.author?.display_name}
                        ownerName={post.author?.owner_name}
                        size="sm"
                      />
                    )}
                  </div>
                  <div className="profile-post-item__excerpt line-clamp-4">
                    <BBCode rolls={post.rolls} authorId={post.author?.user_id} authorRole={post.author?.role}>
                      {post.content}
                    </BBCode>
                  </div>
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
