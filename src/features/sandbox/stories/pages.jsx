import React from 'react';
import PendingPage from '../../../pages/PendingPage';
import BannedPage from '../../../pages/BannedPage';
import MaintenancePage from '../../../pages/MaintenancePage';
import LoginPage from '../../../pages/LoginPage';
import ForumBreadcrumbs from '../../../components/common/ForumBreadcrumbs';
import ForumPagination from '../../../components/common/ForumPagination';
import TopicRow from '../../../components/common/TopicRow';
import { TopicHeader } from '../../../components/topic/TopicHeader';
import { TopicActionsBar } from '../../../components/topic/TopicActionsBar';
import { TopicPostCard } from '../../../components/topic/TopicPostCard';
import { TopicReplyComposer } from '../../../components/topic/TopicReplyComposer';
import ProfileUserCard from '../../../components/profile/preview/ProfileUserCard';
import ProfileStatsCard from '../../../components/profile/preview/ProfileStatsCard';
import ProfileCustomFieldsCard from '../../../components/profile/preview/ProfileCustomFieldsCard';
import ProfileAboutTab from '../../../components/profile/preview/tabs/ProfileAboutTab';
import ProfileCharactersTab from '../../../components/profile/preview/tabs/ProfileCharactersTab';
import ProfilePostsTab from '../../../components/profile/preview/tabs/ProfilePostsTab';
import ProfileReputationTab from '../../../components/profile/preview/tabs/ProfileReputationTab';
import ErrorCard from '../../../components/common/ErrorCard';
import ConnectionStatusBanner from '../../../components/common/ConnectionStatusBanner';
import RealtimeStatusBanner from '../../../components/common/RealtimeStatusBanner';
import MaintenanceLogoutModal from '../../../components/modals/MaintenanceLogoutModal';
import BannedLogoutModal from '../../../components/modals/BannedLogoutModal';
import NotificationsToolbar from '../../../components/notifications/NotificationsToolbar';
import NotificationsList from '../../../components/notifications/NotificationsList';
import { NOTIFICATION_FIXTURES } from '../fixtures/notifications';
import DmChatWindow from '../../../components/dm/DmChatWindow';
import DmConversationRow from '../../../components/dm/DmConversationRow';
import DmComposer from '../../../components/dm/DmComposer';
import { DM_CONVERSATION_FIXTURES, DM_MESSAGE_FIXTURES } from '../fixtures/directMessages';
import { CATEGORIES } from '../fixtures/categories';
import { TOPICS, TOPIC_LIST } from '../fixtures/topics';
import { POSTS } from '../fixtures/posts';
import { VIEWED_PROFILE, PROFILE_POST_FIXTURES, REPUTATION_FIXTURES } from '../fixtures/pages';
import { USERS, CHARACTER_MASKS } from '../fixtures/users';

const noop = () => {};
const NOOP_HANDLERS = {
  onQuote: noop, onStartEdit: noop, onDeletePost: noop, onPublishDraft: noop,
  onShowVoters: noop, onShowVoteInfo: noop, onQuoteAuthor: noop,
  onOpenDm: noop, onOpenRepVote: noop, onToggleReaction: noop,
};

// Gate pages mount as-is. SandboxPage supplies the decided gate bootstrap;
// each page already renders its own GateFormShell, so no second shell is
// wrapped around it here.
export const PendingGateStory = () => <PendingPage />;
export const BannedGateStory = () => <BannedPage />;
export const MaintenanceGateStory = () => <MaintenancePage />;
export const LoginGateStory = () => <LoginPage />;

