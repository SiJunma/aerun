import React, { useCallback, useMemo, useState } from 'react';
import { Offcanvas, OverlayTrigger, Tooltip } from 'react-bootstrap';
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
  Bell,
  Image,
  Smile,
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
  onSelect,
  collapsed = false,
  onToggleCollapse,
  mobileOpen = false,
  onCloseMobile,
}) => {
  const { hasPermission } = useAuth();
  const { t } = useI18n();

  // Navigation tree filtered by the viewer's permissions
  const navGroups = useMemo(() => {
    if (groups && groups.length > 0) return groups;
    return filterNavByPermissions(ADMIN_NAV_GROUPS, hasPermission);
  }, [groups, hasPermission]);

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
    (tabId) => {
      if (onSelectTab) onSelectTab(tabId);
      if (onSelect) onSelect(tabId);
      if (onCloseMobile) onCloseMobile();
    },
    [onSelectTab, onSelect, onCloseMobile]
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

                  const buttonNode = (
                    <button
                      key={item.id}
                      type="button"
                      className={`ui-nav-item ${
                        isActive ? 'ui-nav-item--active is-active' : ''
                      }`}
                      data-tab={item.path}
                      onClick={() => handleItemClick(item.path)}
                      aria-current={isActive ? 'page' : undefined}
                    >
                      <span className="ui-nav-item__icon">
                        <NavIcon name={item.icon} size={18} />
                      </span>
                      {!isCollapsedMode && (
                        <span className="ui-truncate ui-nav-item__label">{itemTitle}</span>
                      )}
                    </button>
                  );

                  if (isCollapsedMode) {
                    return (
                      <OverlayTrigger
                        key={item.id}
                        placement="right"
                        overlay={<Tooltip id={`tooltip-${item.id}`}>{itemTitle}</Tooltip>}
                      >
                        {buttonNode}
                      </OverlayTrigger>
                    );
                  }

                  return buttonNode;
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
          <button
            type="button"
            className="ui-sidebar__toggle-btn"
            onClick={onToggleCollapse}
            title={collapsed ? t('common.expand') || 'Expand' : t('common.collapse') || 'Collapse'}
            aria-label={collapsed ? t('common.expand') || 'Expand' : t('common.collapse') || 'Collapse'}
          >
            <Menu size={20} />
          </button>
          {!collapsed && (
            <h2 className="ui-sidebar__title">{t('admin.dashboard')}</h2>
          )}
        </div>

        {renderNavList(collapsed)}
      </aside>

      {/* Mobile Drawer (Offcanvas) */}
      <Offcanvas
        show={mobileOpen}
        onHide={onCloseMobile}
        className="ui-offcanvas"
        placement="start"
        aria-labelledby="admin-offcanvas-title"
      >
        <Offcanvas.Header closeButton className="ui-offcanvas__header">
          <Offcanvas.Title id="admin-offcanvas-title" className="ui-offcanvas__title">
            {t('admin.dashboard')}
          </Offcanvas.Title>
        </Offcanvas.Header>
        <Offcanvas.Body className="ui-offcanvas__body">
          {renderNavList(false)}
        </Offcanvas.Body>
      </Offcanvas>
    </>
  );
};

export default AdminSidebar;
