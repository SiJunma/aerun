import React, { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { TooltipTrigger } from '../common/Tooltip';
import {
  Users,
  User,
  Shield,
  Layers,
  FolderTree,
  Palette,
  Settings,
  Sliders,
  FileText,
  ChevronDown,
  Menu,
  BarChart3,
  X,
  Bell,
  Image,
  Smile,
  SmilePlus,
  ToggleLeft,
  KeyRound,
  Mail,
  Send,
  DoorOpen,
  ListPlus,
  DatabaseBackup,
  CloudUpload,
  ShieldCheck,
  Coins,
  Banknote,
  ShoppingBag,
  Package,
  Zap,
  Award,
  Inbox,
  ScrollText,
  Trophy,
  Medal,
  Globe,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthProvider';
import { useI18n } from '../../contexts/I18nProvider';
import {
  ADMIN_NAV_GROUPS,
  filterNavByPermissions,
  findGroupForTab,
} from '../../config/adminNavigation';

/**
 * Admin navigation — the collapsible responsive sidebar of the admin panel.
 *
 * DOM contract for custom themes follows markdowns/TODO_THEMEABLE_SPRINT_PLAN.md:
 * - `#admin-sidebar`
 * - `.ui-sidebar`, `.ui-sidebar--collapsed`, `.ui-sidebar--expanded`
 * - `.ui-sidebar__header`, `.ui-sidebar__title`, `.ui-sidebar__toggle-btn`
 * - `.ui-sidebar__nav`, `.ui-sidebar__group`, `.ui-sidebar__group-header`
 * - `.ui-sidebar__group-chevron`, `.ui-sidebar__group-items`
 * - `.ui-nav-item`, `.ui-nav-item--active`, `.ui-nav-item__icon`, `.ui-nav-item__label`
 * - `.ui-subnav`, `.ui-subnav__item` — third-level tabs under the open section
 *   (universal: the same classes can carry a profile sub-navigation later),
 *   `data-subtab`, `.is-active`, `.is-collapsed`
 * - `.ui-offcanvas`, `.ui-offcanvas__header`, `.ui-offcanvas__title`, `.ui-offcanvas__body`
 * - `data-group`, `data-tab`, `.is-active`, `.is-collapsed`
 */

/** Icon components the navigation config may name. */
const ICON_MAP = {
  Users,
  User,
  Shield,
  Layers,
  FolderTree,
  Palette,
  Settings,
  Sliders,
  FileText,
  ChevronDown,
  Menu,
  BarChart3,
  Bell,
  Image,
  Smile,
  SmilePlus,
  ToggleLeft,
  KeyRound,
  Mail,
  Send,
  DoorOpen,
  ListPlus,
  DatabaseBackup,
  CloudUpload,
  ShieldCheck,
  Coins,
  Banknote,
  ShoppingBag,
  Package,
  Zap,
  Award,
  Inbox,
  ScrollText,
  Trophy,
  Medal,
  Globe,
};

/** Renders the icon named by the navigation config, if it is a known one. */
const NavIcon = ({ name, size = 18, className = '' }) => {
  const Icon = ICON_MAP[name];
  if (!Icon) return null;
  return <Icon size={size} className={className} aria-hidden="true" />;
};

const AdminSidebar = ({
  groups,
  activeTab,
  onSelectTab,
  activeSubTab,
  onSelectSubTab,
  onSelect,
  collapsed = false,
  onToggleCollapse,
  mobileOpen = false,
  onCloseMobile,
  // Waiting-premoderation count for the section badge (§3): the server's
  // distinct waiting items. Null/0 renders no badge.
  premoderationBadge = 0,
}) => {
  const { hasPermission, meRole } = useAuth();
  const { t } = useI18n();

  // Navigation tree filtered by the viewer's permissions
  const navGroups = useMemo(() => {
    if (groups) return groups;
    return filterNavByPermissions(ADMIN_NAV_GROUPS, hasPermission, meRole === 'root');
  }, [groups, hasPermission, meRole]);

  // Groups the viewer has folded away, keyed by group id
  const [collapsedGroups, setCollapsedGroups] = useState({});

  const activeGroupId = useMemo(
    () => findGroupForTab(navGroups, activeTab),
    [navGroups, activeTab]
  );

  // The group holding the open section must be expanded automatically
  const [prevActiveGroupId, setPrevActiveGroupId] = useState(activeGroupId);
  if (activeGroupId !== prevActiveGroupId) {
    setPrevActiveGroupId(activeGroupId);
    if (activeGroupId) {
      setCollapsedGroups((prev) =>
        prev[activeGroupId] ? { ...prev, [activeGroupId]: false } : prev
      );
    }
  }

  const toggleGroup = useCallback((groupId) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  }, []);

  const handleItemClick = useCallback(
    (tabId, hasSubTabs = false) => {
      if (onSelectTab) onSelectTab(tabId);
      if (onSelect) onSelect(tabId);
      // A section WITH third-level tabs stays open (owner): tapping the
      // section only activates it so its subnav renders underneath —
      // closing the drawer here would slam it shut before the subtab
      // could be picked. Picking the subtab (handleSubItemClick) is
      // what closes the drawer. Sections without subtabs close at once.
      if (!hasSubTabs && onCloseMobile) onCloseMobile();
    },
    [onSelectTab, onSelect, onCloseMobile]
  );

  // Native mobile drawer (was RB Offcanvas): body scroll lock + Escape to
  // close, mirroring ForumModal. The drawer is hidden at >=992px by the
  // .ui-offcanvas media rule, so this only ever shows on phones/tablets.
  useEffect(() => {
    if (!mobileOpen) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape') onCloseMobile?.();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [mobileOpen, onCloseMobile]);

  const handleSubItemClick = useCallback(
    (sub) => {
      if (onSelectSubTab) onSelectSubTab(sub);
      if (onCloseMobile) onCloseMobile();
    },
    [onSelectSubTab, onCloseMobile]
  );

  const renderNavList = (isCollapsedMode = false) => (
    <nav className="ui-sidebar__nav" aria-label={t('admin.nav.menuLabel')}>
      {navGroups.map((group) => {
        const isCollapsed = !isCollapsedMode && !!collapsedGroups[group.id];
        const groupTitle = t(group.title);

        return (
          <div
            key={group.id}
            className={`ui-stack ui-stack--xs ui-sidebar__group ${isCollapsed ? 'is-collapsed' : 'is-open'}`}
            data-group={group.id}
          >
            {!isCollapsedMode && (
              <button
                type="button"
                className="ui-sidebar__group-header"
                onClick={() => toggleGroup(group.id)}
                aria-expanded={!isCollapsed}
                aria-controls={`admin-group-${group.id}`}
              >
                <span className="ui-sidebar__group-title">
                  <NavIcon name={group.icon} size={15} className="ui-sidebar__group-icon" />
                  <span>{groupTitle}</span>
                </span>
                <ChevronDown
                  size={14}
                  className={`ui-sidebar__group-chevron ${
                    isCollapsed ? 'ui-sidebar__group-chevron--collapsed' : ''
                  }`}
                />
              </button>
            )}

            {(!isCollapsed || isCollapsedMode) && (
              <div id={`admin-group-${group.id}`} className="ui-stack ui-stack--xs ui-sidebar__group-items">
                {group.children.map((item) => {
                  const isActive = activeTab === item.path || activeTab === item.id;
                  const itemTitle = t(item.title);
                  const subTabs = item.children || [];
                  // Third-level tabs live under the open section only: the
                  // sidebar stays compact, and the parent keeps its own
                  // active state while one of its children is current.
                  const showSubNav = !isCollapsedMode && isActive && subTabs.length > 0;

                  const buttonNode = (
                    <button
                      type="button"
                      className={`ui-nav-item ${
                        isActive ? 'ui-nav-item--active is-active' : ''
                      }`}
                      data-tab={item.path}
                      onClick={() => handleItemClick(item.path, subTabs.length > 0)}
                      aria-current={isActive ? 'page' : undefined}
                      aria-expanded={subTabs.length > 0 ? showSubNav : undefined}
                    >
                      <span className="ui-nav-item__icon">
                        <NavIcon name={item.icon} size={18} />
                      </span>
                      {!isCollapsedMode && (
                        <span className="ui-truncate ui-nav-item__label">
                          {itemTitle}
                          {item.path === 'premoderation' && premoderationBadge > 0 && (
                            <span className="ui-badge ui-badge--inline ui-badge--warning admin-badge" aria-label={`${premoderationBadge} ${t('admin.premoderation.badge_label')}`}>
                              {premoderationBadge > 99 ? '99+' : premoderationBadge}
                            </span>
                          )}
                        </span>
                      )}
                    </button>
                  );

                  const subNavNode = showSubNav ? (
                    <div className="ui-subnav" aria-label={itemTitle}>
                      {subTabs.map((child) => {
                        const isSubActive = activeSubTab === child.sub;
                        return (
                          <button
                            key={child.id}
                            type="button"
                            className={`ui-nav-item ui-subnav__item ${
                              isSubActive ? 'ui-nav-item--active is-active' : ''
                            }`}
                            data-tab={item.path}
                            data-subtab={child.sub}
                            onClick={() => handleSubItemClick(child.sub)}
                            aria-current={isSubActive ? 'page' : undefined}
                          >
                            <span className="ui-nav-item__icon">
                              <NavIcon name={child.icon} size={16} />
                            </span>
                            <span className="ui-truncate ui-nav-item__label">{t(child.title)}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null;

                  if (isCollapsedMode) {
                    return (
                      <TooltipTrigger key={item.id} content={itemTitle} placement="top">
                        {buttonNode}
                      </TooltipTrigger>
                    );
                  }

                  return (
                    <Fragment key={item.id}>
                      {buttonNode}
                      {subNavNode}
                    </Fragment>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );

  return (
    <>
      {/* Desktop Sidebar */}
      <aside
        id="admin-sidebar"
        className={`ui-sidebar ${
          collapsed ? 'ui-sidebar--collapsed' : 'ui-sidebar--expanded'
        }`}
      >
        <div className="ui-sidebar__header">
          <TooltipTrigger content={collapsed ? t('common.expand') || 'Expand' : t('common.collapse') || 'Collapse'}><button
 type="button"
 className="ui-sidebar__toggle-btn"
 onClick={onToggleCollapse}
 aria-label={collapsed ? t('common.expand') || 'Expand' : t('common.collapse') || 'Collapse'}>
            <Menu size={20} />
          </button></TooltipTrigger>
          {!collapsed && (
            <h2 className="ui-sidebar__title">{t('admin.dashboard')}</h2>
          )}
        </div>

        {renderNavList(collapsed)}
      </aside>

      {/* Mobile drawer (native; was RB Offcanvas). The root carries
          .ui-offcanvas so the >=992px media rule hides the whole drawer,
          backdrop included, on desktop. */}
      {mobileOpen && (
        <div
          className="ui-offcanvas ui-offcanvas__root"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-offcanvas-title"
        >
          <div className="ui-offcanvas__backdrop" onClick={onCloseMobile} />
          <div className="ui-offcanvas__panel">
            <div className="ui-offcanvas__head ui-offcanvas__header">
              <h2 id="admin-offcanvas-title" className="ui-offcanvas__title">
                {t('admin.dashboard')}
              </h2>
              <button
                type="button"
                className="ui-offcanvas__close-btn"
                onClick={onCloseMobile}
                aria-label={t('common.close') || 'Close'}
              >
                <X size={24} />
              </button>
            </div>
            <div className="ui-offcanvas__body ui-offcanvas__body-scroll">
              {renderNavList(false)}
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default AdminSidebar;
