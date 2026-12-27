import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, Edit, Send, ShieldX, Clock, ChevronDown, Type } from 'lucide-react';
import {
  approvePost,
  rejectPost,
  batchApprovePosts,
  fetchModerationQueue,
  updatePost,
} from '../../api/forum';
import Timestamp from '../common/Timestamp';
import BBCode from '../common/BBCode';
import { TooltipTrigger } from '../common/Tooltip';
import { PostInlineEditor } from '../topic/PostInlineEditor';
import ForumPagination from '../common/ForumPagination';
import ForumModal from '../common/ForumModal';
import AdminTabHeader from './AdminTabHeader';
import './PremoderationTab.css';

// Visible lines of a long post before the "show full content" fold. The
// pixel height is measured from the first four rendered lines at runtime
// (see measureFoldHeight below), so the fold lands on a line boundary at
// any width/font instead of a fixed pixel guess.
const POST_VISIBLE_LINES = 4;

/**
 * A queue post body with the news-card fold: when the rendered BBCode is
 * taller than the fold height, the tail fades under a gradient and a
 * "Show full content" button reveals the whole post (and folds it back).
 * The measurement runs after mount and on resize; short posts never get
 * the button. While the post is being edited the editor owns the body
 * and this fold unmounts with it.
 */
// The pixel height of the first N rendered lines of an element: walks
// the text nodes in document order and reports the bottom of the box
// containing the first character of line N+1, minus the element's own
// top. Null when the content has fewer than N lines (nothing to fold).
function lineBoundaryHeight(el, visibleLines) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let linesSeen = 0;
  let prevRect = null;
  let node = walker.nextNode();
  while (node) {
    const text = node.nodeValue;
    for (let i = 0; i < text.length; i += 1) {
      const range = document.createRange();
      range.setStart(node, i);
      range.collapse(true);
      const rect = range.getBoundingClientRect();
      if (rect.height === 0) continue;
      const aligned = Math.round(rect.top);
      if (prevRect === null || Math.abs(aligned - Math.round(prevRect.top)) > 2) {
        linesSeen += 1;
        if (linesSeen > visibleLines) {
          return rect.top - el.getBoundingClientRect().top;
        }
      }
      prevRect = rect;
    }
    node = walker.nextNode();
  }
  return null;
}

