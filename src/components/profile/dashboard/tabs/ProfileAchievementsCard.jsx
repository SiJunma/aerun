import React, { useCallback, useEffect, useState } from 'react';
import { Medal } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import { useToast } from '../../../../contexts/ToastProvider';
import { fetchMyAchievements, checkMyAchievements } from '../../../../api/achievements';
import { resolveField } from '../../../../utils/text';
import {
  resolveAchievementPresentation,
  achievementConditionSummary,
} from '../../../../utils/achievementLevels';
import AwardCard from '../../preview/AwardCard';
import AchievementDetailsModal from '../../preview/AchievementDetailsModal';
import ForumTabs from '../../../common/ForumTabs';

/**
 * ProfileAchievementsCard — the owner's achievements surface in the
 * profile editor (owner, 2026-12-31): two inner tabs. «Мои
 * достижения» — earned cards, a leveled badge not yet maxed carries
 * progress to the next rung. «Каталог» — not-yet-earned goals with
 * condition and progress, and the «Проверить условия» button: there
 * is no automatic retroactive grant when the system or a definition
 * is switched on, the button claims what is already earned,
 * idempotently, and newly unlocked badges move to «Мои». Secret
 * locked achievements are absent from the catalog entirely, progress
 * and counts included («каталог без секретных») — the server filters
 * them; a secret badge appears directly in «Мои» once unlocked.
 * Gates on enableAchievements only.
 */
const ProfileAchievementsCard = () => {
  const { t, lang } = useI18n();
  const { settings, user } = useAuth();
  const { showToast } = useToast();
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [checking, setChecking] = useState(false);
  const [tab, setTab] = useState('mine');
  const [selected, setSelected] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await fetchMyAchievements();
      setData({ categories: res?.categories || [], items: res?.items || [] });
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    if (settings?.enableAchievements) load();
  }, [settings?.enableAchievements, load]);

  const check = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const res = await checkMyAchievements();
      const unlocked = res?.unlocked || [];
      if (unlocked.length === 0) {
        showToast(t('achievements.check_none'), 'success');
      } else {
        const names = unlocked
          .map((u) => resolveField(u.title, lang) || u.def_id)
          .join(', ');
        showToast(
          t('achievements.check_unlocked', { count: unlocked.length, names }),
          'success',
        );
        setTab('mine');
      }
      await load();
    } catch (err) {
      showToast(err?.message || t('achievements.check_error'), 'danger');
    } finally {
      setChecking(false);
    }
  };

  if (!settings?.enableAchievements) return null;

  const present = (item) => {
    const earned = (item.unlocked || []).length > 0;
    const level = item.current_level || 0;
    const look = resolveAchievementPresentation(item.def, level);
    const latest = [...(item.unlocked || [])]
      .sort((a, b) => (Date.parse(b.unlocked_at || '') || 0)
        - (Date.parse(a.unlocked_at || '') || 0))[0];
    const showProgress = !item.maxed
      && item.progress_target !== null
      && item.progress_target !== undefined;
    return {
      defId: item.def.id,
      ownerId: user?.uid || '',
      secret: Boolean(item.def.secret),
      title: resolveField(look.title, lang) || item.def.id,
      imageUrl: look.imageUrl,
      icon: look.icon,
      levelLabel: item.def.mode === 'levels' && level > 0
        ? t('admin.achievements.level_number', { level })
        : '',
      shortText: resolveField(look.shortText, lang),
      descriptionHtml: resolveField(look.description, lang),
      conditionLabel: achievementConditionSummary(item.def, t),
      dateLabel: earned && latest?.unlocked_at
        ? new Date(latest.unlocked_at).toLocaleDateString(lang)
        : '',
      sourceLabel: earned && latest?.source
        ? t(`achievements.obtained_${latest.source}`)
        : '',
      progress: showProgress
        ? {
          current: item.progress_current ?? 0,
          target: item.progress_target,
          label: t('achievements.progress', {
            current: item.progress_current ?? 0,
            target: item.progress_target,
          }),
        }
        : null,
      progressCurrent: item.progress_current ?? 0,
      progressTarget: showProgress ? item.progress_target : null,
    };
  };

  const categories = [...(data?.categories || [])]
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const items = data?.items || [];
  const mine = items.filter((item) => (item.unlocked || []).length > 0);
  const catalog = items.filter((item) => (item.unlocked || []).length === 0);
  const visible = tab === 'mine' ? mine : catalog;

  const renderGrid = (groupItems) => (
    <ul className="profile-awards__grid">
      {groupItems.map((item) => {
        const view = present(item);
        return (
          <li key={item.def.id} data-achievement-badge="">
            <AwardCard
              {...view}
              detailsLabel={t('economy.award_details_hint')}
              onClick={() => setSelected(view)}
            />
          </li>
        );
      })}
    </ul>
  );

  const grouped = categories
    .map((category) => ({
      category,
      items: visible.filter((item) => item.def?.category_id === category.id),
    }))
    .filter((group) => group.items.length > 0);
  const uncategorized = visible.filter(
    (item) => !categories.some((category) => category.id === item.def?.category_id),
  );

  return (
    <section className="ui-card" aria-label={t('achievements.title')}>
      <div className="ui-card__body ui-form">
        <h3 className="ui-title">
          <Medal size={18} aria-hidden="true" /> {t('achievements.title')}
        </h3>
        <ForumTabs
          className="ui-tabs-wrap--sm"
          tabs={[
            { id: 'mine', label: t('achievements.my_title'), badge: mine.length },
            { id: 'catalog', label: t('achievements.catalog_title'), badge: catalog.length },
          ]}
          activeId={tab}
          onChange={setTab}
        />
        {tab === 'catalog' && (
          <>
            <div className="ui-form__hint">{t('achievements.check_hint')}</div>
            <div className="ui-actions">
              <button
                type="button"
                className="ui-btn ui-btn--primary ui-btn--sm"
                disabled={checking}
                onClick={check}
              >
                {t('achievements.check_btn')}
              </button>
            </div>
          </>
        )}
        {loadError ? (
          <>
            <p className="ui-notice ui-notice--warning">{t('achievements.load_error')}</p>
            <div className="ui-actions">
              <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={load}>
                {t('achievements.retry')}
              </button>
            </div>
          </>
        ) : !data ? (
          <p className="ui-muted">{t('achievements.loading')}</p>
        ) : visible.length === 0 ? (
          <p className="ui-muted">
            {t(tab === 'mine' ? 'achievements.my_empty' : 'achievements.catalog_empty')}
          </p>
        ) : (
          <>
            {grouped.map(({ category, items: groupItems }) => (
              <div className="ui-stack" key={category.id}>
                <h4 className="ui-subtitle">
                  {resolveField(category.title, lang) || category.slug}
                </h4>
                {renderGrid(groupItems)}
              </div>
            ))}
            {uncategorized.length > 0 && renderGrid(uncategorized)}
          </>
        )}
      </div>
      <AchievementDetailsModal achievement={selected} onClose={() => setSelected(null)} />
    </section>
  );
};

export default ProfileAchievementsCard;
