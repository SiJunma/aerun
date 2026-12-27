import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText, Folder, Save, Shield, UserX, X } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import { useBlacklist } from '../../../../contexts/BlacklistProvider';
import { useToast } from '../../../../contexts/ToastProvider';
import { sendApi } from '../../../../api/pocketbase';
import ForumAuthorAvatar from '../../../common/ForumAuthorAvatar';
import ForumSpinner from '../../../common/ForumSpinner';
import Timestamp from '../../../common/Timestamp';
import UserMultiSelect from '../../../common/UserMultiSelect';
import TopicMultiSelect from '../../../common/TopicMultiSelect';
import { TooltipTrigger } from '../../../common/Tooltip';
import { resolveField } from '../../../../utils/text';

/**
 * ProfileDisplayFiltersCard — one tab of the profile Display category
 * (CONCEPT_Blacklist.md): filter settings, the blacklist, hidden
 * topics or hidden categories, chosen by the `section` prop. This is
 * the ONLY place the
 * filters are managed: forum pages carry no hide/show buttons, the
 * feature is set once and forgotten. Users and topics are picked with
 * the multi-select search (the hide picker's pattern) and land in the
 * saved list on the section's Save button; categories are the full
 * grouped list with a visibility switch per category and per group.
 * Rendered only while the enable_blacklist forum toggle is on.
 */
