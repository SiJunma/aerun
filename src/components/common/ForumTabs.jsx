import React from 'react';

/**
 * Shared page-level tab strip.
 *
 * The pages that used to hand-roll `nav nav-tabs` rendered their labels
 * straight onto the forum background photo, so an injected custom design that
 * styles Bootstrap's `.nav-link` for the dark navbar left them unreadable. The
 * strip therefore no longer borrows Bootstrap's class names at all: its own
 * semantic classes live in src/styles/ui.css, which owns the contrast-critical
 * colours:
 *   - the strip carries its own translucent surface (`.ui-tabs-wrap`);
 *   - label colours are pinned with !important so no design can override them;
 *   - the selected tab is a filled chip, not just an underline.
 *
 * @param {Array<{id: string, label: string, icon?: React.ReactNode, badge?: number}>} tabs
 * @param {string} activeId
 * @param {(id: string) => void} onChange
 * @param {string} className
 */
const ForumTabs = ({ tabs = [], activeId, onChange, className = '' }) => {
  if (tabs.length === 0) return null;

  return (
    <div className={`ui-tabs-wrap ${className}`.trim()}>
      <ul className="ui-tabs" role="tablist">
        {tabs.map(tab => {
          const isActive = tab.id === activeId;
          return (
            <li className="ui-tabs__item" key={tab.id}>
              <button
                type="button"
                role="tab"
                id={`forum-tab-${tab.id}`}
                aria-selected={isActive}
                aria-controls={`forum-tabpanel-${tab.id}`}
                className={`ui-tabs__tab${isActive ? ' is-active' : ''}`}
                onClick={() => onChange(tab.id)}
              >
                {tab.icon}
                <span>{tab.label}</span>
                {tab.badge > 0 && (
                  <span className="ui-tabs__badge">{tab.badge}</span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default ForumTabs;