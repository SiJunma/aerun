import React, { useState, useEffect } from 'react';
import ForumModal from '../common/ForumModal';
import { subscribeToCategoryGroups } from '../../api/categories';
import { fetchSecuredTopics } from '../../api/forum';
import { useI18n } from '../../contexts/I18nProvider';
import { useAuth } from '../../contexts/AuthProvider';
import { resolveField } from '../../utils/text';

/** Strip BBCode tags and collapse whitespace for a plain-text preview. */
const stripBBCode = (text = '') =>
  text
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\n+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 180);

/**
 * MovePostsModal
 *
 * Props:
 *   show            {boolean}
 *   onHide          {() => void}
 *   posts           {Array}   – Posts on the current page, sorted chronologically
 *   startIndex      {number}  – Starting post number for the current page (e.g. 1, 21, 41)
 *   firstPostId     {string}  – ID of the topic's opening post (marked: the
 *                                next post becomes the opener when it moves)
 *   currentTopicId  {string}  – ID of the current topic (excluded from target list)
 *   onConfirm       {async (postIds: string[], targetTopicId: string) => void}
 */
const MovePostsModal = ({
  show,
  onHide,
  posts = [],
  startIndex = 1,
  firstPostId,
  currentTopicId,
  onConfirm,
}) => {
  const { t, lang } = useI18n();
  const { hasPermission, PERMISSIONS, categories: allCategories } = useAuth();

  // ── Post selection ──────────────────────────────────────────────────────────
  const [selectedPostIds, setSelectedPostIds] = useState(new Set());

  // ── Category / Topic target ─────────────────────────────────────────────────
  const [categories, setCategories] = useState([]);
  const [groups, setGroups] = useState([]);
  const [targetCategoryId, setTargetCategoryId] = useState('');
  const [topics, setTopics] = useState([]);
  const [targetTopicId, setTargetTopicId] = useState('');
  const [loadingTopics, setLoadingTopics] = useState(false);

  const [submitting, setSubmitting] = useState(false);

  // Reset all state every time modal opens
  useEffect(() => {
    if (show) {
      setSelectedPostIds(new Set());
      setTargetCategoryId('');
      setTargetTopicId('');
      setTopics([]);
    }
  }, [show]);

  // Subscribe to categories & groups
  useEffect(() => {
    if (!show) return;

    // Filter from context
    const filtered = allCategories.filter(cat =>
      hasPermission(PERMISSIONS.VIEW_FORUM, { category: cat })
    );
    setCategories(filtered);

    const unsubGroups = subscribeToCategoryGroups((grps) => {
      setGroups(grps);
    });

    return () => { unsubGroups(); };
  }, [show, hasPermission, PERMISSIONS.VIEW_FORUM, allCategories]);

  // Fetch topics when a forum is selected
  useEffect(() => {
    if (!targetCategoryId) {
      setTopics([]);
      setTargetTopicId('');
      return;
    }
    setLoadingTopics(true);
    let isActive = true;

    fetchSecuredTopics(targetCategoryId, 1, 50).then(result => {
      if (!isActive) return;
      const combined = [...(result.pinned || []), ...(result.topics || [])];
      // Exclude current topic from the target list
      const filtered = combined.filter(tp => tp.id !== currentTopicId);
      setTopics(filtered);
      setLoadingTopics(false);
    }).catch(err => {
      if (!isActive) return;
      console.error(err);
      setTopics([]);
      setLoadingTopics(false);
    });

    return () => { isActive = false; };
  }, [targetCategoryId, currentTopicId]);

  const allPageSelected = posts.length > 0 && posts.every(p => selectedPostIds.has(p.id));

  // ── Handlers ────────────────────────────────────────────────────────────────
  const togglePost = (postId) => {
    setSelectedPostIds(prev => {
      const next = new Set(prev);
      if (next.has(postId)) next.delete(postId);
      else next.add(postId);
      return next;
    });
  };

  const toggleAllOnPage = () => {
    setSelectedPostIds(prev => {
      const next = new Set(prev);
      if (allPageSelected) {
        posts.forEach(p => next.delete(p.id));
      } else {
        posts.forEach(p => next.add(p.id));
      }
      return next;
    });
  };

  const handleCategoryChange = (catId) => {
    setTargetCategoryId(catId);
    setTargetTopicId('');
  };

  const canConfirm = selectedPostIds.size > 0 && !!targetTopicId && !submitting;

  const handleConfirm = async () => {
    if (!canConfirm) return;
    setSubmitting(true);
    try {
      await onConfirm([...selectedPostIds], targetTopicId);
      onHide();
    } catch (err) {
      console.error('[MovePostsModal]', err);
    } finally {
      setSubmitting(false);
    }
  };

  // ── Build category groups for the forum select ──────────────────────────────
  const groupsWithCats   = groups.filter(g => categories.some(c => c.group_id === g.id));
  const uncategorizedCats = categories.filter(c => !c.group_id || !groups.some(g => g.id === c.group_id));

  // ── Topic select placeholder text ──────────────────────────────────────────
  let topicPlaceholder;
  if (loadingTopics) {
    topicPlaceholder = t('forum.move_posts_loading_topics');
  } else if (!targetCategoryId) {
    topicPlaceholder = t('forum.move_posts_select_forum_first');
  } else if (topics.length === 0) {
    topicPlaceholder = t('forum.move_posts_no_topics');
  } else {
    topicPlaceholder = t('forum.move_posts_select_topic');
  }

  return (
    <ForumModal
      show={show}
      onHide={onHide}
      size="lg"
      title={t('forum.move_posts_title')}
      footer={
        <>
          <button
            type="button"
            className="ui-btn ui-btn--outline-secondary"
            onClick={onHide}
            disabled={submitting}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="ui-btn ui-btn--primary"
            onClick={handleConfirm}
            disabled={!canConfirm}
          >
            {submitting
              ? t('forum.move_posts_moving')
              : t('forum.move_posts_btn').replace('{n}', selectedPostIds.size)
            }
          </button>
        </>
      }
    >
      {/* ── Post list section ──────────────────────────────────────────────── */}
      <div className="move-posts">
        <div className="move-posts__head">
          <div className="move-posts__heading">
            {t('forum.move_posts_select_heading')}
            {selectedPostIds.size > 0 && (
              <span className="ui-badge--inline move-posts__badge">
                {selectedPostIds.size}
              </span>
            )}
          </div>
          {posts.length > 0 && (
            <button
              type="button"
              className="ui-btn--link move-posts__toggle-page"
              onClick={toggleAllOnPage}
            >
              {allPageSelected
                ? t('forum.move_posts_deselect_page')
                : t('forum.move_posts_select_page')
              }
            </button>
          )}
        </div>

        <div className="move-posts__list">
          {posts.length === 0 ? (
            <div className="move-posts__empty">
              {t('forum.move_posts_no_posts')}
            </div>
          ) : (
            posts.map((post, i) => {
              const globalIndex = startIndex + i;
              const isFirst    = post.id === firstPostId;
              const isSelected = selectedPostIds.has(post.id);
              const preview    = stripBBCode(post.content);

              return (
                <div
                  key={post.id}
                  className={`move-post-row${isSelected ? ' move-post-row--selected' : ''}`}
                  onClick={() => togglePost(post.id)}
                >
                  {/* Checkbox */}
                  <div className="move-post-row__check" onClick={e => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      className="ui-form__check"
                      checked={isSelected}
                      onChange={() => togglePost(post.id)}
                      id={`move-post-check-${post.id}`}
                    />
                  </div>

                  {/* Post number */}
                  <div className="move-post-row__number">
                    #{globalIndex}
                  </div>

                  {/* Content preview */}
                  <div className="move-post-row__body">
                    <div className="move-post-row__meta">
                      <span className="move-post-row__author">
                        {post.author?.display_name}
                      </span>
                      {isFirst && (
                        <span className="move-post-row__first">
                          {t('forum.move_posts_first_post_warn')}
                        </span>
                      )}
                    </div>
                    <div className="move-post-row__preview">
                      {preview || '—'}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* ── Target selection section ───────────────────────────────────────── */}
      <div className="move-target">
        <div className="move-target__heading">
          {t('forum.move_posts_target_heading')}
        </div>

        {/* Forum select */}
        <select
          id="move-posts-forum-select"
          value={targetCategoryId}
          onChange={e => handleCategoryChange(e.target.value)}
          className="ui-form__select move-modal__select"
          aria-label={t('forum.move_posts_select_forum')}
        >
          <option value="">{t('forum.move_posts_select_forum')}</option>
          {groupsWithCats.map(group => (
            <optgroup key={group.id} label={resolveField(group.title, lang)}>
              {categories
                .filter(cat => cat.group_id === group.id)
                .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
                .map(cat => (
                  <option key={cat.id} value={cat.id}>
                    {resolveField(cat.title, lang)}
                  </option>
                ))}
            </optgroup>
          ))}
          {uncategorizedCats.length > 0 && (
            <optgroup label={t('forum.move_posts_uncategorized')}>
              {uncategorizedCats.map(cat => (
                <option key={cat.id} value={cat.id}>
                  {resolveField(cat.title, lang)}
                </option>
              ))}
            </optgroup>
          )}
        </select>

        {/* Topic select */}
        <select
          id="move-posts-topic-select"
          value={targetTopicId}
          onChange={e => setTargetTopicId(e.target.value)}
          className="ui-form__select"
          disabled={!targetCategoryId || loadingTopics || topics.length === 0}
          aria-label={t('forum.move_posts_select_topic')}
        >
          <option value="">{topicPlaceholder}</option>
          {topics.map(topic => (
            <option key={topic.id} value={topic.id}>
              {topic.title}
            </option>
          ))}
        </select>
      </div>
    </ForumModal>
  );
};

export default MovePostsModal;
