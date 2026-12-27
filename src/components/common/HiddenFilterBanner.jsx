import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, EyeOff, Settings } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useAuth } from '../../contexts/AuthProvider';
import { useBlacklist } from '../../contexts/BlacklistProvider';
import { useToast } from '../../contexts/ToastProvider';

/**
 * HiddenFilterBanner — the yellow plate at the top of a topic or
 * category the member personally hid, when they land on it anyway
 * (a link, a notification, search). Filters are managed in profile
 * Display; this plate is the one exception on a forum page, because
 * without it the member cannot tell why the topic is missing from
 * every list. «Show again» unhides in place; the second button goes
 * to the matching Display section.
 */
const HiddenFilterBanner = ({ kind, targetId }) => {
  const { t } = useI18n();
  const { user } = useAuth();
  const blacklist = useBlacklist();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);

  const hidden = Boolean(blacklist?.enabled) && (
    kind === 'topic'
      ? blacklist.isTopicHidden(targetId)
      : blacklist.isCategoryHidden(targetId)
  );
  if (!hidden) return null;

  const showAgain = async () => {
    setBusy(true);
    try {
      await blacklist.remove(kind, targetId);
      showToast(t('blacklist.unhide_success'), 'success');
    } catch (err) {
      showToast(err?.message || t('blacklist.error'), 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="ui-notice ui-notice--warning blacklist-hidden-banner"
      role="status"
      data-blacklist-hidden-banner={kind}
    >
      <span className="blacklist-hidden-banner__text">
        <EyeOff size={16} aria-hidden="true" />
        {t(kind === 'topic' ? 'blacklist.hidden_topic_banner' : 'blacklist.hidden_category_banner')}
      </span>
      <span className="ui-actions blacklist-hidden-banner__actions">
        <button
          type="button"
          className="ui-btn ui-btn--secondary ui-btn--sm"
          disabled={busy}
          onClick={showAgain}
        >
          <Eye size={16} aria-hidden="true" /> {t('blacklist.show_back_btn')}
        </button>
        <Link
          to={`/profile/${user?.uid}?mode=edit&tab=preferences#blacklist-${kind === 'topic' ? 'topics' : 'categories'}`}
          className="ui-btn ui-btn--ghost ui-btn--sm"
        >
          <Settings size={16} aria-hidden="true" /> {t('blacklist.open_filter_settings')}
        </Link>
      </span>
    </div>
  );
};

export default HiddenFilterBanner;
