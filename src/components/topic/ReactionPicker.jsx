import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { Clock, RefreshCw, Search, X } from 'lucide-react';
import { useReactions } from '../../contexts/ReactionsProvider';
import { useI18n } from '../../contexts/I18nProvider';
import Button from '../common/Button';
import ForumSpinner from '../common/ForumSpinner';

const PAGE_SIZE = 60;

function localizedText(map, lang) {
  if (!map || typeof map !== 'object') return '';
  return map[lang] || map.en || map.ru || '';
}

function ReactionGlyph({ item }) {
  if (item.kind === 'unicode' || (!item.resolved_image_url && !item.image_url && item.emoji)) {
    return <span className="reaction-picker__emoji">{item.emoji}</span>;
  }
  const src = item.resolved_image_url || item.image_url;
  return (
    <img
      src={src}
      alt={item.label?.en || item.key}
      className="reaction-picker__img"
      loading="lazy"
      decoding="async"
    />
  );
}

const ReactionPicker = ({ anchorRef, onSelect, onClose }) => {
  const { t, lang } = useI18n();
  const {
    reactionGroups = [],
    reactionItems = [],
    reactionsByKey = {},
    itemsByGroup = new Map(),
    recentKeys = [],
    loading,
    error,
    refreshReactionsCatalog,
  } = useReactions() || {};

  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState('recent');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const popoverRef = useRef(null);
  const searchInputRef = useRef(null);
  const bodyRef = useRef(null);
  const sentinelRef = useRef(null);

  useLayoutEffect(() => {
    const pop = popoverRef.current;
    const anchor = anchorRef?.current;
    if (!pop || !anchor) return;

    const updatePosition = () => {
      if (window.innerWidth < 640) {
        pop.style.removeProperty('--reaction-picker-top');
        pop.style.removeProperty('--reaction-picker-left');
        return;
      }
      const rect = anchor.getBoundingClientRect();
      const popWidth = Math.min(340, window.innerWidth - 16);
      const popHeight = Math.min(380, window.innerHeight - 16);
      const margin = 8;

      let left = rect.left;
      if (left + popWidth > window.innerWidth - margin) {
        left = window.innerWidth - popWidth - margin;
      }
      if (left < margin) left = margin;

      let top = rect.bottom + 6;
      if (top + popHeight > window.innerHeight - margin) {
        const aboveTop = rect.top - popHeight - 6;
        top = aboveTop >= margin ? aboveTop : Math.max(margin, window.innerHeight - popHeight - margin);
      }

      pop.style.setProperty('--reaction-picker-top', `${Math.round(top)}px`);
      pop.style.setProperty('--reaction-picker-left', `${Math.round(left)}px`);
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [anchorRef]);

  useEffect(() => {
    if (window.innerWidth >= 640) {
      searchInputRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose?.();
      }
    };
    const onPointerDown = (e) => {
      const pop = popoverRef.current;
      const anchor = anchorRef?.current;
      if (pop?.contains(e.target) || anchor?.contains(e.target)) return;
      onClose?.();
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [anchorRef, onClose]);

  const recentItems = useMemo(
    () => recentKeys.map((k) => reactionsByKey[k]).filter(Boolean),
    [recentKeys, reactionsByKey]
  );

  const normalizedQuery = search.trim().toLowerCase();
  const filteredItems = useMemo(() => {
    if (!normalizedQuery) return [];
    return reactionItems.filter((item) => {
      const en = (item.label?.en || '').toLowerCase();
      const ru = (item.label?.ru || '').toLowerCase();
      const kw = (item.keywords || '').toLowerCase();
      const key = (item.key || '').toLowerCase();
      const emoji = (item.emoji || '').toLowerCase();
      return (
        en.includes(normalizedQuery)
        || ru.includes(normalizedQuery)
        || kw.includes(normalizedQuery)
        || key.includes(normalizedQuery)
        || emoji.includes(normalizedQuery)
      );
    });
  }, [normalizedQuery, reactionItems]);

  const activeSection = useMemo(() => {
    if (activeTab === 'recent') {
      return {
        title: t('reactions.recent'),
        items: recentItems,
      };
    }
    const grp = reactionGroups.find((g) => g.slug === activeTab);
    if (grp) {
      const grpItems = itemsByGroup.get(grp.id) || [];
      if (grpItems.length > 0) {
        return {
          title: localizedText(grp.name, lang) || grp.slug,
          items: grpItems,
        };
      }
    }
    return {
      title: t('reactions.recent'),
      items: recentItems,
    };
  }, [activeTab, recentItems, reactionGroups, itemsByGroup, lang, t]);

  const activeTotal = normalizedQuery ? filteredItems.length : activeSection.items.length;
  const effectiveVisibleCount = typeof IntersectionObserver === 'undefined'
    ? activeTotal
    : Math.min(visibleCount, activeTotal);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    const root = bodyRef.current;
    if (!sentinel || !root || effectiveVisibleCount >= activeTotal) return undefined;
    if (typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) => Math.min(prev + PAGE_SIZE, activeTotal));
        }
      },
      { root, rootMargin: '120px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [effectiveVisibleCount, activeTotal, activeTab, normalizedQuery]);

  const handleSelectTab = (tabKey) => {
    setActiveTab(tabKey);
    setVisibleCount(PAGE_SIZE);
    if (normalizedQuery) {
      setSearch('');
    }
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  };

  const handlePick = (item) => {
    onSelect?.(item.key);
    onClose?.();
  };

  const renderGrid = (list) => (
    <div className="reaction-picker__grid">
      {list.map((item) => {
        const title = localizedText(item.label, lang) || item.key;
        return (
          <button
            key={item.key}
            type="button"
            className="reaction-picker__item"
            title={title}
            aria-label={title}
            onClick={() => handlePick(item)}
          >
            <ReactionGlyph item={item} />
          </button>
        );
      })}
    </div>
  );

  return ReactDOM.createPortal(
    <div className="reaction-picker-backdrop" role="presentation">
      <div
        ref={popoverRef}
        className="reaction-picker-popover"
        role="dialog"
        aria-label={t('reactions.picker_title')}
      >
        <div className="reaction-picker__tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={!normalizedQuery && activeTab === 'recent'}
            className={`reaction-picker__tab ${!normalizedQuery && activeTab === 'recent' ? 'is-active' : ''}`}
            title={t('reactions.recent')}
            aria-label={t('reactions.recent')}
            onClick={() => handleSelectTab('recent')}
          >
            <Clock size={16} />
          </button>
          {reactionGroups.map((grp) => {
            const grpItems = itemsByGroup.get(grp.id) || [];
            if (grpItems.length === 0) return null;
            const grpName = localizedText(grp.name, lang) || grp.slug;
            return (
              <button
                key={grp.id}
                type="button"
                role="tab"
                aria-selected={!normalizedQuery && activeTab === grp.slug}
                className={`reaction-picker__tab ${!normalizedQuery && activeTab === grp.slug ? 'is-active' : ''}`}
                title={grpName}
                aria-label={grpName}
                onClick={() => handleSelectTab(grp.slug)}
              >
                <span>{grp.icon || '✨'}</span>
              </button>
            );
          })}
          <button
            type="button"
            className="reaction-picker__close"
            aria-label={t('common.close')}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="reaction-picker__search">
          <Search size={15} className="reaction-picker__search-icon" aria-hidden="true" />
          <input
            ref={searchInputRef}
            type="text"
            className="reaction-picker__search-input"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setVisibleCount(PAGE_SIZE);
              if (bodyRef.current) {
                bodyRef.current.scrollTop = 0;
              }
            }}
            placeholder={t('reactions.search_placeholder')}
            aria-label={t('reactions.search_placeholder')}
          />
          {search && (
            <button
              type="button"
              className="reaction-picker__search-clear"
              aria-label={t('common.clear')}
              onClick={() => {
                setSearch('');
                setVisibleCount(PAGE_SIZE);
                if (bodyRef.current) {
                  bodyRef.current.scrollTop = 0;
                }
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div ref={bodyRef} className="reaction-picker__body">
          {loading && reactionItems.length === 0 && (
            <div className="reaction-picker__state">
              <ForumSpinner size="sm" />
              <span>{t('common.loading')}</span>
            </div>
          )}

          {!loading && error && reactionItems.length === 0 && (
            <div className="reaction-picker__state">
              <span className="reaction-picker__error-text">{t('reactions.load_error')}</span>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RefreshCw size={14} />}
                onClick={refreshReactionsCatalog}
              >
                {t('post_voters.retry')}
              </Button>
            </div>
          )}

          {!loading && !error && reactionItems.length === 0 && (
            <div className="reaction-picker__state">
              <span>{t('reactions.empty')}</span>
            </div>
          )}

          {normalizedQuery ? (
            filteredItems.length > 0 ? (
              <div className="reaction-picker__section">
                <div className="reaction-picker__section-title">
                  {t('reactions.search_results', { count: filteredItems.length })}
                </div>
                {renderGrid(filteredItems.slice(0, effectiveVisibleCount))}
                {effectiveVisibleCount < filteredItems.length && (
                  <div ref={sentinelRef} className="reaction-picker__sentinel" aria-hidden="true" />
                )}
              </div>
            ) : (
              <div className="reaction-picker__state">
                <span>{t('reactions.empty')}</span>
              </div>
            )
          ) : (
            activeSection.items.length > 0 && (
              <div className="reaction-picker__section">
                <div className="reaction-picker__section-title">{activeSection.title}</div>
                {renderGrid(activeSection.items.slice(0, effectiveVisibleCount))}
                {effectiveVisibleCount < activeSection.items.length && (
                  <div ref={sentinelRef} className="reaction-picker__sentinel" aria-hidden="true" />
                )}
              </div>
            )
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default ReactionPicker;
