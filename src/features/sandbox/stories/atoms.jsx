import React from 'react';
import { Search, Star, MessagesSquare, Inbox } from 'lucide-react';
import { Button } from '../../../components/common/Button';
import ForumBreadcrumbs from '../../../components/common/ForumBreadcrumbs';
import ForumPagination from '../../../components/common/ForumPagination';
import ForumRoleBadge from '../../../components/common/ForumRoleBadge';
import ForumAuthorAvatar from '../../../components/common/ForumAuthorAvatar';
import ForumAuthorName from '../../../components/common/ForumAuthorName';
import LastPostInfo from '../../../components/common/LastPostInfo';
import Timestamp from '../../../components/common/Timestamp';
import Skeleton from '../../../components/common/Skeleton';
import ForumEmptyState from '../../../components/common/ForumEmptyState';
import ForumSpinner from '../../../components/common/ForumSpinner';
import ErrorCard from '../../../components/common/ErrorCard';
import { CustomSelect } from '../../../components/common/CustomSelect';
import ForumTabs from '../../../components/common/ForumTabs';
import ConfirmModal from '../../../components/common/ConfirmModal';
import ForumModal from '../../../components/common/ForumModal';
import { TooltipTrigger } from '../../../components/common/Tooltip';
import { USERS, CHARACTER_MASKS, CUSTOM_ROLE_FIXTURE } from '../fixtures/users';
import { TOPICS } from '../fixtures/topics';

const noop = () => {};
const AUTHOR_WRAP = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '1rem 1.5rem',
};
const CHIP = { display: 'inline-flex', alignItems: 'center', gap: '0.5rem' };

const toAuthorRef = (u, extra = {}) => ({
  kind: 'account',
  user_id: u.id,
  display_name: u.nickname,
  avatar_url: u.avatar_url,
  ...extra,
});

// ── Buttons ────────────────────────────────────────────────────────────────
// Real Button variants (primary/secondary/ghost/filled/danger + sizes +
// iconOnly/loading/disabled props) plus the .ui-btn--activate /
// --deactivate / --preview modifiers shown as markup (plan S4).
export const ButtonsStory = (controlValues, env) => {
  const { t } = env;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
      <div style={AUTHOR_WRAP}>
        <Button variant="primary" onClick={noop}>{t('sandbox.ctrl_btn_primary')}</Button>
        <Button variant="secondary" onClick={noop}>{t('sandbox.ctrl_btn_secondary')}</Button>
        <Button variant="ghost" onClick={noop}>{t('sandbox.ctrl_btn_ghost')}</Button>
        <Button variant="filled" onClick={noop}>{t('sandbox.ctrl_btn_filled')}</Button>
        <Button variant="danger" onClick={noop}>{t('sandbox.ctrl_btn_danger')}</Button>
      </div>
      <div style={AUTHOR_WRAP}>
        <Button variant="primary" size="sm" onClick={noop}>{t('sandbox.ctrl_btn_sm')}</Button>
        <Button variant="primary" iconOnly leftIcon={<Search size={16} aria-hidden="true" />} onClick={noop}>{t('sandbox.ctrl_btn_icon')}</Button>
        <Button variant="primary" disabled onClick={noop}>{t('sandbox.ctrl_btn_disabled')}</Button>
        <Button variant="primary" loading onClick={noop}>{t('sandbox.ctrl_btn_loading')}</Button>
      </div>
      <div style={AUTHOR_WRAP}>
        <button type="button" className="ui-btn ui-btn--activate" onClick={noop}>{t('sandbox.ctrl_btn_activate')}</button>
        <button type="button" className="ui-btn ui-btn--deactivate" onClick={noop}>{t('sandbox.ctrl_btn_deactivate')}</button>
        <button type="button" className="ui-btn ui-btn--preview" onClick={noop}>{t('sandbox.ctrl_btn_preview')}</button>
      </div>
    </div>
  );
};

