import React from 'react';
import { useParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthProvider';
import DirectMessages from '../components/dm/DirectMessages';
import ErrorCard from '../components/common/ErrorCard';

import { usePageTitle } from '../contexts/TitleProvider';
import { useI18n } from '../contexts/I18nProvider';
import ForumSpinner from '../components/common/ForumSpinner';

/**
 * MessagesPage
 * Route /messages         → inbox (own conversations)
 * Route /messages/:uid    → open chat with that user
 */
const MessagesPage = () => {
  const { uid: targetUid } = useParams();
  const { profile } = useAuth();
  const { setPageTitle } = usePageTitle();
  const { t } = useI18n();

  const [timeoutExpired, setTimeoutExpired] = React.useState(false);

  React.useEffect(() => {
    setPageTitle(t('dm.tab_title', 'Сообщения'));
  }, [setPageTitle, t]);

  React.useEffect(() => {
    if (!profile) {
      const timer = setTimeout(() => {
        setTimeoutExpired(true);
      }, 6000);
      return () => clearTimeout(timer);
    } else {
      setTimeoutExpired(false);
    }
  }, [profile]);

  if (!profile) {
    if (timeoutExpired) {
      return (
        <main id="messages-page" className="messages-page">
          <ErrorCard
            isNetworkError={true}
            title={t('forum.profile_load_error')}
            message={t('forum.server_timeout')}
            onRetry={() => window.location.reload()}
          />
        </main>
      );
    }

    return (
      <main id="messages-page" className="messages-page">
        <ForumSpinner variant="block" labelKey="forum.connecting_messages" />
      </main>
    );
  }

  return (
    <main id="messages-page" className="messages-page">
      <DirectMessages
        mode={targetUid ? 'chat' : 'inbox'}
        targetUid={targetUid || null}
      />
    </main>
  );
};

export default MessagesPage;