function CollapsiblePostContent({ post, authorId, t }) {
  const bodyRef = useRef(null);
  const [foldHeight, setFoldHeight] = useState(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return undefined;
    const measure = () => {
      // Line 5's top is the fold height: everything above it renders,
      // the rest clips under the gradient. Null = fits in 4 lines.
      setFoldHeight(lineBoundaryHeight(el, POST_VISIBLE_LINES));
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (observer) observer.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [post.content]);

  const folded = foldHeight !== null && !expanded;
  return (
    <div className="admin-premoderation__content-wrap">
      <div
        ref={bodyRef}
        className={`admin-premoderation__content post-content${folded ? ' is-folded' : ''}`}
        style={folded ? { maxHeight: foldHeight } : undefined}
        aria-hidden={folded ? true : undefined}
      >
        <BBCode rolls={post.rolls} authorId={authorId} authorRole={post.author?.role}>
          {post.content}
        </BBCode>
      </div>
      {foldHeight !== null && (
        <button
          type="button"
          className="ui-btn ui-btn--link admin-premoderation__content-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? t('common.hide_content') : t('common.show_full_content')}
        </button>
      )}
    </div>
  );
}

/**
 * The premoderation queue (PLAN_Post_Premoderation.md \u00a73): every pending
 * post grouped by category, and inside a category by topic (oldest first
 * inside a topic, as served). Approve/reject/edit act in place; the batch
 * approves tick the posts inside one topic, one category group, or the
 * whole list. The count badge is the server's distinct-waiting number,
 * re-read after every action so tab and queue can never disagree.
 *
 * Row controls repeat the topic post footer (TopicPostCard): the same
 * `footer-link--*` classes, icons and dictionary keys (Edit / Reject /
 * Publish), and the same inline editor (PostInlineEditor saved through
 * `updatePost`, exactly like the topic page). Selection controls are the
 * one native checkbox (`.ui-form__check`).
 *
 * .ui-* classes and theme tokens only; no Bootstrap, no inline styles.
 */
export default function PremoderationTab({ t, showToast, onCountChange, user, profile, settings, hasPermission, PERMISSIONS }) {
  const [enabled, setEnabled] = useState(null);
  const [groups, setGroups] = useState([]);
  const [pendingTopics, setPendingTopics] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [rejectFor, setRejectFor] = useState(null);
  const [reason, setReason] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editContent, setEditContent] = useState('');
  const [editCharacterId, setEditCharacterId] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  // Closed topic spoilers, by topic id. Absent from the set = open, so the
  // first topic of every section starts expanded and the rest collapsed
  // (the default is computed at render from the topic's index — no state
  // to seed on reload).
  const [closedTopics, setClosedTopics] = useState(() => new Set());
  // Server paging by post: the tab renders ONE page of the queue, sliced by
  // the server (LIMIT/OFFSET), so a deep queue stays cheap to render. The
  // envelope mirrors the response; `pageRef` is the synchronous mirror the
  // mutation handlers reload through, so an approve-after-page-switch
  // re-reads the page the moderator is actually looking at.
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [perPage, setPerPage] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const pageRef = useRef(1);

  const reload = useCallback(async (targetPage) => {
    const requested = targetPage ?? pageRef.current;
    setLoading(true);
    try {
      const res = await fetchModerationQueue({ page: requested });
      setEnabled(res.enabled);
      setGroups(res.groups || []);
      setPendingTopics(res.pendingTopics || []);
      setTotal(res.total || 0);
      setPerPage(res.perPage || 0);
      setTotalPages(res.totalPages || 0);
      // The server clamps a past-the-end page to the last one with content;
      // follow it (after the moderator drained the tail page, the reload
      // lands on content, not on an empty list).
      const settled = res.page || requested;
      pageRef.current = settled;
      setPage(settled);
      onCountChange?.(res.count || 0);
      setSelected(new Set());
      setEditingId(null);
      setEditContent('');
      setEditCharacterId('');
      setClosedTopics(new Set());
    } catch (err) {
      showToast?.(err?.message || t('admin.premoderation.error_load'), 'danger');
    } finally {
      setLoading(false);
    }
  }, [t, showToast, onCountChange]);

  useEffect(() => {
    reload(1);
  }, [reload]);

  const goToPage = (next) => {
    if (busy || savingEdit || next === pageRef.current) return;
    reload(next);
  };

  const toggleOne = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleTopic = (topicId) => {
    setClosedTopics((prev) => {
      const next = new Set(prev);
      if (next.has(topicId)) next.delete(topicId);
      else next.add(topicId);
      return next;
    });
  };

  const setSelectedMany = (ids, on) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const allIds = useMemo(
    () => groups.flatMap((g) => (g.items || []).map((p) => p.id)),
    [groups]
  );
  const allSelected = allIds.length > 0 && allIds.every((id) => selected.has(id));

  const runApprove = async (ids) => {
    if (busy || ids.length === 0) return;
    setBusy(true);
    try {
      const res = ids.length === 1
        ? await approvePost(ids[0], `pm-approve-${ids[0]}-${Date.now()}`)
        : await batchApprovePosts(ids, `pm-batch-${Date.now()}`);
      const done = ids.length === 1 ? (res.approved ? 1 : 0) : (res.approved ?? ids.length);
      showToast?.(t('admin.premoderation.toast_approved', { count: done }), 'success');
      await reload();
    } catch (err) {
      showToast?.(err?.message || t('admin.premoderation.error_action'), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const runReject = async (postId) => {
    if (busy) return;
    setBusy(true);
    try {
      await rejectPost(postId, reason.trim(), `pm-reject-${postId}-${Date.now()}`);
      showToast?.(t('admin.premoderation.toast_rejected'), 'success');
      setRejectFor(null);
      setReason('');
      await reload();
    } catch (err) {
      showToast?.(err?.message || t('admin.premoderation.error_action'), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (post) => {
    setEditingId(post.id);
    setEditContent(post.content || '');
    setEditCharacterId(post.author?.character_id || '');
    setRejectFor(null);
    setReason('');
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditContent('');
    setEditCharacterId('');
  };

  // The topic page's save path, minus its page state: the editor hands back
  // { topic, post } collected settings; only the post half (per-post
  // moderation flags) rides the updatePost call here. The topic half is a
  // first-post-only surface (the editor renders it for the opening post;
  // applying it needs a topic record this queue does not carry, so it is
  // dropped deliberately, never half-applied).
  const saveEdit = async (post, { post: postSettings } = {}) => {
    if (savingEdit) return;
    const trimmed = editContent.trim();
    if (!trimmed) {
      showToast?.(t('forum.enter_post_content'), 'danger');
      return;
    }
    setSavingEdit(true);
    try {
      const metadata = {};
      if (post.author?.user_id && post.author.user_id !== user?.uid) {
        // A moderated edit of someone else's post never re-files its mask:
        // the server ignores character_id from a non-author, and sending
        // the DTO's mask back could only look like it worked.
      } else if (editCharacterId !== (post.author?.character_id || '')) {
        metadata.author_character_id = editCharacterId || '';
      }
      if (postSettings) metadata.post_settings = postSettings;
      await updatePost(post.id, trimmed, metadata);
      showToast?.(t('admin.premoderation.post_updated'), 'success');
      await reload();
    } catch (err) {
      showToast?.(err?.message || t('admin.premoderation.edit_error'), 'danger');
    } finally {
      setSavingEdit(false);
    }
  };

  if (loading && enabled === null) {
    return <div className="ui-card"><div className="ui-card__body">{t('common.loading')}</div></div>;
  }
  if (enabled === false) {
    return (
      <div className="ui-card">
        <div className="ui-card__body">
          <p className="admin-premoderation__empty">{t('admin.premoderation.disabled')}</p>
        </div>
      </div>
    );
  }

  const renderQueueBody = () => (
    <>
      {pendingTopics.length > 0 && (
        <div className="admin-premoderation__topics">
          <h6 className="admin-premoderation__topics-title">
            <Clock size={14} />
            <span>{t('admin.premoderation.pending_topics_title')}</span>
          </h6>
          <ul className="admin-premoderation__topics-list">
            {pendingTopics.map((topic) => (
              <li key={topic.id}>
                <Link to={`/topic/${topic.id}`}>{topic.title}</Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {groups.length === 0 && pendingTopics.length === 0 ? (
        <p className="admin-premoderation__empty">{t('admin.premoderation.empty')}</p>
      ) : (
        groups.map((group) => {
          const ids = (group.items || []).map((p) => p.id);
          const groupAll = ids.length > 0 && ids.every((id) => selected.has(id));

          // Second level of the grouping: the posts of one category split by
          // topic (first-seen order, posts keep the server's oldest-first
          // order inside a topic). The topic head carries the topic link,
          // its waiting count, its own select checkbox and its batch
          // approve; the category head keeps only the group-wide ones.
          const topicBlocks = [];
          const byTopic = new Map();
          for (const item of group.items || []) {
            const topicId = item.topic_id || 'none';
            if (!byTopic.has(topicId)) {
              byTopic.set(topicId, []);
              topicBlocks.push(topicId);
            }
            byTopic.get(topicId).push(item);
          }

          return (
            <section key={group.category_id || 'none'} className="admin-premoderation__group">
              <div className="admin-premoderation__group-head">
                <h6 className="admin-premoderation__group-title">
                  {group.category_name || t('admin.premoderation.group_other')}
                </h6>
                <label className="admin-premoderation__check admin-premoderation__check--end" htmlFor={`pm-selall-${group.category_id || 'none'}`}>
                  <input
                    id={`pm-selall-${group.category_id || 'none'}`}
                    type="checkbox"
                    className="ui-form__check"
                    checked={groupAll}
                    onChange={(e) => setSelectedMany(ids, e.target.checked)}
                  />
                  <span>{t('admin.premoderation.select_group')}</span>
                </label>
              </div>
              {topicBlocks.map((topicId, topicIndex) => {
                const topicPosts = byTopic.get(topicId);
                const topicIds = topicPosts.map((p) => p.id);
                const topicAll = topicIds.length > 0 && topicIds.every((id) => selected.has(id));
                const topicTitle = topicPosts[0].topic_title || topicPosts[0].topic_id || topicId;
                // Spoiler default: the first topic of the section is open,
                // the rest collapsed; an explicit toggle (either way)
                // writes the topic into closedTopics and wins from then on.
                const isOpen = topicIndex === 0 ? !closedTopics.has(topicId) : closedTopics.has(topicId);
                return (
                  <section
                    key={topicId}
                    className={`ui-card ui-spoiler-card admin-premoderation__topic-card ${isOpen ? 'is-open' : ''}`}
                  >
                    <div className="admin-premoderation__topic-head">
                      <button
                        type="button"
                        className="admin-premoderation__topic-toggle ui-spoiler-card__header"
                        onClick={() => toggleTopic(topicId)}
                        aria-expanded={isOpen}
                        aria-controls={`pm-topic-${topicId}`}
                      >
                        <span className="admin-premoderation__topic-title-row">
                          <ChevronDown size={18} className="ui-spoiler-card__chevron admin-premoderation__topic-chevron" aria-hidden="true" />
                          <span className="admin-premoderation__topic-title">{topicTitle}</span>
                          <span
                            className="ui-badge ui-badge--inline ui-badge--warning admin-badge admin-premoderation__topic-count"
                            aria-label={t('admin.premoderation.posts_waiting', { count: topicPosts.length })}
                          >
                            {topicPosts.length}
                          </span>
                        </span>
                      </button>
                      <label className="admin-premoderation__check admin-premoderation__check--end" htmlFor={`pm-selall-topic-${topicId}`}>
                        <input
                          id={`pm-selall-topic-${topicId}`}
                          type="checkbox"
                          className="ui-form__check"
                          checked={topicAll}
                          onChange={(e) => setSelectedMany(topicIds, e.target.checked)}
                        />
                        <span>{t('admin.premoderation.select_topic')}</span>
                      </label>
                    </div>
                    <div id={`pm-topic-${topicId}`} className="ui-card__body admin-premoderation__topic-body">
                      <div className="admin-premoderation__items">
                        {topicPosts.map((post) => renderPost(post))}
                      </div>
                    </div>
                  </section>
                );
              })}
            </section>
          );
        })
      )}
    </>
  );

  const renderPost = (post) => {
    const isEditing = editingId === post.id;
    const authorId = post.author?.user_id;
    return (
      <div key={post.id} className="admin-premoderation__item">
        <input
          id={`pm-sel-${post.id}`}
          type="checkbox"
          className="ui-form__check admin-premoderation__item-check"
          checked={selected.has(post.id)}
          onChange={() => toggleOne(post.id)}
          aria-label={t('admin.premoderation.select_post')}
        />
        <div className="admin-premoderation__main">
          <div className="admin-premoderation__head">
            <span className="admin-premoderation__author-line">
              <span className="admin-premoderation__meta-label">{t('admin.premoderation.author_label')}:</span>{' '}
              <span className="admin-premoderation__meta">
                {post.author?.display_name || post.guest_nickname || t('admin.premoderation.author_unknown')}
              </span>
            </span>
            <span className="admin-premoderation__head-meta">
              <Timestamp date={post.created_at} className="admin-premoderation__timestamp" />
              <TooltipTrigger content={t('forum.char_count_tooltip')}>
                <span className="admin-premoderation__char-chip" aria-label={t('forum.char_count_tooltip')}>
                  <Type size={14} aria-hidden="true" />
                  <span>{(post.content || '').length}</span>
                </span>
              </TooltipTrigger>
            </span>
          </div>
          {isEditing ? (
            <PostInlineEditor
              post={post}
              isFirstPost={false}
              canChangeMask={Boolean(authorId && authorId === user?.uid)}
              characters={[]}
              user={user}
              profile={profile}
              settings={settings}
              topic={null}
              editContent={editContent}
              setEditContent={setEditContent}
              editCharacterId={editCharacterId}
              setEditCharacterId={setEditCharacterId}
              computedMaxChars={settings?.maxCharsPerPost}
              hasPermission={hasPermission}
              PERMISSIONS={PERMISSIONS}
              onSave={(collected) => saveEdit(post, collected)}
              onCancel={cancelEdit}
              isSaving={savingEdit}
              showToast={showToast}
              t={t}
              showHelpButton={false}
            />
          ) : (
            <CollapsiblePostContent post={post} authorId={authorId} t={t} />
          )}
          {/* Reject reason lives in a modal (owner: the form must not appear
              inside the post/queue row) — standard ForumModal chrome. */}
          {!isEditing && (
            <ForumModal
              show={rejectFor === post.id}
              onHide={() => { if (!busy) { setRejectFor(null); setReason(''); } }}
              title={t('admin.premoderation.reject')}
              size="md"
              footer={(
                <>
                  <button
                    type="button"
                    className="ui-btn ui-btn--outline-secondary"
                    disabled={busy}
                    onClick={() => { setRejectFor(null); setReason(''); }}
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    className="ui-btn ui-btn--danger-solid"
                    disabled={busy}
                    onClick={() => runReject(post.id)}
                  >
                    {t('admin.premoderation.reject_confirm')}
                  </button>
                </>
              )}
            >
              <form
                className="ui-form"
                onSubmit={(e) => { e.preventDefault(); runReject(post.id); }}
              >
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor={`pm-reason-${post.id}`}>
                    {t('admin.premoderation.reason_label')}
                  </label>
                  <input
                    id={`pm-reason-${post.id}`}
                    className="ui-form__control"
                    type="text"
                    value={reason}
                    maxLength={512}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={t('admin.premoderation.reason_placeholder')}
                    autoFocus
                  />
                </div>
              </form>
            </ForumModal>
          )}
          {!isEditing && (
            <footer className="post-footer admin-premoderation__footer">
              <div className="post-footer__spacer" />
              <div className="post-footer__actions">
                <button
                  type="button"
                  className="ui-btn footer-link footer-link--edit footer-link--icon"
                  disabled={busy}
                  onClick={() => startEdit(post)}
                >
                  <Edit size={16} />
                  <span className="footer-link__label">{t('forum.edit_action')}</span>
                </button>
                <button
                  type="button"
                  className="ui-btn footer-link footer-link--reject footer-link--icon"
                  disabled={busy}
                  onClick={() => { setRejectFor(post.id); setReason(''); }}
                >
                  <ShieldX size={16} />
                  <span className="footer-link__label">{t('forum.premoderation.reject')}</span>
                </button>
                <button
                  type="button"
                  className="ui-btn footer-link footer-link--publication footer-link--icon"
                  disabled={busy}
                  onClick={() => runApprove([post.id])}
                >
                  <Send size={16} />
                  <span className="footer-link__label">{t('forum.publish_action')}</span>
                </button>
              </div>
            </footer>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="ui-stack ui-stack--md admin-premoderation-tab">
      <AdminTabHeader icon={ShieldCheck} title={t('admin.tabs.premoderation')} />
      <div className="ui-card">
        <div className="ui-card__header">
          <div className="admin-list__head">
            <div className="admin-section__controls">
              {allIds.length > 0 && (
                <label className="admin-premoderation__check" htmlFor="pm-selall-all">
                  <input
                    id="pm-selall-all"
                    type="checkbox"
                    className="ui-form__check"
                    checked={allSelected}
                    onChange={(e) => setSelectedMany(allIds, e.target.checked)}
                  />
                  <span>{t('admin.premoderation.select_page')}</span>
                </label>
              )}
              <button
                type="button"
                className="ui-btn ui-btn--outline-secondary ui-btn--sm"
                disabled={busy || selected.size === 0}
                onClick={() => runApprove([...selected])}
              >
                <ShieldCheck size={14} />
                <span>{t('admin.premoderation.batch_approve', { count: selected.size })}</span>
              </button>
            </div>
          </div>
        </div>
        <div className="ui-card__body">
          {renderQueueBody()}
        </div>
        {totalPages > 1 && (
          <div className="admin-premoderation__pagination">
            <span className="admin-premoderation__pagination-meta">
              {t('admin.premoderation.showing_posts', {
                from: (page - 1) * perPage + 1,
                to: Math.min(page * perPage, total),
                total,
              })}
            </span>
            <ForumPagination
              currentPage={page}
              totalPages={totalPages}
              onPageChange={goToPage}
            />
          </div>
        )}
      </div>
    </div>
  );
}