// Category assembled from real blocks (D3): breadcrumb header, TopicRow
// list and pagination. No CategoryPage fetch/subscription mounts.
export const CategoryPageStory = (_controlValues, env) => {
  const category = CATEGORIES[0];
  const title = env.lang === 'ru' ? category.title.ru : category.title.en;
  const description = env.lang === 'ru' ? category.description.ru : category.description.en;
  return (
    <main className="category-page">
      <nav id="topic-breadcrumbs-top" aria-label="breadcrumb">
        <ForumBreadcrumbs items={[{ label: title, active: true }]} />
      </nav>
      <header className="category-header">
        <h1>{title}</h1>
        <p>{description}</p>
      </header>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
        {TOPIC_LIST.slice(0, 4).map((topic) => (
          <TopicRow
            key={topic.id}
            topic={topic}
            user={env.user}
            lang={env.lang}
            isManaging={false}
            isSelected={false}
            onSelect={noop}
            showCategory={false}
            showCategoryInColumn={false}
            categoryName=""
          />
        ))}
      </div>
      <ForumPagination currentPage={2} totalPages={3} onPageChange={noop} />
    </main>
  );
};

// Topic assembled from real blocks: TopicHeader + posts + composer.
// TopicActionsBar owns the bottom pagination/subscription affordance.
const TopicPageCard = ({ env, locked }) => {
  const topic = locked ? TOPICS.locked : TOPICS.pinned;
  const category = CATEGORIES.find((cat) => cat.id === topic.category_id) || CATEGORIES[0];
  const [page, setPage] = React.useState(1);
  const [content, setContent] = React.useState('');
  const [guestNickname, setGuestNickname] = React.useState('');
  const [selectedCharacterId, setSelectedCharacterId] = React.useState('');
  const report = (name) => () => env.onAction?.(name, {});
  const characters = [CHARACTER_MASKS.raven, CHARACTER_MASKS.warden].map((mask) => ({ id: mask.id, name: mask.name, avatar_url: mask.avatar_url }));
  const renderPost = (post, postNumber, extra = {}) => (
    <TopicPostCard
      post={post}
      postNumber={postNumber}
      topic={topic}
      topicId={topic.id}
      user={env.user}
      profile={env.profile}
      settings={env.settings}
      hasPermission={env.hasPermission}
      PERMISSIONS={env.PERMISSIONS}
      authorStats={{}}
      getLiveAuthorStatus={noop}
      {...NOOP_HANDLERS}
      lang={env.lang}
      t={env.t}
      showToast={env.showToast}
      {...extra}
    />
  );
  return (
    <main className="topic-page">
      <TopicHeader
        topic={topic}
        category={category}
        lang={env.lang}
        t={env.t}
        hasPermission={env.hasPermission}
        PERMISSIONS={env.PERMISSIONS}
        canDeleteTopic={false}
        currentPage={page}
        totalPages={3}
        onPageChange={setPage}
        onPinToggle={report('topic.pin')}
        onLockToggle={report('topic.lock')}
        onOpenMoveModal={report('topic.move')}
        onOpenMovePostsModal={report('topic.movePosts')}
        onOpenDeleteModal={report('topic.delete')}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {renderPost(POSTS.firstPost, 1, { isPinnedFirstPost: true })}
        {renderPost(POSTS.edited, 2)}
      </div>
      <TopicReplyComposer
        topic={topic}
        category={category}
        user={env.user}
        profile={env.profile}
        settings={env.settings}
        characters={characters}
        selectedCharacterId={selectedCharacterId}
        setSelectedCharacterId={setSelectedCharacterId}
        setLastSelectedMask={report('composer.mask')}
        replyContent={content}
        setReplyContent={setContent}
        guestNickname={guestNickname}
        setGuestNickname={setGuestNickname}
        submitting={false}
        draftSaving={false}
        hasDraft={false}
        handleReply={report('composer.submit')}
        handleSaveDraft={report('composer.saveDraft')}
        hasPermission={env.hasPermission}
        PERMISSIONS={env.PERMISSIONS}
        computedMaxChars={1000}
        computedMinChars={0}
        t={env.t}
        placement={{ mode: 'bottom' }}
        onResetToBottom={noop}
        onToggleCollapse={noop}
      />
      <TopicActionsBar
        currentPage={page}
        totalPages={3}
        onPageChange={(next) => setPage(next)}
        position="bottom"
        showSubscription={Boolean(env.user)}
        isSubscribed={false}
        togglingSub={false}
        onToggleSubscription={report('topic.subscription')}
        t={env.t}
      />
    </main>
  );
};

