import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { User, X } from 'lucide-react';
import { useI18n } from '../contexts/I18nProvider';
import { useAuth } from '../contexts/AuthProvider';
import { subscribeToCharacters } from '../api/character';
import { createTopic } from '../api/forum';
import RichEditor from '../components/common/RichEditor';
import ForumBreadcrumbs from '../components/common/ForumBreadcrumbs';

import { createInFlight } from '../utils/inflight';
import { useToast } from '../contexts/ToastProvider';
import { usePageTitle } from '../contexts/TitleProvider';
import { makeStorageKey } from '../utils/storageScope';
import { resolveField } from '../utils/text';
import MaskPicker from '../components/topic/MaskPicker';
import TopicExtendedSettingsSpoilers from '../components/topic/TopicExtendedSettingsSpoilers';
import Button from '../components/common/Button';
import ConfirmModal from '../components/common/ConfirmModal';

const LIMITS = {
  title: 100,
  description: 200,
};

const DRAFT_KEY = 'topicDraft';

const TopicFormPage = () => {
  const { categoryId } = useParams();
  const navigate = useNavigate();
  const { t, lang } = useI18n();
  const { profile, user, markTopicRead, scheduleForumStateRefresh, hasPermission, PERMISSIONS, settings, categories, setLastSelectedMask } = useAuth();
  const { showToast } = useToast();
  const { setPageTitle } = usePageTitle();

  useEffect(() => {
    setPageTitle(t('forum.create_topic', 'Create Topic'));
  }, [setPageTitle, t, lang]);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [content, setContent] = useState('');
  const [selectedCharacterId, setSelectedCharacterId] = useState('');
  const [characters, setCharacters] = useState([]);
  const [category, setCategory] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [titleTouched, setTitleTouched] = useState(false);
  const submitInFlightRef = useRef(null);
  if (submitInFlightRef.current === null) {
    submitInFlightRef.current = createInFlight();
  }
  const [draftLoaded, setDraftLoaded] = useState(false);
  // The extended-settings spoilers (Display / Special) — the same panel
  // the opening-post editor mounts. Its values live in the panel itself
  // and are collected through this ref at submit time via
  // collectSettings(); the page only keeps the draft-driven initial
  // values (pinFirstPost / requirePostApproval) that seed it.
  const spoilersRef = useRef(null);
  const [pinFirstPost, setPinFirstPost] = useState(false);
  // Premoderation (§1): the author's own "replies need approval" choice at
  // topic creation. Stored on the topic; gated on the master toggle by the
  // server, and shown only when the feature exists so the form stays clean
  // while it is off.
  const [requirePostApproval, setRequirePostApproval] = useState(false);
  // Premoderation (§4): when the server borns the opening post pending,
  // the form holds the navigation open behind this notice instead of
  // silently landing on a topic nobody else can see yet.
  const [pendingTopicId, setPendingTopicId] = useState(null);
  const [guestNickname, setGuestNickname] = useState(() => {
    try {
      return localStorage.getItem(makeStorageKey('guest_nickname', 'guest')) || '';
    } catch {
      return '';
    }
  });

  useEffect(() => {
    if (!guestNickname) return;
    try {
      localStorage.setItem(makeStorageKey('guest_nickname', 'guest'), guestNickname);
    } catch {
      // localStorage may be unavailable in private mode; degrade gracefully.
    }
  }, [guestNickname]);

  useEffect(() => {
    if (profile?.last_selected_character_id !== undefined && selectedCharacterId === '') {
      setSelectedCharacterId(profile.last_selected_character_id || '');
    }
    if (settings?.enableCharacters === false) {
      setSelectedCharacterId('');
      if (user) setLastSelectedMask('');
    }
  }, [profile, settings, selectedCharacterId, user, setLastSelectedMask]);

  useEffect(() => {
    let mounted = true;
    let characterUnsub = () => {};

    (async () => {
      try {
        const cat = categories?.find(c => c.id === categoryId);
        if (mounted) setCategory(cat || null);
      } catch {
        if (mounted) setCategory(null);
      }

      const canUseMasks = settings?.enableCharacters !== false && hasPermission(PERMISSIONS.USE_MASKS, { category });
      if (user && canUseMasks) {
        characterUnsub = subscribeToCharacters(user.uid, (charList) => {
          if (mounted) setCharacters(charList || []);
        });
      } else if (mounted) {
        setCharacters([]);
      }

      const draftKey = user
        ? makeStorageKey(DRAFT_KEY, categoryId)
        : `${DRAFT_KEY}_guest`;
      try {
        const raw = localStorage.getItem(draftKey);
        if (raw) {
          const draft = JSON.parse(raw);
          if (mounted) {
            if (draft.title) setTitle(draft.title);
            if (draft.description) setDescription(draft.description);
            if (draft.content) setContent(draft.content);
            if (draft.characterId) setSelectedCharacterId(draft.characterId);
            if (draft.pinFirstPost) setPinFirstPost(draft.pinFirstPost);
            if (draft.requirePostApproval) setRequirePostApproval(draft.requirePostApproval);
            if (!user && draft.guestNickname) setGuestNickname(draft.guestNickname);
            setDraftLoaded(true);
          }
        } else if (mounted) {
          setDraftLoaded(true);
        }
      } catch {
        if (mounted) setDraftLoaded(true);
      }
    })();

    return () => {
      mounted = false;
      characterUnsub();
    };
  }, [categoryId, user, settings, hasPermission, PERMISSIONS, category, categories]);

  useEffect(() => {
    if (!draftLoaded) return;
    const draftKey = user
      ? makeStorageKey(DRAFT_KEY, categoryId)
      : `${DRAFT_KEY}_guest`;
    const draft = {
      title,
      description,
      content,
      characterId: selectedCharacterId,
      pinFirstPost,
      requirePostApproval,
      guestNickname: user ? undefined : guestNickname,
      updatedAt: Date.now(),
    };
    try {
      localStorage.setItem(draftKey, JSON.stringify(draft));
    } catch {
      // Ignore quota/private-mode errors
    }
  }, [title, description, content, selectedCharacterId, pinFirstPost, requirePostApproval, guestNickname, draftLoaded, user, categoryId]);

  const canUseMasks = user && hasPermission(PERMISSIONS.USE_MASKS, { category }) && settings?.enableCharacters !== false;

  // The spoilers' edit rights, mirrored client-side from the SAME rules
  // the server enforces (canEditTopicSpecialSettings / display gate):
  // staff always; a member only with edit_self_topic in this category;
  // the Special section additionally needs the category's
  // show_special_settings flag. The panel itself re-derives the same
  // from its props — these flags only decide whether the panel renders
  // at all (a guest who may not set anything sees no settings, exactly
  // as before) and seed its initial topic values. Declared BEFORE
  // handleSubmit: its dependency array reads canEditSpecialAtCreate.
  const isStaffAuthor = Boolean(
    profile?.role === 'root' ||
    profile?.role === 'admin' ||
    profile?.role === 'moderator' ||
    hasPermission(PERMISSIONS.EDIT_OTHERS_TOPICS, { category }) ||
    hasPermission(PERMISSIONS.MODERATE_CONTENT, { category })
  );
  const canEditDisplayAtCreate = Boolean(
    user && (isStaffAuthor || hasPermission(PERMISSIONS.EDIT_SELF_TOPIC, { category }))
  );
  const canEditSpecialAtCreate = Boolean(
    canEditDisplayAtCreate && (isStaffAuthor || Boolean(category?.show_special_settings))
  );
  // Prospective-topic seed for the panel: the initial values it collects
  // from (draft-restored pin/approval included). `id` is the create
  // sentinel — the panel's reset effect keys on topic.id, and a stable
  // synthetic id keeps it from resetting on every render.
  const prospectiveTopic = {
    id: '__new_topic__',
    author_id: user?.uid || '',
    first_post_pinned: pinFirstPost,
    require_post_approval: requirePostApproval,
    show_edited_note: true,
    ...(canEditSpecialAtCreate ? { can_edit_special_settings: true } : {}),
  };

  // The max-chars cap falls back to 15000 when unset and is disabled
  // entirely when <= 0 — maxLength={0} would silently block all keyboard
  // input in the editors. Same shape as TopicPage: the forum setting
  // maxCharsPerPost (0 = unlimited) decides, not a hardcoded cap.
  const MAX_CHARS = settings?.maxCharsPerPost ?? 15000;
  const computedMaxChars = MAX_CHARS > 0 ? MAX_CHARS : undefined;

  const handleSubmit = useCallback(async (e) => {
    e.preventDefault();
    setTitleTouched(true);
    if (submitting) return;
    if (!submitInFlightRef.current.begin()) return;

    if (!title.trim()) {
      submitInFlightRef.current.end();
      return;
    }
    if (!content.trim()) {
      submitInFlightRef.current.end();
      return;
    }
    if (!user && !guestNickname.trim()) {
      submitInFlightRef.current.end();
      return;
    }

    // Extended settings from the spoilers. Collected BEFORE the
    // in-flight latch so a bounds error (min > max) shows the panel's
    // own message without burning the submit. `display`/`special` are
    // null when the caller may not set them (guests, members without
    // edit_self_topic, categories without show_special_settings) — the
    // keys then stay ABSENT from the request and the server applies its
    // create-time defaults, which is exactly the permission contract.
    const collected = spoilersRef.current?.collectSettings?.();
    if (collected?.error) {
      submitInFlightRef.current.end();
      showToast(t(`forum.${collected.error}`), 'danger');
      return;
    }

    setSubmitting(true);
    try {
      const selectedChar = characters.find(c => c.id === selectedCharacterId);
      const topicData = {
        category_id: categoryId,
        title: title.trim(),
        description: description.trim(),
        pin_first_post: pinFirstPost,
        character_id: selectedCharacterId || '',
        guest_nickname: guestNickname || '',
        ...(collected?.display || {}),
        ...(collected?.special || {}),
      };
      // require_post_approval is a SPECIAL-group setting: in the panel
      // branch it arrives (only on a real flip) via collected.special
      // above; in the plain-checkbox branch (no display rights) the
      // checkbox value is sent ONLY when the caller holds the special
      // right — otherwise the key stays absent and the server applies
      // the create default, matching its special gate exactly.
      if (collected === undefined && canEditSpecialAtCreate) {
        topicData.require_post_approval = Boolean(requirePostApproval);
      }
      const firstPostData = {
        content,
        author_id: user?.uid || '',
        character_title: selectedChar?.title || '',
        guest_nickname: guestNickname || '',
      };

      const newTopic = await createTopic(topicData, firstPostData);
      const newTopicId = newTopic.id;
      if (!newTopicId) {
        throw new Error('The topic was created but the server did not return its id.');
      }
      scheduleForumStateRefresh(0);
      localStorage.removeItem(user
        ? makeStorageKey(DRAFT_KEY, categoryId)
        : `${DRAFT_KEY}_guest`);
      await markTopicRead(newTopicId);
      // Premoderation: a pending opener hides the whole topic from public
      // lists — say so before the hop, and let the author open it
      // deliberately (they can see it: author arm of the visibility rule).
      if (newTopic?.post?.moderation_state === 'pending') {
        setPendingTopicId(newTopicId);
        return;
      }
      navigate(`/topic/${newTopicId}`);

    } catch (err) {
      console.error(err);
      if (err?.code === 'missing_topic_id') {
        showToast(t('topic_form.topic_created_but_lost'), 'warning');
        return;
      }
      showToast(err?.message || t('topic_form.create_error'), 'danger');
    } finally {
      // The latch is released here, not only on the validation exits above:
      // without this, one failed createTopic() would leave it busy and
      // silently block every later submit (begin() would keep returning false).
      submitInFlightRef.current.end();
      setSubmitting(false);
    }
  }, [title, description, content, selectedCharacterId, pinFirstPost, requirePostApproval, guestNickname, submitting, user, characters, categoryId, navigate, showToast, t, markTopicRead, scheduleForumStateRefresh, canEditSpecialAtCreate]);

  if (!category) {
    return (
      <div className="topic-form-loading">
        <div className="spinner" role="status" aria-label="Loading..." />
      </div>
    );
  }

  if (!hasPermission(PERMISSIONS.CREATE_TOPIC, { category })) {
    return (
      <div className="topic-form-access-denied">
        <h3 className="topic-form-access-denied__title">{t('topic_form.access_denied')}</h3>
        <p className="topic-form-access-denied__text">{t('topic_form.no_permission_desc')}</p>
        <Button
          type="button"
          variant="danger"
          onClick={() => navigate('/')}
        >
          {t('topic_form.go_home')}
        </Button>
      </div>
    );
  }

  return (
    <div className="topic-form-page">
      {/* Same landmark as every other top-breadcrumbs surface (CategoryPage,
          TopicHeader): the id carries the bottom spacing — without the
          wrapper the crumbs sat flush against the form card. */}
      <nav id="topic-breadcrumbs-top" aria-label="breadcrumb">
        <ForumBreadcrumbs
          items={[
            { label: category ? resolveField(category.title, lang) : '', to: `/category/${categoryId}` },
            { label: t('forum.create_topic'), active: true }
          ]}
        />
      </nav>
      <section className="topic-form-card">
        <header className="topic-form-header">
          <h2 className="topic-form-title">{t('forum.create_topic')}</h2>
        </header>
        <form className="topic-form" onSubmit={handleSubmit} noValidate>
          <div className="topic-form-field">
            <label className="topic-form-label" htmlFor="topicTitle">
              {t('forum.topic_title')} <span className="topic-form-required">*</span>
            </label>
            <input
              type="text"
              id="topicTitle"
              className="topic-form-input"
              placeholder={t('topic_form.title_placeholder')}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => setTitleTouched(true)}
              maxLength={LIMITS.title}
              required
              aria-invalid={!title && titleTouched}
            />
            {!title && titleTouched && (
              <div className="topic-form-feedback topic-form-feedback--error">
                {t('topic_form.title_required')}
              </div>
            )}
          </div>

          <div className="topic-form-field">
            <label className="topic-form-label" htmlFor="topicDescription">
              {t('forum.short_description')}
            </label>
            <input
              type="text"
              id="topicDescription"
              className="topic-form-input"
              placeholder={t('topic_form.description_placeholder')}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={LIMITS.description}
            />
          </div>

          {canUseMasks && (
            <div className="topic-form-field">
              <label className="topic-form-label" id="maskPickerLabel" htmlFor="maskPickerToggle">
                {t('forum.post_as')}
              </label>
              <MaskPicker
                id="maskPickerToggle"
                ariaLabelledBy="maskPickerLabel"
                value={selectedCharacterId}
                onChange={(charId) => {
                  const char = characters.find(c => c.id === charId);
                  setSelectedCharacterId(charId);
                  if (user && char) setLastSelectedMask(char.id);
                }}
                characters={characters}
                profile={profile}
                user={user}
                setLastSelectedMask={setLastSelectedMask}
                t={t}
                aria-labelledby="maskPickerLabel"
              />
            </div>
          )}

          {!user && (
            <div className="topic-form-field">
              <label className="topic-form-label" htmlFor="guestNickname">
                {t('topic_form.nickname_label')} <span className="topic-form-required">*</span>
              </label>
              <input
                type="text"
                id="guestNickname"
                className="topic-form-input topic-form-input--auto"
                placeholder={t('topic_form.nickname_placeholder')}
                value={guestNickname}
                onChange={(e) => setGuestNickname(e.target.value)}
                required
              />
            </div>
          )}

          <div className="topic-form-field">
            <label className="topic-form-label" htmlFor="topicContent">
              {t('topic_form.content_label')}
            </label>
            <RichEditor
              id="topicContent"
              placeholder={t('topic_form.content_placeholder')}
              rows={6}
              minHeight="210px"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              maxLength={computedMaxChars}
              disabled={submitting}
              showDice={settings?.enableDice !== false && hasPermission(PERMISSIONS.USE_DICE, { category })}
              isEdit={false}
              onSubmit={() => handleSubmit({ preventDefault: () => {} })}
            />
          </div>

          {canEditDisplayAtCreate ? (
            // Full extended settings — the same Display/Special spoilers
            // the opening-post editor mounts after creation. The panel
            // seeds from prospectiveTopic (draft-restored pin/approval)
            // and owns the rest; its collectSettings() is read at submit
            // above. Members who may not edit settings (and guests) see
            // the plain checkboxes below — the pre-spoiler form, unchanged.
            <TopicExtendedSettingsSpoilers
              key={draftLoaded ? 'draft-ready' : 'draft-pending'}
              ref={spoilersRef}
              topic={prospectiveTopic}
              category={category}
              user={user}
              profile={profile}
              settings={settings}
              hasPermission={hasPermission}
              PERMISSIONS={PERMISSIONS}
              isCreate
              t={t}
            />
          ) : (
            <>
              <div className="topic-form-field topic-form-field--checkbox">
                <input
                  type="checkbox"
                  id="pinFirstPost"
                  className="ui-form__check topic-select-input"
                  checked={pinFirstPost}
                  onChange={(e) => setPinFirstPost(e.target.checked)}
                />
                <label htmlFor="pinFirstPost">
                  {t('forum.pin_first_post')}
                </label>
              </div>

              {/* Premoderation is a SPECIAL-group setting: the plain
                  fallback keeps its checkbox only for special-right
                  holders, mirroring the server gate (guests and members
                  without the special right simply never send the key). */}
              {settings?.enablePostPremoderation && canEditSpecialAtCreate && (
                <div className="topic-form-field topic-form-field--checkbox">
                  <input
                    type="checkbox"
                    id="requirePostApproval"
                    className="ui-form__check topic-select-input"
                    checked={requirePostApproval}
                    onChange={(e) => setRequirePostApproval(e.target.checked)}
                  />
                  <label htmlFor="requirePostApproval">
                    {t('forum.require_post_approval')}
                  </label>
                </div>
              )}
            </>
          )}

          <div className="topic-form-actions">
            <Button
              type="button"
              variant="secondary"
              disabled={submitting}
              onClick={() => navigate(`/category/${categoryId}`)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={submitting}
            >
              {submitting ? 'Creating...' : t('forum.create_topic')}
            </Button>
          </div>
        </form>
      </section>
      <ConfirmModal
        show={Boolean(pendingTopicId)}
        onHide={() => setPendingTopicId(null)}
        onConfirm={() => {
          const targetId = pendingTopicId;
          setPendingTopicId(null);
          if (targetId) navigate(`/topic/${targetId}`);
        }}
        title={t('forum.premoderation.submitted_title')}
        message={t('forum.premoderation.submitted_message')}
        confirmText={t('forum.go_to_post') || 'Go to topic'}
        cancelText={t?.('common.got_it') || 'Got it'}
      />
    </div>
  );
};

export default TopicFormPage;
