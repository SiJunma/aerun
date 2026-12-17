import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CalendarClock, Copy, FilePen, Send, Trash2 } from 'lucide-react';

import { useI18n } from '../contexts/I18nProvider';
import { useAuth } from '../contexts/AuthProvider';
import { useToast } from '../contexts/ToastProvider';
import { usePageTitle } from '../contexts/TitleProvider';
import {
  listMyDrafts,
  deleteDraft,
  publishDraft,
  listMyScheduledPosts,
  updateScheduledPost,
  deleteScheduledPost,
} from '../api/forum';
import ForumTabs from '../components/common/ForumTabs';
import SchedulePostControls from '../components/topic/SchedulePostControls';
import { formatScheduledLabel, scheduledReasonKey } from '../utils/scheduled';
import ForumSpinner from '../components/common/ForumSpinner';
import ForumBreadcrumbs from '../components/common/ForumBreadcrumbs';
import ForumEmptyState from '../components/common/ForumEmptyState';
import ConfirmModal from '../components/common/ConfirmModal';
import Timestamp from '../components/common/Timestamp';
import BBCode from '../components/common/BBCode';
import ErrorCard from '../components/common/ErrorCard';
import { resolveField } from '../utils/text';

/**
 * The drafts page: every reply the author saved but never published.
 *
 * TWO SECTIONS, because they are not the same problem. A draft whose topic still
 * exists can be published, edited and opened in place. An ORPHAN — a draft whose
 * topic was deleted — cannot be published at all: publishDraftHandler resolves
 * the topic first and refuses a dead one. So the orphaned section deliberately
 * offers Copy and Delete and nothing else, rather than a Publish button that
 * would fail on click.
 *
 * The partition and the ordering both come from the server (an `orphan` flag per
 * item, orphans first). Re-sorting here would be a second ordering rule to keep
 * in step with that one.
 */