// ── Breadcrumbs ────────────────────────────────────────────────────────────
// ForumBreadcrumbs always prepends the forum-name crumb itself, so the
// fixture lists are the page crumbs after it: 1 = home row only in
// practice (empty tail), 3 and 5 with long labels.
export const BreadcrumbsStory = (controlValues, env) => {
  const { t, lang } = env;
  const L = (ru, en) => (lang === 'en' ? en : ru);
  const longTail = [
    { label: L('Хроники Серебряного шпиля и северных перевалов', 'Chronicles of the Silver Spire and the Northern Passes'), to: '/category/sbx-cat-tavern' },
    { label: L('Зимнее солнцестояние: поход к обсидиановым вратам', 'Winter Solstice: the Expedition to the Obsidian Gate'), to: '/topic/sbx-topic-pinned' },
  ];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
      <ForumBreadcrumbs items={[]} />
      <ForumBreadcrumbs items={[
        { label: L('Северные земли', 'Northern Lands'), to: '/category/sbx-cat-tavern', active: true },
        ...longTail,
      ]} />
      <ForumBreadcrumbs items={[
        { label: L('Северные земли', 'Northern Lands'), to: '/category/sbx-cat-tavern' },
        { label: L('Таверна «Серебряный шпиль»', 'The Silver Spire Tavern'), to: '/category/sbx-cat-tavern' },
        { label: L('Хроники', 'Chronicles'), to: '/category/sbx-cat-tavern' },
        ...longTail,
        { label: L('Обсуждение маршрута', 'Route discussion'), active: true },
      ]} />
      <span style={{ fontSize: 14 }}>{t('sandbox.story_atom_breadcrumbs')}</span>
    </div>
  );
};

// ── Pagination ─────────────────────────────────────────────────────────────
export const PaginationStory = (controlValues, env) => {
  const { t } = env;
  const position = controlValues.pagePosition || 'middle';
  const currentPage = position === 'first' ? 1 : position === 'last' ? 42 : 21;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
      <ForumPagination currentPage={2} totalPages={3} onPageChange={noop} />
      <ForumPagination currentPage={currentPage} totalPages={42} onPageChange={noop} />
      <span style={{ fontSize: 14 }}>{t(`sandbox.ctrl_page_${position}`)}</span>
    </div>
  );
};

// ── Role badges ────────────────────────────────────────────────────────────
// System roles resolve through DEFAULT_ROLES; root (chief admin) resolves
// by email-compare in resolveUserRole, hence userEmail. The custom role
// resolves through the mock `roles` list (CUSTOM_ROLE_FIXTURE).
export const RoleBadgesStory = (_controlValues, _env) => {
  const rows = [
    { roleId: 'root', email: 'chief@sandbox.local' },
    { roleId: 'admin' },
    { roleId: 'moderator' },
    { roleId: 'player' },
    { roleId: 'spectator' },
    { roleId: CUSTOM_ROLE_FIXTURE.id },
    { roleId: 'player', status: 'pending' },
    { roleId: 'player', status: 'banned' },
    { roleId: 'player', isDeleted: true },
  ];
  return (
    <div style={AUTHOR_WRAP}>
      {rows.map((row, i) => (
        <ForumRoleBadge
          key={`${row.roleId}-${row.status || ''}-${i}`}
          roleId={row.roleId}
          status={row.status}
          userEmail={row.email}
          isDeleted={row.isDeleted}
        />
      ))}
    </div>
  );
};

// ── Author avatar & name ───────────────────────────────────────────────────
// USERS.noAvatar carries an empty avatar_url and the sandbox settings
// supply a LOCAL (data-URI) placeholder, so the component's fallback
// never reaches DiceBear. Mask = AuthorRef with character_id +
// is_character; names cover the 64-char boundary and special chars.
export const AuthorStory = (_controlValues, _env) => {
  const maskRef = {
    kind: 'account',
    user_id: USERS.player.id,
    character_id: CHARACTER_MASKS.raven.id,
    is_character: true,
    display_name: CHARACTER_MASKS.raven.name,
    avatar_url: CHARACTER_MASKS.raven.avatar_url,
  };
  const rows = [
    { author: toAuthorRef(USERS.player), isOnline: true, size: 64 },
    { author: toAuthorRef(USERS.noAvatar), isOnline: false, size: 64 },
    { author: maskRef, isOnline: true, size: 64 },
    { author: toAuthorRef(USERS.longNickname), isOnline: false, size: 48 },
    { author: toAuthorRef(USERS.specialChars), isOnline: false, size: 48 },
    { author: toAuthorRef(USERS.guest || USERS.spectator), isOnline: false, size: 48 },
  ];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
      {rows.map((row, i) => (
        <span key={i} style={CHIP}>
          <ForumAuthorAvatar
            author={row.author}
            userId={row.author.user_id}
            characterId={row.author.character_id}
            isCharacter={row.author.is_character}
            initialAvatar={row.author.avatar_url}
            fallbackName={row.author.display_name}
            size={row.size}
            isOnline={row.isOnline}
          />
          <ForumAuthorName author={row.author} />
        </span>
      ))}
    </div>
  );
};