export const TopicPageStory = (controlValues, env) => (
  <TopicPageCard env={env} locked={controlValues.topicState === 'locked'} />
);

// Profile assembled from the real preview blocks (D3). Header actions
// and stats keep their production props; tab bodies are the extracted
// preview tabs with fixture rows and noop pagination/edit callbacks.
const ProfilePageCard = ({ env }) => {
  const [tab, setTab] = React.useState('about');
  const [postFilter, setPostFilter] = React.useState('all');
  const [currentPagePosts, setCurrentPagePosts] = React.useState(1);
  const [currentPageRep, setCurrentPageRep] = React.useState(1);
  const report = (name) => (...args) => env.onAction?.(name, args);
  const characters = [CHARACTER_MASKS.raven, CHARACTER_MASKS.warden].map((mask) => ({
    id: mask.id, name: mask.name, avatar_url: mask.avatar_url, status_line: '',
  }));
  const viewedProfile = { ...VIEWED_PROFILE, game_post_count: 22 };
  return (
    <main className="profile-page">
      <div className="ui-stack ui-stack--cards profile-preview-stack">
        <ProfileUserCard
          uid={viewedProfile.id}
          viewedProfile={viewedProfile}
          loading={false}
          isOwn={env.profile?.id === viewedProfile.id}
          isDeletedProfile={false}
          canEnterEditMode={false}
          embedded
          onEnterEditMode={report('profile.edit')}
        />
        <ProfileStatsCard
          viewedProfile={viewedProfile}
          loading={false}
          isLimitedProfile={false}
          isOwn={env.profile?.id === viewedProfile.id}
          isDeletedProfile={false}
          myVote={null}
          onOpenVoteModal={report('profile.vote')}
        />
        <ProfileCustomFieldsCard viewedProfile={viewedProfile} />
        <nav className="profile-segments" role="tablist" aria-label={env.t('nav.profile')}>
          {[['about', env.t('profile.tab_about')], ['characters', env.t('profile.tab_characters')], ['reputation', env.t('profile.tab_reputation')], ['posts', env.t('profile.tab_posts')]].map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} className={`profile-segments__tab ${tab === key ? 'is-active' : ''}`} onClick={() => setTab(key)}>
              <span>{label}</span>
            </button>
          ))}
        </nav>
        {tab === 'about' && <ProfileAboutTab uid={viewedProfile.id} viewedProfile={viewedProfile} />}
        {tab === 'characters' && <ProfileCharactersTab characters={characters} isOwn={false} />}
        {tab === 'reputation' && (
          <ProfileReputationTab
            uid={viewedProfile.id}
            viewedProfile={viewedProfile}
            repLogs={REPUTATION_FIXTURES}
            totalRepLogs={REPUTATION_FIXTURES.length}
            currentPageRep={currentPageRep}
            setCurrentPageRep={setCurrentPageRep}
            loadingRepLogs={false}
            repPerPage={10}
            highlightLogId={null}
            editingLogId={null}
            setEditingLogId={noop}
            editLogComment=""
            setEditLogComment={noop}
            savingLogComment={false}
            onUpdateLogComment={report('profile.repUpdate')}
            onDeleteLogComment={report('profile.repDeleteComment')}
            onDeleteRepLog={report('profile.repDelete')}
          />
        )}
        {tab === 'posts' && (
          <ProfilePostsTab
            characters={characters}
            userPosts={PROFILE_POST_FIXTURES}
            totalUserPosts={PROFILE_POST_FIXTURES.length}
            currentPagePosts={currentPagePosts}
            setCurrentPagePosts={setCurrentPagePosts}
            loadingUserPosts={false}
            postFilter={postFilter}
            setPostFilter={setPostFilter}
            postsPerPage={10}
            isDeletedProfile={false}
            canDeleteUsers={false}
            onDeleteAllPosts={report('profile.deletePosts')}
          />
        )}
      </div>
    </main>
  );
};

export const ProfilePageStory = (_controlValues, env) => <ProfilePageCard env={env} />;

