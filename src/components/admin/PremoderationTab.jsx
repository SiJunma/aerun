import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, ShieldX, Clock } from 'lucide-react';
import {
  approvePost,
  rejectPost,
  batchApprovePosts,
  fetchModerationQueue,
} from '../../api/forum';
import Timestamp from '../common/Timestamp';
import './PremoderationTab.css';

/**
 * The premoderation queue (PLAN_Post_Premoderation.md §3): every pending
 * post grouped by category (oldest first inside a group, as served), plus
 * the hidden topics whose opener is still unapproved. Approve/reject act
 * in place; batch-approve approves the ticked posts inside one group or
 * the whole list. The count badge is the server's distinct-waiting number,
 * re-read after every action so tab and queue can never disagree.
 *
 * .ui-* classes and theme tokens only; no Bootstrap, no inline styles.
 */
export default function PremoderationTab({ t, showToast, onCountChange }) {
  const [enabled, setEnabled] = useState(null);
  const [groups, setGroups] = useState([]);
  const [pendingTopics, setPendingTopics] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [rejectFor, setRejectFor] = useState(null);
  const [reason, setReason] = useState('');

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchModerationQueue();
      setEnabled(res.enabled);
      setGroups(res.groups || []);
      setPendingTopics(res.pendingTopics || []);
      onCountChange?.(res.count || 0);
      setSelected(new Set());
    } catch (err) {
      showToast?.(err?.message || t('admin.premoderation.error_load'), 'danger');
    } finally {
      setLoading(false);
    }
  }, [t, showToast, onCountChange]);

  useEffect(() => {
    reload();
  }, [reload]);

  const toggleOne = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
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
          return (
            <section key={group.category_id || 'none'} className="admin-premoderation__group">
              <div className="admin-premoderation__group-head">
                <h6 className="admin-premoderation__group-title">
                  {group.category_name || t('admin.premoderation.group_other')}
                </h6>
                <label className="ui-switch admin-switch--tight" htmlFor={`pm-selall-${group.category_id || 'none'}`}>
                  <input
                    id={`pm-selall-${group.category_id || 'none'}`}
                    type="checkbox"
                    className="ui-switch__input"
                    checked={groupAll}
                    onChange={(e) => setSelectedMany(ids, e.target.checked)}
                    aria-label={t('admin.premoderation.select_group')}
                  />
                  <span>{t('admin.premoderation.select_group')}</span>
                </label>
                <button
                  type="button"
                  className="ui-btn ui-btn--outline-secondary ui-btn--sm"
                  disabled={busy || ids.length === 0}
                  onClick={() => runApprove(ids)}
                >
                  {t('admin.premoderation.batch_approve_group')}
                </button>
              </div>
              <div className="admin-premoderation__items">
                {(group.items || []).map(renderPost)}
              </div>
            </section>
          );
        })
      )}
      {allIds.length > 0 && (
        <div className="admin-premoderation__footer">
          <label className="ui-switch admin-switch--tight" htmlFor="pm-selall-all">
            <input
              id="pm-selall-all"
              type="checkbox"
              className="ui-switch__input"
              checked={allSelected}
              onChange={(e) => setSelectedMany(allIds, e.target.checked)}
              aria-label={t('admin.premoderation.select_all')}
            />
            <span>{t('admin.premoderation.select_all')}</span>
          </label>
        </div>
      )}
    </>
  );

  const renderPost = (post) => (
    <div key={post.id} className="admin-premoderation__item">
      <label className="ui-switch admin-switch--tight" htmlFor={`pm-sel-${post.id}`}>
        <input
          id={`pm-sel-${post.id}`}
          type="checkbox"
          className="ui-switch__input"
          checked={selected.has(post.id)}
          onChange={() => toggleOne(post.id)}
          aria-label={t('admin.premoderation.select_post')}
        />
        <span className="ui-sr-only">{t('admin.premoderation.select_post')}</span>
      </label>
      <div className="admin-premoderation__main">
        <div className="admin-premoderation__head">
          <Link to={`/topic/${post.topic_id}?post=${post.id}`} className="admin-premoderation__topic">
            {post.topic_title || post.topic_id}
          </Link>
          <span className="admin-premoderation__meta">
            {post.author?.display_name || t('admin.premoderation.author_unknown')}
          </span>
          <Timestamp date={post.created_at} />
        </div>
        <div className="admin-premoderation__content">{post.content}</div>
        {rejectFor === post.id && (
          <div className="admin-premoderation__reason">
            <label className="ui-label" htmlFor={`pm-reason-${post.id}`}>
              {t('admin.premoderation.reason_label')}
            </label>
            <input
              id={`pm-reason-${post.id}`}
              className="ui-input"
              type="text"
              value={reason}
              maxLength={512}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t('admin.premoderation.reason_placeholder')}
            />
            <button type="button" className="ui-btn ui-btn--danger ui-btn--sm" disabled={busy} onClick={() => runReject(post.id)}>
              {t('admin.premoderation.reject_confirm')}
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--outline-secondary ui-btn--sm"
              disabled={busy}
              onClick={() => { setRejectFor(null); setReason(''); }}
            >
              {t('common.cancel')}
            </button>
          </div>
        )}
      </div>
      <div className="admin-premoderation__actions">
        <button
          type="button"
          className="ui-btn ui-btn--primary ui-btn--sm"
          disabled={busy}
          onClick={() => runApprove([post.id])}
        >
          <ShieldCheck size={14} />
          <span>{t('admin.premoderation.approve')}</span>
        </button>
        <button
          type="button"
          className="ui-btn ui-btn--danger ui-btn--sm"
          disabled={busy}
          onClick={() => { setRejectFor(rejectFor === post.id ? null : post.id); setReason(''); }}
        >
          <ShieldX size={14} />
          <span>{t('admin.premoderation.reject')}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="admin-premoderation-tab">
      <div className="ui-card">
        <div className="ui-card__header">
          <div className="admin-list__head">
            <h5 className="admin-list__title">{t('admin.premoderation.title')}</h5>
            <div className="admin-section__controls">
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
      </div>
    </div>
  );
}