// ── Last post info ─────────────────────────────────────────────────────────
// Dates are computed from "now" so the row reads like the live forum.
export const LastPostStory = (_controlValues, _env) => {
  const now = Date.now();
  const rows = [
    { topicId: TOPICS.pinned.id, lastPostAt: new Date(now - 5 * 60_000).toISOString(), author: toAuthorRef(USERS.moderator), hasUnread: true },
    { topicId: TOPICS.unread.id, lastPostAt: new Date(now - 26 * 3_600_000).toISOString(), author: toAuthorRef(USERS.player), hasUnread: false },
    { topicId: TOPICS.guestAuthor.id, lastPostAt: null, author: null, hasUnread: false },
  ];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
      {rows.map((row, i) => (
        <LastPostInfo key={i} {...row} />
      ))}
    </div>
  );
};

// ── Timestamp ──────────────────────────────────────────────────────────────
// Dates are computed from "now" (fixture), never hardcoded: just now,
// minutes ago, yesterday, and a year ago (absolute format).
export const TimestampStory = (_controlValues, _env) => {
  const now = Date.now();
  const rows = [
    { offsetMs: 30_000 },
    { offsetMs: 12 * 60_000 },
    { offsetMs: 26 * 3_600_000 },
    { offsetMs: 400 * 24 * 3_600_000 },
  ];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
      {rows.map((row, i) => (
        <Timestamp key={i} date={new Date(now - row.offsetMs).toISOString()} />
      ))}
    </div>
  );
};

// ── Skeleton ───────────────────────────────────────────────────────────────
export const SkeletonStory = () => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem', maxWidth: 480 }}>
    <Skeleton variant="text" count={3} />
    <span style={CHIP}>
      <Skeleton variant="avatar" width={48} height={48} />
      <Skeleton variant="circle" width={40} height={40} />
      <Skeleton variant="badge" width={72} height={22} />
    </span>
    <Skeleton variant="rect" width="100%" height={90} />
  </div>
);

// ── Empty state ────────────────────────────────────────────────────────────
export const EmptyStateStory = (_controlValues, env) => (
  <ForumEmptyState
    icon={Inbox}
    title={env.t('sandbox.story_atom_empty_state')}
    description={env.t('sandbox.ctrl_modal_body')}
  />
);

// ── Spinner ────────────────────────────────────────────────────────────────
export const SpinnerStory = (_controlValues, _env) => (
  <div style={AUTHOR_WRAP}>
    <ForumSpinner size="sm" />
    <ForumSpinner size="md" />
    <ForumSpinner size="lg" />
    <ForumSpinner variant="block" size="lg" labelKey="sandbox.story_atom_spinner" />
  </div>
);

// ── Error card ─────────────────────────────────────────────────────────────
// The in-component "Reload page" button is a real reload — in the sandbox
// it reloads the shell (acceptable: the designer lands back on the same
// card). Retry is the story noop → env.onAction report.
export const ErrorCardStory = (controlValues, env) => {
  const withRetry = controlValues.withRetry !== 'no';
  const withDetails = controlValues.withDetails !== 'no';
  const error = new Error('Sandbox fixture failure (simulated)');
  error.status = 500;
  return (
    <div style={{ maxWidth: 560 }}>
      <ErrorCard
        error={error}
        onRetry={withRetry ? () => env.onAction?.('errorcard.retry', {}) : undefined}
        hideTechnicalDetails={!withDetails}
      />
    </div>
  );
};