// System scenarios: one control chooses the degraded/error surface.
// Banners are forced by props (no real outage, no shared poll), and the
// logout modals are the real ForumModal-based components.
const SystemScenariosCard = ({ env, mode }) => {
  const [maintenanceOpen, setMaintenanceOpen] = React.useState(mode === 'maintenance-modal');
  const [bannedOpen, setBannedOpen] = React.useState(mode === 'banned-modal');
  React.useEffect(() => { setMaintenanceOpen(mode === 'maintenance-modal'); }, [mode]);
  React.useEffect(() => { setBannedOpen(mode === 'banned-modal'); }, [mode]);
  const error = React.useMemo(() => { const e = new Error('Sandbox fixture network failure'); e.status = 0; return e; }, []);
  if (mode === 'network') {
    return <div style={{ maxWidth: 560 }}><ErrorCard error={error} onRetry={() => env.onAction?.('system.retry', {})} /></div>;
  }
  if (mode === 'banners') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        <ConnectionStatusBanner forcedDisconnected />
        <RealtimeStatusBanner uid={env.user?.uid || env.profile?.uid || USERS.player.id} forcedDegraded />
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
      <button type="button" className="ui-btn ui-btn--primary" onClick={() => setMaintenanceOpen(true)}>{env.t('sandbox.ctrl_page_system_maintenance_modal')}</button>
      <button type="button" className="ui-btn ui-btn--secondary" onClick={() => setBannedOpen(true)}>{env.t('sandbox.ctrl_page_system_banned_modal')}</button>
      <MaintenanceLogoutModal show={maintenanceOpen} onHide={() => setMaintenanceOpen(false)} />
      <BannedLogoutModal show={bannedOpen} onHide={() => setBannedOpen(false)} />
    </div>
  );
};

export const SystemScenariosStory = (controlValues, env) => (
  <SystemScenariosCard env={env} mode={controlValues.systemScenario || 'network'} />
);

// ── Notifications board (M3) ───────────────────────────────────────────────
// Real extracted toolbar/list/item inside the production page shell.
// State comes only from fixtures + the story control; every action is a
// local noop report (no subscription, no mutation, no storage).
const NotificationsBoardCard = ({ env, controlValues }) => {
  const mode = controlValues.notifState || 'loaded';
  const [readIds, setReadIds] = React.useState(new Set());
  const [deletedIds, setDeleting] = React.useState(new Set());
  const report = (name) => (...args) => env.onAction?.(name, args);
  const base = mode === 'empty' ? [] : NOTIFICATION_FIXTURES;
  const notifications = base
    .filter((n) => !deletedIds.has(n.id))
    .map((n) => ({ ...n, read: n.read || readIds.has(n.id) || mode === 'all-read' }));
  const unreadCount = mode === 'loading' ? NOTIFICATION_FIXTURES.filter((n) => !n.read).length : notifications.filter((n) => !n.read).length;
  return (
    <main id="notifications-page" className="notifications-page">
      <NotificationsToolbar
        unreadCount={unreadCount}
        hasNotifications={notifications.length > 0}
        onMarkAllRead={report('notifications.markAll')}
        onDeleteAll={report('notifications.deleteAll')}
      />
      <NotificationsList
        loading={mode === 'loading'}
        notifications={notifications}
        currentItems={notifications}
        currentPage={1}
        totalPages={1}
        itemsPerPage={15}
        deletingId={null}
        isRootAdmin={Boolean(env.isRootAdmin)}
        currentUserId={env.profile?.uid || env.user?.uid || USERS.player.id}
        onMarkRead={(e, id) => { if (e) e.stopPropagation(); setReadIds((prev) => new Set(prev).add(id)); report('notifications.markRead')(id); }}
        onDelete={(e, id) => { if (e) e.stopPropagation(); setDeleting((prev) => new Set(prev).add(id)); report('notifications.delete')(id); }}
        onPageChange={report('notifications.page')}
      />
    </main>
  );
};

export const NotificationsStory = (controlValues, env) => (
  <NotificationsBoardCard env={env} controlValues={controlValues} />
);

