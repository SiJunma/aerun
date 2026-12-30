// @ts-check
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Trophy } from 'lucide-react';
import { useI18n } from '../contexts/I18nProvider';
import { useAuth } from '../contexts/AuthProvider';
import { useDesign } from '../contexts/DesignProvider';
import { usePageTitle } from '../contexts/TitleProvider';
import { fetchTops, projectTops, topTitleKey } from '../api/tops';
import { identityAvatar } from '../utils/identity';
import ForumBreadcrumbs from '../components/common/ForumBreadcrumbs';
import ForumEmptyState from '../components/common/ForumEmptyState';
import ForumSpinner from '../components/common/ForumSpinner';
import ErrorCard from '../components/common/ErrorCard';
import ForumRoleBadge from '../components/common/ForumRoleBadge';

/**
 * @typedef {import('../contracts/tops').TopBlock} TopBlock
 * @typedef {import('../contracts/tops').RankingBlock} RankingBlock
 * @typedef {import('../api/pocketbase').ApiError} ApiError
 * @typedef {(import('../contracts/tops').TopsView & {err?: never}) | {err: ApiError, blocks?: never}} LoadResult
 * @typedef {'prev-week' | 'week' | 'month' | 'alltime'} RangeKey
 * @typedef {'game-posts' | 'posts'} Family
 * @typedef {TopBlock & {periodKey: RangeKey}} Variant
 * @typedef {[Variant] | [Variant, Variant] | [Variant, Variant, Variant] | [Variant, Variant, Variant, Variant]} Ranges
 * @typedef {{key: Family, title: string, variants: Ranges}} FamilyCard
 * @typedef {{key: TopBlock['id'], title: string, variants: [TopBlock & {periodKey?: never}]}} SingleCard
 */

/**
 * TopsPage (PLAN_TOP_PAGE.md): the public rankings page. The server
 * decides which blocks exist and in which order; this page renders
 * the anchor strip from exactly those blocks and one card per block.
 * Names wrap, never truncate.
 */