const DraftsPage = () => {
  const { t, lang } = useI18n();
  const { user, categories, profile } = useAuth();
  const { showToast } = useToast();
  const { setPageTitle } = usePageTitle();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [drafts, setDrafts] = useState([]);
  const [scheduled, setScheduled] = useState([]);
  const [canSchedule, setCanSchedule] = useState(false);
  const [forumTimezone, setForumTimezone] = useState('UTC');
  // ?tab=scheduled deep-links the Scheduled tab (the failure
  // notification's landing); the tab's own visibility rule below still
  // decides whether it may show at all.
  const [activeTab, setActiveTab] = useState(
    () => (searchParams.get('tab') === 'scheduled' ? 'scheduled' : 'drafts')
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  // Progress is tracked per draft, not as one global flag: a single `busyId`
  // would be enough today (one click at a time) but would silently disable the
  // other rows' buttons the moment that stopped being true.
  const [busyId, setBusyId] = useState(null);
  const [deleting, setDeleting] = useState(null);

  useEffect(() => {
    setPageTitle(t('drafts.title', 'Драфты'));
  }, [setPageTitle, t, lang]);

  const loadDrafts = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [draftRows, scheduledFeed] = await Promise.all([
        listMyDrafts(),
        listMyScheduledPosts(),
      ]);
      setDrafts(draftRows);
      setScheduled(scheduledFeed.items);
      setCanSchedule(scheduledFeed.canSchedule);
      setForumTimezone(scheduledFeed.forumTimezone);
    } catch (err) {
      console.error('[DraftsPage] load error:', err);
      // A swallowed failure would render "No drafts yet" — the page would claim
      // the author has saved nothing, which is the opposite of what happened.
      setLoadError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user?.uid) {
      setDrafts([]);
      setScheduled([]);
      setLoading(false);
      return;
    }
    loadDrafts();
  }, [user?.uid, loadDrafts]);

  const { orphans, live } = useMemo(
    () => ({
      orphans: drafts.filter(d => d.orphan),
      live: drafts.filter(d => !d.orphan),
    }),
    [drafts]
  );

  const categoryName = (id) => {
    const cat = categories.find(c => c.id === id);
    if (!cat) return '';
    return resolveField(cat.name || cat.title, lang);
  };

  const handlePublish = async (draft) => {
    setBusyId(draft.id);
    try {
      const result = await publishDraft(draft.id);
      const newPostId = result?.postId || result?.id;
      showToast(t('drafts.published', 'Драфт опубликован'), 'success');
      // Straight to the published post, the same destination the composer uses
      // after publishing: landing on the topic top would hide the result of the
      // thing the user just did.
      navigate(newPostId ? `/topic/${draft.topic_id}?post=${newPostId}` : `/topic/${draft.topic_id}`);
    } catch (err) {
      console.error('[DraftsPage] publish error:', err);
      showToast(err?.message || t('forum.draft_publish_error', 'Ошибка публикации'), 'danger');
      loadDrafts();
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    const id = deleting.id;
    setDeleting(null);
    setBusyId(id);
    try {
      if (deleting.is_scheduled) {
        await deleteScheduledPost(id);
        setScheduled(prev => prev.filter(d => d.id !== id));
        showToast(t('scheduled.deleted_toast', 'Отложенный пост удалён'), 'success');
        return;
      }
      await deleteDraft(id);
      // Removed locally rather than re-read: the server's copy is gone, and
      // re-fetching would only confirm what the delete already established.
      setDrafts(prev => prev.filter(d => d.id !== id));
      showToast(t('drafts.deleted', 'Драфт удалён'), 'success');
    } catch (err) {
      console.error('[DraftsPage] delete error:', err);
      showToast(err?.message || t('common.error', 'Ошибка'), 'danger');
      loadDrafts();
    } finally {
      setBusyId(null);
    }
  };
const handleCopyText = async (draft) => {
    // The RAW stored text, not what the card renders. The preview below runs it
    // through BBCode, so what is on screen is the draft with its tags rendered —
    // copying THAT would paste prose where the markup belongs, and pasting it back
    // into the composer would strip every [b], [hide] and [roll=…]. The editor
    // works in source, so the clipboard has to carry source.
    const text = draft.content || '';
    try {
      await navigator.clipboard.writeText(text);
      showToast(t('drafts.copied', 'Исходный текст скопирован'), 'success');
    } catch (err) {
      console.error('[DraftsPage] copy error:', err);
      // clipboard.writeText needs a secure context and can be refused outright, so
      // the fallback is a selectable prompt rather than a second silent failure.
      showToast(t('drafts.copy_failed', 'Не удалось скопировать. Выделите текст вручную.'), 'danger');
    }
  };

  const renderPreview = (draft) => {
    const content = (draft.content || '').trim();
    if (!content) {
      // An empty draft is legal — the server allows saving a placeholder — so
      // this is a real state, not a missing field.
      return (
        <span className="drafts-row__empty">
          {t('drafts.none_desc', 'Пустой драфт')}
        </span>
      );
    }
    return (
      <div className="drafts-row__preview-inner">
        {/* No authorId: draftPayload does not carry one, and every draft on this
            page is the caller's own by construction (GET /me/drafts), so there is
            nothing for a per-author BBCode branch to resolve. */}
        <BBCode rolls={draft.rolls} authorRole={profile?.role}>{content}</BBCode>
      </div>
    );
  };
const renderDraftCard = (draft, isOrphan) => {
    const busy = busyId === draft.id;
    // One actions block, rendered twice: in the row head on wide screens and
    // under the preview text on mobile (drafts.css shows exactly one copy per
    // breakpoint). Reading order stays title → text → actions on mobile,
    // which is how the row is actually scanned.
    const renderActions = (placement) => (
      <div className={`drafts-row__actions ${placement}`}>
        {isOrphan ? (
          <>
            <button
              type="button"
              className="ui-btn drafts-row__action"
              onClick={() => handleCopyText(draft)}
            >
              <span className="drafts-row__action-icon" aria-hidden="true"><Copy size={14} /></span>
              {t('drafts.copy', 'Скопировать текст')}
            </button>
            <button
              type="button"
              className="ui-btn drafts-row__action"
              onClick={() => setDeleting(draft)}
              disabled={busy}
            >
              <span className="drafts-row__action-icon" aria-hidden="true"><Trash2 size={14} /></span>
              {t('common.delete', 'Удалить')}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="ui-btn drafts-row__action"
              onClick={() => navigate(`/topic/${draft.topic_id}?draft=1&goLast=1`)}
              disabled={busy}
            >
              <span className="drafts-row__action-icon" aria-hidden="true"><FilePen size={14} /></span>
              {t('drafts.edit', 'Редактировать')}
            </button>
            <button
              type="button"
              className="ui-btn drafts-row__action drafts-row__action--publish"
              onClick={() => handlePublish(draft)}
              disabled={busy}
            >
              <span className="drafts-row__action-icon" aria-hidden="true"><Send size={14} /></span>
              {busy ? t('forum.draft_publishing', 'Публикация...') : t('forum.draft_publish', 'Опубликовать')}
            </button>
            <button
              type="button"
              className="ui-btn drafts-row__action"
              onClick={() => setDeleting(draft)}
              disabled={busy}
            >
              <span className="drafts-row__action-icon" aria-hidden="true"><Trash2 size={14} /></span>
              {t('common.delete', 'Удалить')}
            </button>
          </>
        )}
      </div>
    );
    return (
      <article key={draft.id} className="drafts-row">
        <div className="drafts-row__head">
          <div className="drafts-row__main">
            {isOrphan ? (
              <span className="drafts-row__orphan">
                {t('drafts.orphan_badge', 'Тема удалена')}
              </span>
            ) : (
              // `?draft=1` asks TopicPage to open the editor on the draft it
              // loads, so "Edit" lands on the text rather than on a page the user
              // then has to find the draft card on.
              <Link
                to={`/topic/${draft.topic_id}?draft=1&goLast=1`}
                className="drafts-row__title"
              >
                {draft.topic_title || '...'}
              </Link>
            )}
            <div className="drafts-row__meta">
              {draft.moderation_state === 'rejected' && (
                <span className="drafts-row__category" data-draft-rejected="">
                  {t('forum.premoderation.rejected_author', 'Отклонено модератором')}
                  {draft.moderation_reason ? `: ${draft.moderation_reason}` : ''}
                </span>
              )}
              {draft.category_id && (
                <span className="drafts-row__category">
                  {categoryName(draft.category_id)}
                </span>
              )}
              {draft.topic_locked && (
                <span className="drafts-row__warning">{t('scheduled.locked_warning')}</span>
              )}
              {draft.topic_limit_reached && (
                <span className="drafts-row__warning">{t('scheduled.limit_warning')}</span>
              )}
              <Timestamp className="drafts-row__date" date={draft.updated_at || draft.created_at} />
            </div>
          </div>

          {renderActions('drafts-row__actions--head')}
        </div>

        <div className="drafts-row__preview">{renderPreview(draft)}</div>

        {renderActions('drafts-row__actions--footer')}
      </article>
    );
  };

  const handleReschedule = async (post, publishAt) => {
    // Removing the chosen time (the plate's ✕) unschedules the post back
    // to a plain draft — the same verb the topic editor offers. It can
    // bounce when the topic already holds a draft; the server's conflict
    // surfaces as a toast and the list re-reads.
    setBusyId(post.id);
    try {
      const { post: saved, unscheduled } = await updateScheduledPost(post.id, { publishAt });
      if (unscheduled) {
        setScheduled(prev => prev.filter(d => d.id !== post.id));
        loadDrafts();
      } else {
        setScheduled(prev => prev
          .map(d => (d.id === post.id ? { ...d, ...saved } : d))
          .sort((a, b) => String(a.publish_at).localeCompare(String(b.publish_at))));
      }
      showToast(t('scheduled.updated_toast'), 'success');
    } catch (err) {
      console.error('[DraftsPage] reschedule error:', err);
      showToast(err?.message || t('common.error', 'Ошибка'), 'danger');
      loadDrafts();
    } finally {
      setBusyId(null);
    }
  };

  const renderScheduledCard = (post) => {
    const busy = busyId === post.id;
    const flagged = post.scheduled_status === 'stale' || post.scheduled_status === 'failed';
    return (
      <article key={post.id} className="drafts-row drafts-row--scheduled">
        <div className="drafts-row__head">
          <div className="drafts-row__main">
            {post.orphan ? (
              <span className="drafts-row__orphan">{t('scheduled.orphan_badge')}</span>
            ) : (
              <Link
                to={`/topic/${post.topic_id}?scheduled=1&goLast=1`}
                className="drafts-row__title"
              >
                {post.topic_title || '...'}
              </Link>
            )}
            <div className="drafts-row__meta">
              <span className="drafts-row__scheduled-label">
                <CalendarClock size={14} aria-hidden="true" />
                {t('scheduled.scheduled_for', { date: formatScheduledLabel(post.publish_at, forumTimezone) })}
              </span>
              {flagged && (
                <span className="drafts-row__warning" role="alert">
                  {post.scheduled_status === 'stale' ? t('scheduled.stale_badge') : t('scheduled.failed_badge')}
                  {post.scheduled_error ? `: ${t(scheduledReasonKey(post.scheduled_error))}` : ''}
                </span>
              )}
              {post.topic_locked && (
                <span className="drafts-row__warning">{t('scheduled.locked_warning')}</span>
              )}
              {post.topic_limit_reached && (
                <span className="drafts-row__warning">{t('scheduled.limit_warning')}</span>
              )}
              {post.category_id && (
                <span className="drafts-row__category">{categoryName(post.category_id)}</span>
              )}
            </div>
          </div>
          <div className="drafts-row__actions drafts-row__actions--head">
            {post.orphan ? (
              <button
                type="button"
                className="ui-btn drafts-row__action"
                onClick={() => handleCopyText(post)}
              >
                <span className="drafts-row__action-icon" aria-hidden="true"><Copy size={14} /></span>
                {t('drafts.copy', 'Скопировать текст')}
              </button>
            ) : (
              <button
                type="button"
                className="ui-btn drafts-row__action"
                onClick={() => navigate(`/topic/${post.topic_id}?scheduled=1&goLast=1`)}
                disabled={busy}
              >
                <span className="drafts-row__action-icon" aria-hidden="true"><FilePen size={14} /></span>
                {t('drafts.edit', 'Редактировать')}
              </button>
            )}
            <button
              type="button"
              className="ui-btn drafts-row__action"
              onClick={() => setDeleting(post)}
              disabled={busy}
            >
              <span className="drafts-row__action-icon" aria-hidden="true"><Trash2 size={14} /></span>
              {t('common.delete', 'Удалить')}
            </button>
          </div>
        </div>
        <div className="drafts-row__preview">{renderPreview(post)}</div>
        {canSchedule && !post.orphan && (
          <SchedulePostControls
            value={post.publish_at}
            onChange={(publishAt) => handleReschedule(post, publishAt)}
            forumTimezone={forumTimezone}
            t={t}
            disabled={busy}
          />
        )}
      </article>
    );
  };

  const renderSection = (titleKey, descKey, items, isOrphan) => {
    if (items.length === 0) return null;
    return (
      <section className="drafts-section">
        <div className={isOrphan ? 'drafts-section__header drafts-section__header--orphan' : 'drafts-section__header'}>
          <div className="drafts-section__title-row">
            {isOrphan && <AlertTriangle size={16} className="drafts-section__warning" aria-hidden="true" />}
            <h2 className="drafts-section__title">{t(titleKey)}</h2>
            <span className="drafts-section__count">{items.length}</span>
          </div>
          <p className="drafts-section__desc">{t(descKey)}</p>
        </div>
        <div className="drafts-section__list">
          {items.map(d => renderDraftCard(d, isOrphan))}
        </div>
      </section>
    );
  };
return (
    <main className="drafts-page">
      <nav id="topic-breadcrumbs-top" className="drafts-page__breadcrumbs" aria-label="breadcrumb">
        <ForumBreadcrumbs items={[{ label: t('drafts.title', 'Драфты'), active: true }]} />
      </nav>

      <header className="drafts-page__header">
        <h1 className="drafts-page__title">{t('drafts.title', 'Драфты')}</h1>
        <p className="drafts-page__subtitle">
          {t('drafts.subtitle', 'Ответы, которые вы сохранили, но ещё не опубликовали.')}
        </p>
      </header>

      {/* Scheduled tab (concept §1/§4): visible with the permission OR
          while at least one scheduled post exists — a revoked author keeps
          custody of their posts; the tab hides once the list is empty. */}
      <ForumTabs
        tabs={[
          { id: 'drafts', label: t('scheduled.tab_drafts'), badge: drafts.length },
          ...(canSchedule || scheduled.length > 0
            ? [{ id: 'scheduled', label: t('scheduled.tab'), badge: scheduled.length }]
            : []),
        ]}
        activeId={activeTab === 'scheduled' && (canSchedule || scheduled.length > 0) ? 'scheduled' : 'drafts'}
        onChange={setActiveTab}
        className="drafts-page__tabs"
      />

      {loadError ? (
        // `error`, not `message`: the card renders its own copy from the status
        // code and only shows the technical block when it is handed the error
        // object. Passing a bare string would drop the diagnosis the admin needs.
        <ErrorCard error={loadError} onRetry={loadDrafts} />
      ) : loading ? (
        <section className="drafts-loading">
          <ForumSpinner variant="block" labelKey="common.loading" />
        </section>
      ) : activeTab === 'scheduled' && (canSchedule || scheduled.length > 0) ? (
        scheduled.length === 0 ? (
          <ForumEmptyState
            className="drafts-empty"
            icon={CalendarClock}
            title={t('scheduled.empty_title')}
            description={t('scheduled.empty_desc')}
          />
        ) : (
          <>
            {!canSchedule && (
              <div className="ui-notice ui-notice--warning drafts-page__revoked-banner" role="alert">
                {t('scheduled.revoked_banner')}
              </div>
            )}
            <section className="drafts-section">
              <div className="drafts-section__list">
                {scheduled.map(post => renderScheduledCard(post))}
              </div>
            </section>
          </>
        )
      ) : drafts.length === 0 ? (
        <ForumEmptyState
          className="drafts-empty"
          icon={FilePen}
          title={t('drafts.none_title', 'Драфтов пока нет')}
          description={t('drafts.none_desc', 'Всё, что вы сохраните как драфт, собирается здесь до публикации.')}
        />
      ) : (
        <>
          {renderSection('drafts.orphans_title', 'drafts.orphans_desc', orphans, true)}
          {renderSection('drafts.in_progress_title', 'drafts.subtitle', live, false)}
        </>
      )}

      <nav className="drafts-page__footer" aria-label="Drafts">
        <Link to="/" className="drafts-page__back">
          &larr; {t('common.back_to_main', 'На главную')}
        </Link>
      </nav>

      <ConfirmModal
        show={!!deleting}
        onHide={() => setDeleting(null)}
        onConfirm={handleDelete}
        title={deleting?.is_scheduled ? t('scheduled.delete_title') : t('drafts.delete_title', 'Удалить этот драфт?')}
        message={deleting?.is_scheduled ? t('scheduled.delete_message') : t('drafts.delete_message', 'Сохранённый текст будет удалён. Отменить это нельзя.')}
        confirmText={t('common.delete', 'Удалить')}
      />
    </main>
  );
};

export default DraftsPage;


