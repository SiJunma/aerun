import React from 'react';
import { Palette } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import ForumEmptyState from '../common/ForumEmptyState';
import ForumSpinner from '../common/ForumSpinner';
import ThemeCard from './ThemeCard';

// The hub's card grid + its three honest states. `loading` keeps the
// empty state from flashing before the first authorised fetch lands
// (the same reason NotificationsList waits for its first delivery);
// `error` offers a retry instead of a silent empty grid.
const ThemesList = ({
  loading = false,
  error = false,
  designs = [],
  baseThemeLabelFor,
  onRetry,
  onEdit,
  onPreview,
  onSandbox,
}) => {
  const { t } = useI18n();

  if (loading) {
    return <ForumSpinner variant="block" labelKey="common.loading" />;
  }

  if (error) {
    return (
      <ForumEmptyState
        icon={Palette}
        title={t('themes.load_failed')}
        action={(
          <button type="button" className="ui-btn ui-btn--outlined" onClick={onRetry}>
            {t('themes.retry')}
          </button>
        )}
      />
    );
  }

  if (designs.length === 0) {
    return (
      <ForumEmptyState
        icon={Palette}
        title={t('themes.empty_title')}
        description={t('themes.empty_desc')}
      />
    );
  }

  return (
    <div className="themes-grid">
      {designs.map((design) => (
        <ThemeCard
          key={design.id}
          design={design}
          baseThemeLabel={baseThemeLabelFor ? baseThemeLabelFor(design) : ''}
          onEdit={onEdit}
          onPreview={onPreview}
          onSandbox={onSandbox}
        />
      ))}
    </div>
  );
};

export default ThemesList;