// ── Custom select ──────────────────────────────────────────────────────────
// Closed by default; the story opens it on the in-canvas button only.
// Component state lives in the instance (component, not a render fn).
const CustomSelectCard = ({ env }) => {
  const [value, setValue] = React.useState('');
  const { t } = env;
  const options = [
    { value: 'tavern', label: t('sandbox.ctrl_select_tavern') },
    { value: 'harbor', label: t('sandbox.ctrl_select_harbor') },
    { value: 'archive', label: t('sandbox.ctrl_select_archive') },
  ];
  return (
    <CustomSelect
      value={value}
      onChange={(next) => { setValue(next); env.onAction?.('select.change', { value: next }); }}
      options={options}
      placeholder={t('sandbox.ctrl_select_placeholder')}
      ariaLabel={t('sandbox.ctrl_select_placeholder')}
    />
  );
};
export const CustomSelectStory = (controlValues, env) => <CustomSelectCard env={env} />;

// ── Tabs ───────────────────────────────────────────────────────────────────
const TabsCard = ({ env }) => {
  const [activeId, setActiveId] = React.useState('topics');
  const { t } = env;
  const tabs = [
    { id: 'topics', label: t('sandbox.ctrl_tab_topics') },
    { id: 'members', label: t('sandbox.ctrl_tab_members'), badge: 3 },
    { id: 'settings', label: t('sandbox.ctrl_tab_settings') },
  ];
  return (
    <ForumTabs
      tabs={tabs}
      activeId={activeId}
      onChange={(id) => { setActiveId(id); env.onAction?.('tabs.change', { id }); }}
    />
  );
};
export const TabsStory = (controlValues, env) => <TabsCard env={env} />;

// ── Modals ──────────────────────────────────────────────────────────────────
// ForumModal portals through PortalTargetContext (canvas body in the
// sandbox). Nested shows the stack contract: Escape closes only the top.
const ModalsCard = ({ env }) => {
  const [open, setOpen] = React.useState(false);
  const [nestedOpen, setNestedOpen] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const { t } = env;
  return (
    <div style={AUTHOR_WRAP}>
      <Button variant="primary" onClick={() => setOpen(true)}>{t('sandbox.ctrl_open_modal')}</Button>
      <Button variant="secondary" onClick={() => setConfirmOpen(true)}>{t('sandbox.ctrl_open_confirm')}</Button>

      <ForumModal show={open} onHide={() => setOpen(false)} title={t('sandbox.ctrl_modal_title')}>
        <p style={{ fontSize: 14 }}>{t('sandbox.ctrl_modal_body')}</p>
        <Button variant="ghost" onClick={() => setNestedOpen(true)}>{t('sandbox.ctrl_open_nested')}</Button>
      </ForumModal>

      <ForumModal show={nestedOpen} onHide={() => setNestedOpen(false)} title={t('sandbox.ctrl_modal_nested_title')}>
        <p style={{ fontSize: 14 }}>{t('sandbox.ctrl_modal_nested_body')}</p>
      </ForumModal>

      <ConfirmModal
        show={confirmOpen}
        onHide={() => setConfirmOpen(false)}
        onConfirm={() => env.onAction?.('confirm.accept', {})}
        title={t('sandbox.ctrl_confirm_title')}
        message={t('sandbox.ctrl_confirm_message')}
      />
    </div>
  );
};
export const ModalsStory = (controlValues, env) => <ModalsCard env={env} />;

// ── Toast & tooltip ────────────────────────────────────────────────────────
// ToastProvider inside the sandbox context portals to the canvas body;
// TooltipTrigger does the same. Both must render INSIDE the iframe.
export const ToastTooltipStory = (controlValues, env) => {
  const { t, showToast } = env;
  return (
    <div style={AUTHOR_WRAP}>
      <Button
        variant="primary"
        onClick={() => showToast?.(t('sandbox.ctrl_toast_text'), 'success')}
      >
        {t('sandbox.ctrl_show_toast')}
      </Button>
      <TooltipTrigger content={t('sandbox.ctrl_tooltip_text')}>
        <Button variant="secondary" onClick={noop}>
          <Star size={15} aria-hidden="true" /> {t('sandbox.ctrl_tooltip_text')}
        </Button>
      </TooltipTrigger>
      <span style={CHIP}>
        <MessagesSquare size={16} aria-hidden="true" />
        <span style={{ fontSize: 14 }}>{t('sandbox.story_atom_toast_tooltip')}</span>
      </span>
    </div>
  );
};

