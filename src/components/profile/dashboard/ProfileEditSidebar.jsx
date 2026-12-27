import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { TooltipTrigger } from '../../common/Tooltip';
import {
  Eye,
  User,
  UserCheck,
  Users,
  ClipboardList,
  Palette,
  Bell,
  ShieldCheck,
  ShieldAlert,
  TrendingUp,
  Settings,
  Coins,
  Package,
  Medal,
  Shield,
  UserX,
  FileText,
  Folder,
  ChevronDown,
  Menu,
  X,
} from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { findGroupForProfileTab } from '../../../config/profileNavigation';

const ICON_MAP = {
  Eye,
  User,
  UserCheck,
  Users,
  ClipboardList,
  Palette,
  Bell,
  ShieldCheck,
  ShieldAlert,
  TrendingUp,
  Settings,
  Coins,
  Package,
  Medal,
  Shield,
  UserX,
  FileText,
  Folder,
};

const NavIcon = ({ name, size = 18, className = '' }) => {
  const Icon = ICON_MAP[name];
  if (!Icon) return null;
  return <Icon size={size} className={className} aria-hidden="true" />;
};

/**
 * ProfileEditSidebar — collapsible desktop sidebar + mobile drawer for the
 * Profile Edit Dashboard, built on shared `.ui-sidebar` / `.ui-nav-item` /
 * `.ui-offcanvas` primitives.
 */
const ProfileEditSidebar = ({
  groups,
  activeTab,
  onSelectTab,
  isOwn,
  collapsed = false,
  onToggleCollapse,
  mobileOpen = false,
  onCloseMobile,
}) => {
  const { t } = useI18n();
  const [collapsedGroups, setCollapsedGroups] = useState({});

  const activeGroupId = useMemo(
    () => findGroupForProfileTab(groups, activeTab),
    [groups, activeTab]
  );

  const [prevActiveGroupId, setPrevActiveGroupId] = useState(activeGroupId);
  if (activeGroupId !== prevActiveGroupId) {
    setPrevActiveGroupId(activeGroupId);
    if (activeGroupId) {
      setCollapsedGroups((prev) =>
        prev[activeGroupId] ? { ...prev, [activeGroupId]: false } : prev
      );
    }
  }

  useEffect(() => {
    if (!mobileOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && onCloseMobile) onCloseMobile();
    };
    const handleResize = () => {
      if (window.innerWidth >= 992 && onCloseMobile) onCloseMobile();
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [mobileOpen, onCloseMobile]);

  const toggleGroup = useCallback((groupId) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  }, []);

  const handleItemClick = useCallback(
    (tabPath) => {
      if (onSelectTab) onSelectTab(tabPath);
      if (onCloseMobile) onCloseMobile();
    },
    [onSelectTab, onCloseMobile]
  );

  const sidebarTitle = isOwn
    ? t('profile.nav.dashboardTitle')
    : t('profile.nav.moderationTitle');

  const renderNavList = (isCollapsedMode = false) => (
    <nav className="ui-sidebar__nav" aria-label={t('profile.nav.menuLabel')}>
      {(groups || []).map((group) => {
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
                aria-controls={`profile-group-${group.id}`}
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
              <div id={`profile-group-${group.id}`} className="ui-stack ui-stack--xs ui-sidebar__group-items">
                {group.children.map((item) => {
                  const isActive = activeTab === item.path || activeTab === item.id;
                  const itemTitle = t(item.title);

                  return (
                    <TooltipTrigger
                      key={item.id}
                      content={isCollapsedMode ? itemTitle : undefined}
                    >
                      <button
                        type="button"
                        className={`ui-nav-item ${isActive ? 'ui-nav-item--active is-active' : ''}`}
                        data-tab={item.path}
                        onClick={() => handleItemClick(item.path)}
                        aria-current={isActive ? 'page' : undefined}
                        aria-label={isCollapsedMode ? itemTitle : undefined}
                      >
                        <span className="ui-nav-item__icon">
                          <NavIcon name={item.icon} size={18} />
                        </span>
                        {!isCollapsedMode && (
                          <span className="ui-truncate ui-nav-item__label">{itemTitle}</span>
                        )}
                      </button>
                    </TooltipTrigger>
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
      <aside
        id="profile-sidebar"
        className={`ui-sidebar profile-sidebar ${
          collapsed ? 'ui-sidebar--collapsed' : 'ui-sidebar--expanded'
        }`}
      >
        <div className="ui-sidebar__header">
          <TooltipTrigger content={collapsed ? t('common.expand') : t('common.collapse')}><button
 type="button"
 className="ui-sidebar__toggle-btn"
 onClick={onToggleCollapse}
 aria-label={collapsed ? t('common.expand') : t('common.collapse')}>
            <Menu size={20} />
          </button></TooltipTrigger>
          {!collapsed && (
            <h2 className="ui-sidebar__title">{sidebarTitle}</h2>
          )}
        </div>

        {renderNavList(collapsed)}
      </aside>

      {mobileOpen && (
        <>
          <div
            className="profile-offcanvas-backdrop"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div
            className="ui-offcanvas profile-offcanvas"
            role="dialog"
            aria-modal="true"
            aria-labelledby="profile-offcanvas-title"
          >
            <div className="ui-offcanvas__header profile-offcanvas__header">
              <div id="profile-offcanvas-title" className="ui-offcanvas__title">
                {sidebarTitle}
              </div>
              <button
                type="button"
                className="ui-btn ui-btn--ghost ui-btn--icon"
                onClick={onCloseMobile}
                aria-label={t('common.close')}
              >
                <X size={18} />
              </button>
            </div>
            <div className="ui-offcanvas__body">
              {renderNavList(false)}
            </div>
          </div>
        </>
      )}
    </>
  );
};

export default ProfileEditSidebar;