const ProfileDisplayFiltersCard = ({ section }) => {
  const { t, lang } = useI18n();
  const { user, settings, categories, categoryGroups } = useAuth();
  const blacklist = useBlacklist();
  const { showToast } = useToast();
  const [busyId, setBusyId] = useState(null);

  const enabled = Boolean(user) && settings?.enableBlacklist === true;

  useEffect(() => {
    if (enabled) blacklist?.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  const users = useMemo(
    () => (blacklist?.items || []).filter((i) => i.target_type === 'user'),
    [blacklist?.items],
  );
  const topics = useMemo(
    () => (blacklist?.items || []).filter((i) => i.target_type === 'topic'),
    [blacklist?.items],
  );
  const hiddenCategories = useMemo(
    () => (blacklist?.items || []).filter((i) => i.target_type === 'category'),
    [blacklist?.items],
  );

  // Filter settings are a form, not live switches: the draft is seeded
  // from the saved prefs once they load, edits only mark the card dirty,
  // and the Save button is the one write.
  const savedPrefs = blacklist?.prefs || {};
  const [draftPrefs, setDraftPrefs] = useState(null);
  const [savingPrefs, setSavingPrefs] = useState(false);
  useEffect(() => {
    if (blacklist?.loaded && draftPrefs === null) {
      setDraftPrefs({ ...savedPrefs });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blacklist?.loaded]);
  const prefs = draftPrefs || savedPrefs;
  const prefsDirty = draftPrefs !== null && (
    Boolean(prefs.block_dms !== false) !== Boolean(savedPrefs.block_dms !== false)
    || Boolean(prefs.mute_notifications !== false) !== Boolean(savedPrefs.mute_notifications !== false)
    || (prefs.hidden_topics_in_category || 'stub') !== (savedPrefs.hidden_topics_in_category || 'stub')
  );
  const setPref = (patch) => setDraftPrefs((prev) => ({ ...(prev || savedPrefs), ...patch }));

  const savePrefs = async (e) => {
    e.preventDefault();
    setSavingPrefs(true);
    try {
      const saved = await blacklist.savePrefs({ ...prefs });
      setDraftPrefs({ ...saved });
      showToast(t('blacklist.settings_saved'), 'success');
    } catch (err) {
      showToast(err?.message || t('blacklist.error'), 'danger');
    } finally {
      setSavingPrefs(false);
    }
  };

  const run = async (id, action, successKey) => {
    setBusyId(id);
    try {
      await action();
      showToast(t(successKey), 'success');
    } catch (err) {
      showToast(err?.message || t('blacklist.error'), 'danger');
    } finally {
      setBusyId(null);
    }
  };

  // Picking a user/topic saves it to the server at once and it lands
  // in the list below — no extra Save button for a one-click pick.
  // A refused pick (staff, deleted) stays as a chip so the member
  // sees exactly what did not land, and can drop it with its cross.
  const [pickedUsers, setPickedUsers] = useState([]);
  const [pickedTopics, setPickedTopics] = useState([]);
  const [savingPicks, setSavingPicks] = useState(null);

  const savePicks = async (kind, picked, setPicked) => {
    if (picked.length === 0 || savingPicks) return;
    setSavingPicks(kind);
    const failed = [];
    let firstError = null;
    for (const entry of picked) {
      try {
        // Sequential on purpose: each add refreshes the provider state,
        // and a parallel burst would race those refreshes.
        await blacklist.add(kind, entry.id);
      } catch (err) {
        failed.push(entry);
        firstError = firstError || err;
      }
    }
    setPicked(failed);
    setSavingPicks(null);
    if (failed.length === 0) {
      showToast(t('blacklist.add_success'), 'success');
    } else {
      showToast(firstError?.message || t('blacklist.error'), 'danger');
    }
  };

  const handlePickedUsers = (next) => {
    setPickedUsers(next);
    if (next.length > pickedUsers.length) savePicks('user', next, setPickedUsers);
  };
  const handlePickedTopics = (next) => {
    setPickedTopics(next);
    if (next.length > pickedTopics.length) savePicks('topic', next, setPickedTopics);
  };

  const searchUsers = async (query) => {
    const res = await sendApi(`/api/aerun/users/search?q=${encodeURIComponent(query)}`);
    const blockedIds = new Set(users.map((i) => i.target_id));
    return (res?.items || []).filter((u) => u.id !== user?.uid && !blockedIds.has(u.id));
  };

  // Categories: the full grouped list, a visibility switch per
  // category and per group (on = shown on the index, off = hidden).
  // Draft state + Save, like every other form here.
  const savedHiddenIds = useMemo(
    () => new Set(hiddenCategories.map((i) => i.target_id)),
    [hiddenCategories],
  );
  const [draftHiddenIds, setDraftHiddenIds] = useState(null);
  const [savingCategories, setSavingCategories] = useState(false);
  useEffect(() => {
    if (blacklist?.loaded && draftHiddenIds === null) {
      setDraftHiddenIds(new Set(savedHiddenIds));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blacklist?.loaded]);
  const hiddenIds = draftHiddenIds || savedHiddenIds;
  const categoriesDirty = draftHiddenIds !== null && (
    draftHiddenIds.size !== savedHiddenIds.size
    || [...draftHiddenIds].some((id) => !savedHiddenIds.has(id))
  );

  const setCategoryVisible = (id, visible) => {
    setDraftHiddenIds((prev) => {
      const next = new Set(prev || savedHiddenIds);
      if (visible) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const setGroupVisible = (cats, visible) => {
    setDraftHiddenIds((prev) => {
      const next = new Set(prev || savedHiddenIds);
      for (const cat of cats) {
        if (visible) next.delete(cat.id);
        else next.add(cat.id);
      }
      return next;
    });
  };

  const saveCategories = async () => {
    if (!categoriesDirty || savingCategories) return;
    setSavingCategories(true);
    try {
      for (const id of draftHiddenIds) {
        if (!savedHiddenIds.has(id)) {
          await blacklist.add('category', id);
        }
      }
      for (const id of savedHiddenIds) {
        if (!draftHiddenIds.has(id)) {
          await blacklist.remove('category', id);
        }
      }
      setDraftHiddenIds(null);
      showToast(t('blacklist.settings_saved'), 'success');
    } catch (err) {
      showToast(err?.message || t('blacklist.error'), 'danger');
    } finally {
      setSavingCategories(false);
    }
  };

  const groupedCategories = useMemo(() => {
    const all = Array.isArray(categories) ? categories : [];
    const groups = Array.isArray(categoryGroups) ? categoryGroups : [];
    const sections = groups
      .map((group) => ({
        id: group.id,
        title: resolveField(group.title, lang),
        cats: all.filter((c) => c.group_id === group.id),
      }))
      .filter((section) => section.cats.length > 0);
    const ungrouped = all.filter(
      (c) => !c.group_id || !groups.some((g) => g.id === c.group_id),
    );
    if (ungrouped.length > 0) {
      sections.push({ id: 'ungrouped', title: t('forum.uncategorized'), cats: ungrouped });
    }
    return sections;
  }, [categories, categoryGroups, lang, t]);

  if (!enabled) return null;

  if (!blacklist?.loaded) {
    return (
      <section className="ui-card profile-card">
        <div className="ui-card__body">
          <ForumSpinner variant="block" labelKey="blacklist.loading" />
        </div>
      </section>
    );
  }

  const saveButton = (onClick, disabled, busy) => (
    <div className="ui-actions">
      <button type="button" className="ui-btn ui-btn--primary" disabled={disabled} onClick={onClick}>
        {busy ? (
          <>
            <ForumSpinner size="sm" />
            <span>{t('common.loading')}</span>
          </>
        ) : (
          <>
            <Save size={16} aria-hidden="true" />
            <span>{t('common.save')}</span>
          </>
        )}
      </button>
    </div>
  );

  return (
    <>
      {section === 'settings' && (
      <section className="ui-card profile-card">
        <header className="ui-card__header profile-card__header">
          <h2 className="ui-card__title">
            <Shield size={18} aria-hidden="true" /> {t('blacklist.section_settings')}
          </h2>
          {prefsDirty && <span className="profile-dirty-badge">{t('profile.unsaved_changes')}</span>}
        </header>
        <div className="ui-card__body">
          <form className="ui-form" onSubmit={savePrefs}>
            <p className="ui-form__hint">{t('blacklist.subtitle')}</p>
            <div className="ui-stack ui-stack--switch">
              <label className="ui-switch" htmlFor="blacklist-block-dms">
                <input
                  id="blacklist-block-dms"
                  type="checkbox"
                  className="ui-switch__input"
                  checked={prefs.block_dms !== false}
                  disabled={savingPrefs}
                  onChange={(e) => setPref({ block_dms: e.target.checked })}
                />
                <span>{t('blacklist.settings_block_dms')}</span>
              </label>
              <div className="ui-form__hint">{t('blacklist.settings_block_dms_help')}</div>
              <label className="ui-switch" htmlFor="blacklist-mute-notifications">
                <input
                  id="blacklist-mute-notifications"
                  type="checkbox"
                  className="ui-switch__input"
                  checked={prefs.mute_notifications !== false}
                  disabled={savingPrefs}
                  onChange={(e) => setPref({ mute_notifications: e.target.checked })}
                />
                <span>{t('blacklist.settings_mute_notifications')}</span>
              </label>
              <div className="ui-form__hint">{t('blacklist.settings_mute_notifications_help')}</div>
            </div>

            <hr className="profile-divider" />
            <div className="ui-form__group">
              <span className="ui-form__label">{t('blacklist.settings_hidden_topics_mode')}</span>
              <div className="ui-stack ui-stack--switch">
                <label className="ui-radio" htmlFor="blacklist-topics-stub">
                  <input
                    id="blacklist-topics-stub"
                    type="radio"
                    name="blacklist-topics-mode"
                    className="ui-radio__input"
                    checked={prefs.hidden_topics_in_category !== 'exclude'}
                    disabled={savingPrefs}
                    onChange={() => setPref({ hidden_topics_in_category: 'stub' })}
                  />
                  <span>{t('blacklist.settings_hidden_topics_stub')}</span>
                </label>
                <label className="ui-radio" htmlFor="blacklist-topics-exclude">
                  <input
                    id="blacklist-topics-exclude"
                    type="radio"
                    name="blacklist-topics-mode"
                    className="ui-radio__input"
                    checked={prefs.hidden_topics_in_category === 'exclude'}
                    disabled={savingPrefs}
                    onChange={() => setPref({ hidden_topics_in_category: 'exclude' })}
                  />
                  <span>{t('blacklist.settings_hidden_topics_exclude')}</span>
                </label>
              </div>
            </div>

            <div className="ui-actions">
              <button type="submit" className="ui-btn ui-btn--primary" disabled={savingPrefs || !prefsDirty}>
                {savingPrefs ? (
                  <>
                    <ForumSpinner size="sm" />
                    <span>{t('common.loading')}</span>
                  </>
                ) : (
                  <>
                    <Save size={16} aria-hidden="true" />
                    <span>{t('common.save')}</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </section>
      )}

      {section === 'users' && (
      <section className="ui-card profile-card">
        <header className="ui-card__header profile-card__header">
          <h2 className="ui-card__title">
            <UserX size={18} aria-hidden="true" /> {t('blacklist.section_users')} ({users.length})
          </h2>
        </header>
        <div className="ui-card__body ui-form">
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="blacklist-pick-users">
              {t('blacklist.pick_users_label')}
            </label>
            <UserMultiSelect
              selectedUsers={pickedUsers}
              onChange={handlePickedUsers}
              placeholder={t('blacklist.pick_users_placeholder')}
              inputId="blacklist-pick-users"
              disabled={savingPicks !== null}
              searchUsers={searchUsers}
              t={t}
            />
          </div>

          <div className="blacklist-effects-note">
            <span className="ui-muted">{t('blacklist.effects')}</span>
            <Link
              to={`/profile/${user?.uid}?mode=edit&tab=filter-settings`}
              className="ui-btn ui-btn--ghost ui-btn--sm"
            >
              <Shield size={16} aria-hidden="true" /> {t('blacklist.open_filter_settings')}
            </Link>
          </div>

          <h3 className="blacklist-list-heading">{t('blacklist.list_users_heading')}</h3>
          {users.length === 0 ? (
            <p className="ui-muted blacklist-empty">{t('blacklist.empty_users')}</p>
          ) : (
            <ul className="blacklist-list">
              {users.map((item) => (
                <li key={item.id} className="blacklist-row">
                  <div className="blacklist-row__main">
                    <ForumAuthorAvatar
                      userId={item.target_id}
                      fallbackName={item.nickname || ''}
                      initialAvatar={item.avatar_url || ''}
                      size={36}
                    />
                    <div className="blacklist-row__text">
                      <span className="blacklist-row__title">
                        {item.nickname
                          ? <Link to={`/profile/${item.target_id}`}>{item.nickname}</Link>
                          : t('common.deleted_user')}
                        <span className="ui-muted">
                          {' · '}{t('blacklist.added_on', { date: '' })} <Timestamp date={item.created} />
                        </span>
                      </span>
                      {item.reason && (
                        <span className="ui-muted">{t('blacklist.note_label')}: {item.reason}</span>
                      )}
                    </div>
                  </div>
                  <TooltipTrigger content={t('blacklist.remove_from_list')}>
                    <button
                      type="button"
                      className="ui-btn ui-btn--ghost ui-btn--icon"
                      disabled={busyId !== null}
                      aria-label={t('blacklist.remove_from_list')}
                      onClick={() => run(item.id, () => blacklist.remove('user', item.target_id), 'blacklist.remove_success')}
                    >
                      <X size={16} aria-hidden="true" />
                    </button>
                  </TooltipTrigger>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      )}

      {section === 'topics' && (
      <section className="ui-card profile-card">
        <header className="ui-card__header profile-card__header">
          <h2 className="ui-card__title">
            <FileText size={18} aria-hidden="true" /> {t('blacklist.section_topics')} ({topics.length})
          </h2>
        </header>
        <div className="ui-card__body ui-form">
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="blacklist-pick-topics">
              {t('blacklist.pick_topics_label')}
            </label>
            <TopicMultiSelect
              selectedTopics={pickedTopics}
              onChange={handlePickedTopics}
              excludeIds={topics.map((i) => i.target_id)}
              placeholder={t('blacklist.pick_topics_placeholder')}
              inputId="blacklist-pick-topics"
              disabled={savingPicks !== null}
              lang={lang}
              t={t}
            />
          </div>

          <h3 className="blacklist-list-heading">{t('blacklist.list_topics_heading')}</h3>
          {topics.length === 0 ? (
            <p className="ui-muted blacklist-empty">{t('blacklist.empty_topics')}</p>
          ) : (
            <ul className="blacklist-list">
              {topics.map((item) => (
                <li key={item.id} className="blacklist-row">
                  <div className="blacklist-row__main">
                    <div className="blacklist-row__text">
                      <span className="blacklist-row__title">
                        {item.title
                          ? <Link to={`/topic/${item.target_id}`}>{item.title}</Link>
                          : t('blacklist.unavailable_topic')}
                        {resolveField(item.category_title, lang) && (
                          <span className="ui-chip blacklist-category-chip">
                            {resolveField(item.category_title, lang)}
                          </span>
                        )}
                      </span>
                      {item.author_nickname && (
                        <span className="ui-muted">
                          {t('blacklist.author_label')}: {item.author_nickname}
                        </span>
                      )}
                    </div>
                  </div>
                  <TooltipTrigger content={t('blacklist.remove_from_list')}>
                    <button
                      type="button"
                      className="ui-btn ui-btn--ghost ui-btn--icon"
                      disabled={busyId !== null}
                      aria-label={t('blacklist.remove_from_list')}
                      onClick={() => run(item.id, () => blacklist.remove('topic', item.target_id), 'blacklist.unhide_success')}
                    >
                      <X size={16} aria-hidden="true" />
                    </button>
                  </TooltipTrigger>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      )}

      {section === 'categories' && (
      <section className="ui-card profile-card">
        <header className="ui-card__header profile-card__header">
          <h2 className="ui-card__title">
            <Folder size={18} aria-hidden="true" /> {t('blacklist.section_categories')} ({hiddenIds.size})
          </h2>
          {categoriesDirty && (
            <span className="profile-dirty-badge">{t('profile.unsaved_changes')}</span>
          )}
        </header>
        <div className="ui-card__body ui-form">
          <p className="ui-form__hint">{t('blacklist.categories_hint')}</p>
          {groupedCategories.length === 0 ? (
            <p className="ui-muted blacklist-empty">{t('blacklist.empty_categories')}</p>
          ) : (
            groupedCategories.map((section) => {
              const allVisible = section.cats.every((c) => !hiddenIds.has(c.id));
              const hiddenCount = section.cats.filter((c) => hiddenIds.has(c.id)).length;
              return (
                <div key={section.id} className="blacklist-category-group">
                  <div className="blacklist-category-group__header">
                    <label className="ui-switch ui-switch--sm" htmlFor={`blacklist-group-${section.id}`}>
                      <input
                        id={`blacklist-group-${section.id}`}
                        type="checkbox"
                        className="ui-switch__input"
                        checked={allVisible}
                        disabled={savingCategories}
                        onChange={(e) => setGroupVisible(section.cats, e.target.checked)}
                      />
                      <span>{section.title}</span>
                    </label>
                    {hiddenCount > 0 && (
                      <span className="ui-muted">
                        {t('blacklist.categories_hidden_count', { count: hiddenCount })}
                      </span>
                    )}
                  </div>
                  <ul className="blacklist-list blacklist-category-list">
                    {section.cats.map((cat) => (
                      <li key={cat.id} className="blacklist-row blacklist-category-row">
                        <span className="blacklist-row__title">
                          <Link to={`/category/${cat.id}`}>{resolveField(cat.title, lang)}</Link>
                        </span>
                        <label className="ui-switch ui-switch--sm" htmlFor={`blacklist-category-${cat.id}`}>
                          <input
                            id={`blacklist-category-${cat.id}`}
                            type="checkbox"
                            className="ui-switch__input"
                            checked={!hiddenIds.has(cat.id)}
                            disabled={savingCategories}
                            aria-label={resolveField(cat.title, lang)}
                            onChange={(e) => setCategoryVisible(cat.id, e.target.checked)}
                          />
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })
          )}
          {saveButton(saveCategories, !categoriesDirty || savingCategories, savingCategories)}
        </div>
      </section>
      )}
    </>
  );
};

export default ProfileDisplayFiltersCard;
