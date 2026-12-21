import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Award, Ban, Coins, EllipsisVertical, MessageCircle, Pencil, UserCheck } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import { useBlacklist } from '../../../contexts/BlacklistProvider';
import { useToast } from '../../../contexts/ToastProvider';
import EconomyGrantModal from '../../modals/EconomyGrantModal';
import EconomyAwardModal from '../../modals/EconomyAwardModal';

/**
 * ProfileHeaderActions — action buttons for the profile preview card
 * (one labelled button — Direct Message, or Edit on your own profile —
 * and everything administrative behind a vertical-ellipsis menu:
 * Moderate Dashboard plus the staff economy doors, grant currency /
 * award, §4. The profile is the primary place for manual grants, the
 * post menu is the shortcut, and the header itself stays laconic).
 */
const ProfileHeaderActions = ({
  uid,
  viewedProfile,
  isOwn,
  isDeletedProfile,
  canEnterEditMode,
  embedded = false,
  onEnterEditMode,
  onEconomyGranted,
}) => {
  const { t } = useI18n();
  const { profile, settings, hasPermission, PERMISSIONS } = useAuth();
  const blacklist = useBlacklist();
  const { showToast } = useToast();
  const [blacklistBusy, setBlacklistBusy] = useState(false);
  const [grantOpen, setGrantOpen] = useState(false);
  const [awardOpen, setAwardOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef(null);

  useEffect(() => {
    if (!moreOpen) return undefined;
    const onPointerDown = (event) => {
      if (moreRef.current && !moreRef.current.contains(event.target)) setMoreOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [moreOpen]);

  const canSendDm = hasPermission(PERMISSIONS.USE_DIRECT_MESSAGES)
    && profile?.status !== 'pending'
    && !isDeletedProfile
    && viewedProfile?.status !== 'banned'
    && !isOwn;

  const canEnterDashboard = !embedded && canEnterEditMode && typeof onEnterEditMode === 'function';
  const showEditBtn = canEnterDashboard && isOwn;
  const showModerateItem = canEnterDashboard && !isOwn;

  // The two grant doors belong to different systems and appear
  // independently: currency with the economy, awards with rewards.
  const canGrantCurrency = Boolean(settings?.enableEconomy)
    && !isDeletedProfile
    && hasPermission(PERMISSIONS.ECONOMY_GRANT);
  const canGrantAward = Boolean(settings?.enableRewards)
    && !isDeletedProfile
    && hasPermission(PERMISSIONS.ECONOMY_GRANT);

  // Blacklist (CONCEPT_Blacklist.md): a personal filter, so it lives in
  // this same ellipsis menu rather than as a second labelled button.
  // Staff targets keep the item visible but disabled with the reason.
  const showBlacklistItem = Boolean(blacklist?.enabled) && !isOwn && !isDeletedProfile;
  const blacklistStaffImmune = ['root', 'admin', 'moderator'].includes(viewedProfile?.role || '');
  const inBlacklist = Boolean(blacklist?.isUserBlocked(uid));

  const toggleBlacklist = async () => {
    setBlacklistBusy(true);
    try {
      if (inBlacklist) {
        await blacklist.remove('user', uid);
        showToast(t('blacklist.remove_success'), 'success');
      } else {
        await blacklist.add('user', uid);
        showToast(t('blacklist.add_success'), 'success');
      }
      setMoreOpen(false);
    } catch (err) {
      showToast(err?.message || t('blacklist.error'), 'danger');
    } finally {
      setBlacklistBusy(false);
    }
  };

  const hasMoreActions = showModerateItem || canGrantCurrency || canGrantAward || showBlacklistItem;

  if (!canSendDm && !showEditBtn && !hasMoreActions) return null;

  return (
    <div className="ui-actions profile-header-actions">
      {canSendDm && (
        <Link
          to={`/messages/${uid}`}
          className="ui-btn ui-btn--outlined profile-header-actions__btn"
          aria-label={t('profile.message_btn')}
        >
          <MessageCircle size={16} aria-hidden="true" className="profile-header-actions__icon" />
          <span className="profile-header-actions__label">{t('profile.message_btn')}</span>
        </Link>
      )}
      {showEditBtn && (
        <button
          type="button"
          className="ui-btn ui-btn--outlined profile-header-actions__btn"
          onClick={onEnterEditMode}
        >
          <Pencil size={16} aria-hidden="true" className="profile-header-actions__icon" />
          {/* Two label spans: the full wording on wider screens, the short
              one (no "profile" tail) on mid widths. Both are hidden on
              phones (icon-only buttons) — the sr-only label below keeps
              the accessible name at every width. */}
          <span
            className="profile-header-actions__label profile-header-actions__label--full"
            aria-hidden="true"
          >
            {t('profile.mode.enterEdit')}
          </span>
          <span
            className="profile-header-actions__label profile-header-actions__label--short"
            aria-hidden="true"
          >
            {t('profile.mode.enterEditShort')}
          </span>
          <span className="ui-sr-only">
            {t('profile.mode.enterEdit')}
          </span>
        </button>
      )}
      {hasMoreActions && (
        <div ref={moreRef} className={`ui-dropdown profile-more ${moreOpen ? 'is-open' : ''}`}>
          <button
            type="button"
            className="ui-btn ui-btn--outlined profile-header-actions__btn profile-more__toggle no-caret"
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            aria-label={t('forum.more_actions')}
            onClick={() => setMoreOpen((v) => !v)}
          >
            <EllipsisVertical size={18} aria-hidden="true" className="profile-header-actions__icon" />
          </button>
          <div className="ui-dropdown__menu profile-more__menu" role="menu">
            {showModerateItem && (
              <button
                type="button"
                className="ui-dropdown__item"
                role="menuitem"
                data-profile-moderate=""
                onClick={() => { setMoreOpen(false); onEnterEditMode(); }}
              >
                <Pencil size={16} aria-hidden="true" />
                {t('profile.mode.enterModerate')}
              </button>
            )}
            {canGrantCurrency && (
              <button
                type="button"
                className="ui-dropdown__item"
                role="menuitem"
                data-profile-economy-grant=""
                onClick={() => { setMoreOpen(false); setGrantOpen(true); }}
              >
                <Coins size={16} aria-hidden="true" />
                {t('economy.profile_grant_currency_btn')}
              </button>
            )}
            {showBlacklistItem && (
              <button
                type="button"
                className="ui-dropdown__item"
                role="menuitem"
                data-profile-blacklist=""
                disabled={blacklistStaffImmune || blacklistBusy}
                data-tooltip={blacklistStaffImmune ? t('blacklist.staff_immune') : undefined}
                onClick={toggleBlacklist}
              >
                {inBlacklist
                  ? <UserCheck size={16} aria-hidden="true" />
                  : <Ban size={16} aria-hidden="true" />}
                {t(inBlacklist ? 'blacklist.unblock_btn' : 'blacklist.block_btn')}
              </button>
            )}
            {canGrantAward && (
              <button
                type="button"
                className="ui-dropdown__item"
                role="menuitem"
                data-profile-economy-award=""
                onClick={() => { setMoreOpen(false); setAwardOpen(true); }}
              >
                <Award size={16} aria-hidden="true" />
                {t('economy.profile_grant_award_btn')}
              </button>
            )}
          </div>
        </div>
      )}
      <EconomyGrantModal
        show={grantOpen}
        onHide={() => setGrantOpen(false)}
        userId={uid}
        userLabel={viewedProfile?.nickname || ''}
        onDone={onEconomyGranted}
      />
      <EconomyAwardModal
        show={awardOpen}
        onHide={() => setAwardOpen(false)}
        userId={uid}
        userLabel={viewedProfile?.nickname || ''}
        onDone={onEconomyGranted}
      />
    </div>
  );
};

export default ProfileHeaderActions;
