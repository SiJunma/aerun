import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Ban, EyeOff, Folder, MessageSquare, Shield, UserX, X } from 'lucide-react';
import { useI18n } from '../contexts/I18nProvider';
import { useAuth } from '../contexts/AuthProvider';
import { useBlacklist } from '../contexts/BlacklistProvider';
import { useToast } from '../contexts/ToastProvider';
import { usePageTitle } from '../contexts/TitleProvider';
import { fetchMembers } from '../api/auth-resources';
import ForumAuthorAvatar from '../components/common/ForumAuthorAvatar';
import ForumBreadcrumbs from '../components/common/ForumBreadcrumbs';
import ForumEmptyState from '../components/common/ForumEmptyState';
import ForumSpinner from '../components/common/ForumSpinner';
import Timestamp from '../components/common/Timestamp';
import { resolveField } from '../utils/text';

/**
 * BlacklistPage — management surface for personal filters
 * (CONCEPT_Blacklist.md §3.8): blocked members, hidden topics,
 * hidden categories, and the member's own filter switches.
 * Rendered only while the enable_blacklist forum toggle is on;
 * with it off the route shows the disabled note and nothing else.
 */
const BlacklistPage = () => {
  const { t, lang } = useI18n();
  const { user, settings } = useAuth();
  const blacklist = useBlacklist();
  const { showToast } = useToast();
  const { setPageTitle } = usePageTitle();
  const [tab, setTab] = useState('users');
  const [busyId, setBusyId] = useState(null);
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [note, setNote] = useState('');
  const searchTokenRef = useRef(0);

  const enabled = Boolean(user) && settings?.enableBlacklist === true;

  useEffect(() => {
    setPageTitle(t('blacklist.title'));
  }, [setPageTitle, t, lang]);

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
  const categories = useMemo(
    () => (blacklist?.items || []).filter((i) => i.target_type === 'category'),
    [blacklist?.items],
  );

  const onQueryChange = (value) => {
    setQuery(value);
    const token = ++searchTokenRef.current;
    if (value.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    fetchMembers({ page: 1, search: value.trim() })
      .then((res) => {
        if (searchTokenRef.current !== token) return;
        const rows = res?.items || res?.members || [];
        setSuggestions(rows.filter((row) => (row.id || row.uid) !== user?.uid).slice(0, 8));
      })
      .catch(() => {
        if (searchTokenRef.current === token) setSuggestions([]);
      });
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

  const addMember = (member) => {
    const id = member.id || member.uid;
    run(id, async () => {
      await blacklist.add('user', id, note.trim());
      setQuery('');
      setNote('');
      setSuggestions([]);
    }, 'blacklist.add_success');
  };

  const addByNickname = async () => {
    const nick = query.trim();
    if (!nick) return;
    setBusyId('add');
    try {
      const res = await fetchMembers({ page: 1, search: nick });
      const rows = res?.items || res?.members || [];
      const exact = rows.find(
        (row) => (row.nickname || '').toLowerCase() === nick.toLowerCase(),
      );
      if (!exact) {
        showToast(t('blacklist.add_not_found'), 'danger');
        return;
      }
      await blacklist.add('user', exact.id || exact.uid, note.trim());
      setQuery('');
      setNote('');
      setSuggestions([]);
      showToast(t('blacklist.add_success'), 'success');
    } catch (err) {
      showToast(err?.message || t('blacklist.error'), 'danger');
    } finally {
      setBusyId(null);
    }
  };

  if (!enabled) {
    return (
      <main className="ui-stack">
        <ForumBreadcrumbs items={[{ label: t('blacklist.title'), active: true }]} />
        <ForumEmptyState
          icon={Ban}
          title={t('blacklist.title')}
          description={t('blacklist.disabled_note')}
        />
      </main>
    );
  }

  const tabs = [
    { id: 'users', label: `${t('blacklist.tab_users')} (${users.length})`, icon: UserX },
    { id: 'topics', label: `${t('blacklist.tab_topics')} (${topics.length})`, icon: MessageSquare },
    { id: 'categories', label: `${t('blacklist.tab_categories')} (${categories.length})`, icon: Folder },
    { id: 'settings', label: t('blacklist.tab_settings'), icon: Shield },
  ];

  const prefs = blacklist?.prefs || {};
  const savePref = (patch) => {
    run('prefs', () => blacklist.savePrefs({ ...prefs, ...patch }), 'blacklist.settings_saved');
  };

  return (
    <main className="ui-stack blacklist-page">
      <ForumBreadcrumbs items={[{ label: t('blacklist.title'), active: true }]} />
      <header className="ui-stack ui-stack--xs">
        <h1 className="ui-title">
          <Shield size={20} aria-hidden="true" /> {t('blacklist.title')}
        </h1>
        <p className="ui-muted">{t('blacklist.subtitle')}</p>
      </header>

      <nav className="ui-tabs" role="tablist" aria-label={t('blacklist.title')}>
        {tabs.map(({ id, label, icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`ui-tabs__tab${tab === id ? ' is-active' : ''}`}
            onClick={() => setTab(id)}
          >
            {React.createElement(icon, { size: 16, 'aria-hidden': true })} {label}
          </button>
        ))}
      </nav>

      {!blacklist?.loaded ? (
        <ForumSpinner variant="block" labelKey="blacklist.loading" />
      ) : tab === 'users' ? (
        <div className="ui-stack">
          <section className="ui-card ui-card--spacing">
            <div className="ui-card__body ui-form">
              <h2 className="ui-subtitle">{t('blacklist.add_title')}</h2>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="blacklist-add-nick">
                  {t('blacklist.add_placeholder')}
                </label>
                <input
                  id="blacklist-add-nick"
                  className="ui-form__control"
                  type="text"
                  value={query}
                  autoComplete="off"
                  onChange={(e) => onQueryChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addByNickname();
                    }
                  }}
                />
                {suggestions.length > 0 && (
                  <ul className="ui-stack ui-stack--xs blacklist-suggestions">
                    {suggestions.map((member) => (
                      <li key={member.id || member.uid}>
                        <button
                          type="button"
                          className="ui-btn ui-btn--ghost blacklist-suggestion"
                          disabled={busyId !== null}
                          onClick={() => addMember(member)}
                        >
                          <ForumAuthorAvatar
                            userId={member.id || member.uid}
                            fallbackName={member.nickname || ''}
                            initialAvatar={member.avatar_url || ''}
                            size={24}
                          />
                          {member.nickname}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="blacklist-add-note">
                  {t('blacklist.note_label')}
                </label>
                <input
                  id="blacklist-add-note"
                  className="ui-form__control"
                  type="text"
                  maxLength={255}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
              <div className="ui-actions">
                <button
                  type="button"
                  className="ui-btn ui-btn--danger"
                  disabled={!query.trim() || busyId !== null}
                  onClick={addByNickname}
                >
                  <UserX size={16} aria-hidden="true" /> {t('blacklist.add_btn')}
                </button>
              </div>
            </div>
          </section>

          {users.length === 0 ? (
            <ForumEmptyState icon={UserX} title={t('blacklist.empty_users')} />
          ) : (
            <ul className="ui-stack">
              {users.map((item) => (
                <li key={item.id} className="ui-card">
                  <div className="ui-card__body ui-actions blacklist-row">
                    <div className="ui-stack ui-stack--xs">
                      <span className="ui-actions">
                        <ForumAuthorAvatar userId={item.target_id} fallbackName={item.nickname || ''} initialAvatar={item.avatar_url || ''} size={32} />
                        <Link to={`/profile/${item.target_id}`}>{item.nickname || item.target_id}</Link>
                        <span className="ui-muted">
                          {t('blacklist.added_on', { date: '' })} <Timestamp date={item.created} />
                        </span>
                      </span>
                      {item.reason && (
                        <span className="ui-muted">{t('blacklist.note_label')}: {item.reason}</span>
                      )}
                      <span className="ui-muted">{t('blacklist.effects')}</span>
                    </div>
                    <button
                      type="button"
                      className="ui-btn ui-btn--secondary ui-btn--sm"
                      disabled={busyId !== null}
                      onClick={() => run(item.id, () => blacklist.remove('user', item.target_id), 'blacklist.remove_success')}
                    >
                      <X size={16} aria-hidden="true" /> {t('blacklist.remove_btn')}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : tab === 'topics' ? (
        topics.length === 0 ? (
          <ForumEmptyState icon={EyeOff} title={t('blacklist.empty_topics')} />
        ) : (
          <ul className="ui-stack">
            {topics.map((item) => (
              <li key={item.id} className="ui-card">
                <div className="ui-card__body ui-actions blacklist-row">
                  <div className="ui-stack ui-stack--xs">
                    <Link to={`/topic/${item.target_id}`}>{item.title || item.target_id}</Link>
                    <span className="ui-muted">
                      {resolveField(item.category_title, lang)}
                      {item.author_nickname ? ` · ${item.author_nickname}` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="ui-btn ui-btn--secondary ui-btn--sm"
                    disabled={busyId !== null}
                    onClick={() => run(item.id, () => blacklist.remove('topic', item.target_id), 'blacklist.unhide_success')}
                  >
                    {t('blacklist.unhide_topic_btn')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )
      ) : tab === 'categories' ? (
        categories.length === 0 ? (
          <ForumEmptyState icon={EyeOff} title={t('blacklist.empty_categories')} />
        ) : (
          <ul className="ui-stack">
            {categories.map((item) => (
              <li key={item.id} className="ui-card">
                <div className="ui-card__body ui-actions blacklist-row">
                  <Link to={`/category/${item.target_id}`}>
                    {resolveField(item.title, lang) || item.target_id}
                  </Link>
                  <button
                    type="button"
                    className="ui-btn ui-btn--secondary ui-btn--sm"
                    disabled={busyId !== null}
                    onClick={() => run(item.id, () => blacklist.remove('category', item.target_id), 'blacklist.unhide_success')}
                  >
                    {t('blacklist.unhide_category_btn')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )
      ) : (
        <section className="ui-card ui-card--spacing">
          <div className="ui-card__body ui-form">
            <div className="ui-form__group">
              <label className="ui-switch" htmlFor="blacklist-block-dms">
                <input
                  id="blacklist-block-dms"
                  type="checkbox"
                  className="ui-switch__input"
                  checked={prefs.block_dms !== false}
                  disabled={busyId !== null}
                  onChange={(e) => savePref({ block_dms: e.target.checked })}
                />
                {t('blacklist.settings_block_dms')}
              </label>
              <div className="ui-form__hint">{t('blacklist.settings_block_dms_help')}</div>
            </div>
            <div className="ui-form__group">
              <label className="ui-switch" htmlFor="blacklist-mute-notifications">
                <input
                  id="blacklist-mute-notifications"
                  type="checkbox"
                  className="ui-switch__input"
                  checked={prefs.mute_notifications !== false}
                  disabled={busyId !== null}
                  onChange={(e) => savePref({ mute_notifications: e.target.checked })}
                />
                {t('blacklist.settings_mute_notifications')}
              </label>
              <div className="ui-form__hint">{t('blacklist.settings_mute_notifications_help')}</div>
            </div>
            <div className="ui-form__group">
              <span className="ui-form__label">{t('blacklist.settings_hidden_topics_mode')}</span>
              <label className="ui-switch" htmlFor="blacklist-topics-stub">
                <input
                  id="blacklist-topics-stub"
                  type="radio"
                  name="blacklist-topics-mode"
                  className="ui-switch__input"
                  checked={prefs.hidden_topics_in_category !== 'exclude'}
                  disabled={busyId !== null}
                  onChange={() => savePref({ hidden_topics_in_category: 'stub' })}
                />
                {t('blacklist.settings_hidden_topics_stub')}
              </label>
              <label className="ui-switch" htmlFor="blacklist-topics-exclude">
                <input
                  id="blacklist-topics-exclude"
                  type="radio"
                  name="blacklist-topics-mode"
                  className="ui-switch__input"
                  checked={prefs.hidden_topics_in_category === 'exclude'}
                  disabled={busyId !== null}
                  onChange={() => savePref({ hidden_topics_in_category: 'exclude' })}
                />
                {t('blacklist.settings_hidden_topics_exclude')}
              </label>
            </div>
            <div className="ui-form__group">
              <label className="ui-switch" htmlFor="blacklist-categories-footer">
                <input
                  id="blacklist-categories-footer"
                  type="checkbox"
                  className="ui-switch__input"
                  checked={prefs.hidden_categories_footer !== false}
                  disabled={busyId !== null}
                  onChange={(e) => savePref({ hidden_categories_footer: e.target.checked })}
                />
                {t('blacklist.settings_hidden_categories_footer')}
              </label>
            </div>
          </div>
        </section>
      )}
    </main>
  );
};

export default BlacklistPage;