const TopsPage = () => {
  const { t, lang } = useI18n();
  const { user, settings } = useAuth();
  const { resolvedDesign } = useDesign();
  const { setPageTitle } = usePageTitle();
  /** @type {{blocks: TopBlock[] | null, error: ApiError | null, periods: Partial<Record<string, RangeKey>>}} */
  const initial = { blocks: null, error: null, periods: {} };
  const [blocks, setBlocks] = useState(initial.blocks);
  const [error, setError] = useState(initial.error);
  const [disabled, setDisabled] = useState(false);
  const [periodByFamily, setPeriodByFamily] = useState(initial.periods);

  useEffect(() => {
    setPageTitle(t('tops.title'));
  }, [setPageTitle, t, lang]);

  const fetchBlocks = useCallback(() => fetchTops()
    .then(projectTops)
    .catch(/** @param {ApiError} err */ (err) => ({ err })), []);

  const applyResult = useCallback(/** @param {LoadResult} result */ ({ blocks: next, err }) => {
    if (!err) {
      setBlocks(next);
      setDisabled(false);
      setError(null);
    } else if (err?.status === 404 || settings?.enableTopPage === false) {
      setDisabled(true);
      setBlocks([]);
    } else {
      setError(err);
    }
  }, [settings?.enableTopPage]);

  useEffect(() => {
    let alive = true;
    fetchBlocks().then((result) => {
      if (alive) applyResult(result);
    });
    return () => { alive = false; };
  }, [fetchBlocks, applyResult, user?.uid]);

  const load = () => {
    setError(null);
    setDisabled(false);
    fetchBlocks().then(applyResult);
  };

  /** @param {TopBlock['period']} period */
  const periodLabel = (period) => {
    if (!period) return '';
    const fmt = new Intl.DateTimeFormat(lang === 'ru' ? 'ru-RU' : 'en-US', {
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    });
    if (period.kind === 'week' && period.from && period.to) {
      const from = fmt.format(new Date(`${period.from}T00:00:00Z`));
      const to = fmt.format(new Date(`${period.to}T00:00:00Z`));
      return `${from} — ${to}`;
    }
    if (period.kind === 'month' && period.year && period.month) {
      return new Intl.DateTimeFormat(lang === 'ru' ? 'ru-RU' : 'en-US', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(Date.UTC(period.year, period.month - 1, 1)));
    }
    return '';
  };

  /** @param {{nickname?: string, avatar_url?: string}} entry */
  const avatar = (entry) => (
    <img
      className="ui-avatar tops-row__avatar"
      src={identityAvatar({
        name: entry.nickname || '',
        avatar: entry.avatar_url,
        customPlaceholder: resolvedDesign?.placeholderNoAvatar,
        size: 32,
      })}
      width={32}
      height={32}
      loading="lazy"
      decoding="async"
      alt=""
      referrerPolicy="no-referrer"
    />
  );

  /** @param {RankingBlock} block */
  const mineLine = (block) => {
    if (!user || !block.mine) return null;
    const { rank, value, to_next: toNext } = block.mine;
    if (!rank) return <p className="ui-muted tops-card__mine">{t('tops.mine_none')}</p>;
    return (
      <p className="ui-muted tops-card__mine">
        {toNext
          ? t('tops.mine_to_next', { rank, value, count: toNext })
          : t('tops.mine', { rank, value })}
      </p>
    );
  };

  // Week/month/all-time of one metric are one card with a period switcher,
  // not three cards. Families keep the position of their first block in
  // the server order; the admin configurator still toggles each range.
  /** @type {Partial<Record<TopBlock['id'], {family: Family, period: RangeKey}>>} */
  const FAMILIES = {
    'prev-week-game': { family: 'game-posts', period: 'prev-week' },
    'week-game': { family: 'game-posts', period: 'week' },
    'month-game': { family: 'game-posts', period: 'month' },
    'alltime-game': { family: 'game-posts', period: 'alltime' },
    'prev-week-all': { family: 'posts', period: 'prev-week' },
    'week-all': { family: 'posts', period: 'week' },
    'month-all': { family: 'posts', period: 'month' },
    'alltime-all': { family: 'posts', period: 'alltime' },
  };
  /** @type {(SingleCard | FamilyCard)[]} */
  const cards = [];
  /** @type {Map<Family, FamilyCard>} */
  const familyCards = new Map();
  const visibleBlocks = blocks || [];
  for (const block of visibleBlocks) {
    const fam = FAMILIES[block.id];
    if (!fam) {
      cards.push({ key: block.id, title: t(topTitleKey(block.id)), variants: [block] });
      continue;
    }
    const variant = { ...block, periodKey: fam.period };
    let card = familyCards.get(fam.family);
    if (!card) {
      card = {
        key: fam.family,
        title: t(fam.family === 'game-posts' ? 'tops.game_posts' : 'tops.posts'),
        variants: [variant],
      };
      familyCards.set(fam.family, card);
      cards.push(card);
    } else {
      card.variants.push(variant);
    }
  }
  for (const card of familyCards.values()) {
    const order = { 'prev-week': 0, week: 1, month: 2, alltime: 3 };
    card.variants.sort((a, b) => (order[a.periodKey] ?? 0) - (order[b.periodKey] ?? 0));
  }

  return (
    <main id="forum-view" className="forum-view tops-page" data-forum-id="tops">
      <nav id="topic-breadcrumbs-top" className="forum-view-breadcrumbs" aria-label="breadcrumb">
        <ForumBreadcrumbs items={[{ label: t('tops.title'), active: true }]} />
      </nav>

      <header id="forum-view-header" className="category-header">
        <div className="category-header-heading">
          <h1 className="category-header-title">{t('tops.title')}</h1>
          <p className="category-header-description">{t('tops.description')}</p>
        </div>
      </header>

      {blocks === null && !error ? (
        <div className="forum-view-empty">
          <ForumSpinner variant="block" labelKey="common.loading" />
        </div>
      ) : disabled ? (
        <ForumEmptyState icon={Trophy} title={t('tops.disabled')} description={t('tops.disabled_desc')} />
      ) : error ? (
        <ErrorCard title={t('tops.load_error')} error={error} onRetry={load} />
      ) : visibleBlocks.length === 0 ? (
        <ForumEmptyState icon={Trophy} title={t('tops.empty')} description={t('tops.empty_desc')} />
      ) : (
        <>
          <nav className="tops-anchors" aria-label={t('tops.title')}>
            {cards.map((card) => (
              <a key={card.key} href={`#top-${card.key}`} className="ui-btn ui-btn--ghost ui-btn--sm tops-anchors__link">
                {card.title}
              </a>
            ))}
          </nav>
          <div className="tops-grid">
            {cards.map((card) => {
              const active = card.variants.find((v) => v.periodKey === periodByFamily[card.key])
                || card.variants[0];
              const block = active;
              return (
              <section
                key={card.key}
                id={`top-${card.key}`}
                className="ui-card tops-card"
                data-top={card.key}
              >
                <div className="ui-card__body">
                  <h2 className="ui-title tops-card__title">{card.title}</h2>
                  {card.variants.length !== 1 && (
                    <div className="tops-periods" role="tablist" aria-label={card.title}>
                      {card.variants.map((variant) => (
                        <button
                          key={variant.id}
                          type="button"
                          role="tab"
                          aria-selected={variant.id === block.id}
                          className={`ui-btn ui-btn--sm ${variant.id === block.id ? 'ui-btn--primary' : 'ui-btn--ghost'}`}
                          onClick={() => setPeriodByFamily((prev) => ({ ...prev, [card.key]: variant.periodKey }))}
                        >
                          {t(`tops.period_${variant.periodKey.replace('-', '_')}`)}
                        </button>
                      ))}
                    </div>
                  )}
                  {periodLabel(block.period) && (
                    <p className="ui-muted tops-card__period">{periodLabel(block.period)}</p>
                  )}
                  {block.groups ? (
                    block.groups.map((group) => (
                      <div key={group.group} className="tops-staff-group" data-group={group.group}>
                        <ul className="tops-list">
                          {group.members.map((member) => (
                            <li key={member.user_id} className="tops-row">
                              {avatar(member)}
                              <Link to={`/profile/${member.user_id}`} className="tops-row__name">
                                {member.nickname}
                              </Link>
                              <ForumRoleBadge roleId={member.role} />
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))
                  ) : (
                    <>
                      <ol className="tops-list">
                        {(block.entries || []).map((entry) => (
                          <li key={entry.user_id} className="tops-row">
                            <span className={`tops-row__rank${entry.rank <= 3 ? ` tops-row__rank--${entry.rank}` : ''}`}>{entry.rank}</span>
                            {avatar(entry)}
                            <Link to={`/profile/${entry.user_id}`} className="tops-row__name">
                              {entry.nickname}
                            </Link>
                            <span className="tops-row__value">{entry.value.toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-US')}</span>
                          </li>
                        ))}
                      </ol>
                      {mineLine(block)}
                    </>
                  )}
                </div>
              </section>
              );
            })}
          </div>
        </>
      )}
    </main>
  );
};

export default TopsPage;
