import React, { useMemo, useState } from 'react';
import { Search, ChevronDown, ChevronRight } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { STORY_GROUPS } from '../registry';

const SandboxSidebar = ({ stories, activeStoryId, onSelectStory }) => {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState({});

  const normalizedQuery = query.trim().toLowerCase();

  const groupedStories = useMemo(() => {
    const groupsMap = new Map();
    for (const grp of STORY_GROUPS) {
      groupsMap.set(grp.id, { ...grp, label: t(grp.labelKey), items: [] });
    }

    for (const story of stories) {
      const title = t(story.titleKey);
      const groupEntry = groupsMap.get(story.group);
      const groupLabel = groupEntry?.label || story.group;
      if (normalizedQuery) {
        const hay = `${title} ${groupLabel} ${story.id}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) continue;
      }
      if (!groupsMap.has(story.group)) {
        groupsMap.set(story.group, { id: story.group, label: groupLabel, items: [] });
      }
      groupsMap.get(story.group).items.push({ ...story, label: title });
    }

    return Array.from(groupsMap.values()).filter((g) => g.items.length > 0);
  }, [stories, normalizedQuery, t]);

  const toggleGroup = (groupId) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  return (
    <aside className="ui-sidebar asb-sidebar" aria-label={t('sandbox.sidebar_label')}>
      <div className="asb-sidebar__search">
        <div className="ui-search-field">
          <Search size={15} className="ui-search-field__icon" aria-hidden="true" />
          <input
            id="asb-story-search"
            type="search"
            className="ui-form__control"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('sandbox.search_placeholder')}
            aria-label={t('sandbox.search_placeholder')}
          />
        </div>
      </div>

      <nav className="ui-sidebar__nav asb-sidebar__tree">
        {groupedStories.length === 0 ? (
          <div className="asb-sidebar__empty">{t('sandbox.no_matching_stories')}</div>
        ) : (
          groupedStories.map((group) => {
            const isCollapsed = Boolean(collapsedGroups[group.id]) && !normalizedQuery;
            return (
              <div
                key={group.id}
                className={`ui-sidebar__group ${isCollapsed ? 'is-collapsed' : ''}`}
              >
                <button
                  type="button"
                  className="ui-sidebar__group-header"
                  aria-expanded={!isCollapsed}
                  onClick={() => toggleGroup(group.id)}
                >
                  <span className="ui-sidebar__group-title">{group.label}</span>
                  <span className="ui-sidebar__group-chevron" aria-hidden="true">
                    {isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                  </span>
                </button>
                <div className="ui-sidebar__group-items">
                  {group.items.map((story) => {
                    const isActive = story.id === activeStoryId;
                    return (
                      <button
                        key={story.id}
                        type="button"
                        className={`ui-nav-item asb-nav-item ${isActive ? 'ui-nav-item--active' : ''}`}
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => onSelectStory(story.id)}
                      >
                        <span className="ui-nav-item__label">{story.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </nav>
    </aside>
  );
};

export default SandboxSidebar;
