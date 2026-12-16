import React from 'react';
import { MessageSquare, Star, Dices, Layers, Coins } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import ProfileSkeleton from '../ProfileSkeleton';
import CurrencyAmount from '../../common/CurrencyAmount';

/**
 * ProfileStatsCard — the profile counters as tiles under the header: posts,
 * reputation, game posts (when the feature is on) and topics. There is no
 * currency balance in the data model, so the fourth tile is topics, a counter
 * the profile DTO already carries.
 *
 * The reputation vote controls live ON the reputation tile (right side):
 * −/+ buttons open the vote modal, and once voted the tile shows the cast
 * vote as a badge instead.
 */
const ProfileStatsCard = ({
  viewedProfile,
  loading,
  isLimitedProfile,
  isOwn,
  isDeletedProfile,
  myVote,
  onOpenVoteModal,
}) => {
  const { t, lang } = useI18n();
  const { profile, settings } = useAuth();

  if (loading || !viewedProfile) {
    return <ProfileSkeleton section="stats" />;
  }
  if (isLimitedProfile) return null;

  const canVote = Boolean(
    profile
    && profile.status !== 'pending'
    && !isOwn
    && profile.role !== 'spectator'
    && viewedProfile?.status !== 'banned'
    && !isDeletedProfile
    && settings?.enableReputation
  );

  const tiles = [
    { icon: MessageSquare, value: viewedProfile?.post_count || 0, label: t('profile.posts_count') },
    { icon: Star, value: viewedProfile?.reputation || 0, label: t('profile.reputation'), isReputation: true },
    ...(settings?.enableGameTopics
      ? [{ icon: Dices, value: viewedProfile?.game_post_count || 0, label: t('profile.game_posts_count') }]
      : []),
    { icon: Layers, value: viewedProfile?.topics_count || 0, label: t('profile.topics_count') },
    // Economy tile (§3): only when the server sent the wallet for this
    // reader — a hidden balance omits the key, so the tile is absent
    // rather than zero. No label line (owner): the amount itself names
    // the currency, and earned-total rides as the tile sub-line.
    ...(settings?.enableEconomy && viewedProfile?.economy_balance !== undefined
      ? [{
          icon: Coins,
          value: viewedProfile.economy_balance,
          label: null,
          isEconomy: true,
          sub: viewedProfile.economy_earned_total !== undefined
            ? `${t('economy.earned_label')}: ${Number(viewedProfile.economy_earned_total || 0).toLocaleString()}`
            : null,
        }]
      : []),
  ];

  return (
    <section className="ui-card profile-card profile-stats-card" aria-label={t('profile.stats')}>
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">{t('profile.stats')}</h2>
      </header>
      <div className="profile-stats-card__grid">
        {tiles.map((tile) => {
          const Icon = tile.icon;
          return (
            <div key={tile.label} className="profile-stats-card__tile">
              <span className="profile-stats-card__icon" aria-hidden="true">
                <Icon size={18} />
              </span>
              <span className="profile-stats-card__texts">
                {tile.isEconomy ? (
                  <span className="profile-stats-card__value">
                    <CurrencyAmount amount={tile.value} currency={settings?.economyCurrency} lang={lang} />
                  </span>
                ) : (
                  <span className="profile-stats-card__value">{Number(tile.value || 0).toLocaleString()}</span>
                )}
                {tile.label && <span className="profile-stats-card__label">{tile.label}</span>}
                {tile.sub && <span className="profile-stats-card__label">{tile.sub}</span>}
              </span>
              {tile.isReputation && canVote && (
                <span className="profile-stats-card__vote">
                  {!myVote ? (
                    <>
                      {settings?.reputationStyle !== 'positive_only' && (
                        <button
                          type="button"
                          className="ui-btn ui-btn--secondary ui-btn--danger profile-stats-card__vote-btn"
                          onClick={() => onOpenVoteModal(-1)}
                          aria-label={`${t('profile.rep_give')} (-1)`}
                        >
                          −
                        </button>
                      )}
                      <button
                        type="button"
                        className="ui-btn ui-btn--secondary ui-btn--activate profile-stats-card__vote-btn"
                        onClick={() => onOpenVoteModal(1)}
                        aria-label={`${t('profile.rep_give')} (+1)`}
                      >
                        +
                      </button>
                    </>
                  ) : (
                    <span
                      className={`profile-badge ${
                        myVote.value > 0 ? 'profile-badge--success' : 'profile-badge--danger'
                      }`}
                    >
                      {myVote.value > 0 ? `+${myVote.value}` : myVote.value}
                    </span>
                  )}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};

export default ProfileStatsCard;