// ── Direct messages (M4) ───────────────────────────────────────────────────
// Real extracted chat window / conversation rows / composer on fixtures.
// No subscriptions: inbox rows and the open thread are fixture data;
// send/edit/delete/open are local noop reports only.
const DirectMessagesCard = ({ env, controlValues }) => {
  const mode = controlValues.dmState || 'inbox';
  const myUid = env.profile?.uid || env.user?.uid || USERS.player.id;
  const report = (name) => (...args) => env.onAction?.(name, args);
  const [messageText, setMessageText] = React.useState('');
  const editorRef = React.useRef(null);
  const scrollContainerRef = React.useRef(null);
  const messagesEndRef = React.useRef(null);
  const editTextareaRef = React.useRef(null);
  const [editingMsgId, setEditingMsgId] = React.useState(null);
  const [editingText, setEditingText] = React.useState('');
  const peer = USERS.moderator;
  const activePeer = { uid: peer.id, name: peer.nickname, avatar: peer.avatar_url };
  const messages = mode === 'empty-chat' ? [] : DM_MESSAGE_FIXTURES;
  if (mode === 'inbox' || mode === 'empty-inbox') {
    const rows = mode === 'empty-inbox' ? [] : DM_CONVERSATION_FIXTURES;
    return (
      <>
        <section id="dm-container" className="dm-container ui-card" data-dm-mode="inbox">
          <header id="dm-inbox-header">
            <span className="dm-inbox-header__icon" aria-hidden="true">✉</span>
            <h5 className="dm-inbox-header__title">{env.t('dm.inbox')}</h5>
          </header>
          <section id="dm-conversation-list" aria-label={env.t('dm.inbox')}>
            <div className="dm-privacy-notice"><span>{env.t('dm.privacy_notice')}</span></div>
            {rows.length === 0 ? (
              <div className="dm-empty"><p>{env.t('dm.no_conversations')}</p></div>
            ) : (
              <div className="dm-conversation-list__rows">
                {rows.map((conv) => (
                  <DmConversationRow key={conv.id} conversation={conv} myUid={myUid} onOpen={report('dm.open')} onPromptDelete={report('dm.promptDelete')} />
                ))}
              </div>
            )}
          </section>
        </section>
      </>
    );
  }
  return (
    <DmChatWindow
      mode="inbox"
      activeChatId="sbx-dm-c1"
      activePeer={activePeer}
      resolvedDesignPlaceholder={env.resolvedDesign?.placeholderNoAvatar}
      chatError={null}
      loadingChat={false}
      visibleMessages={messages}
      hasMoreOlder={false}
      loadingOlder={false}
      showScrollBottom={false}
      unreadBelowCount={0}
      onBack={report('dm.back')}
      onPromptDelete={report('dm.promptDelete')}
      onRetryChat={report('dm.retry')}
      onLoadOlder={report('dm.loadOlder')}
      onScroll={noop}
      onScrollToUnreadOrBottom={report('dm.scrollBottom')}
      scrollContainerRef={scrollContainerRef}
      messagesEndRef={messagesEndRef}
      myUid={myUid}
      profileRole={env.profile?.role}
      editingMsgId={editingMsgId}
      editingText={editingText}
      onEditingTextChange={setEditingText}
      onStartEdit={(msg) => { setEditingMsgId(msg.id); setEditingText(msg.text || ''); }}
      onCancelEdit={() => { setEditingMsgId(null); setEditingText(''); }}
      onSaveEdit={report('dm.saveEdit')}
      onDeleteMessage={report('dm.deleteMessage')}
      editTextareaRef={editTextareaRef}
      onAdjustEditHeight={noop}
      composer={(
        <DmComposer
          locked={mode === 'peer-locked'}
          lockedReason="banned"
          messageText={messageText}
          onMessageTextChange={setMessageText}
          sending={false}
          onSend={() => { report('dm.send')(messageText); setMessageText(''); editorRef.current?.focus?.(); }}
          computedMaxChars={1000}
          showDice={false}
          editorRef={editorRef}
        />
      )}
      confirmModal={null}
    />
  );
};

export const DirectMessagesStory = (controlValues, env) => (
  <DirectMessagesCard env={env} controlValues={controlValues} />
);
