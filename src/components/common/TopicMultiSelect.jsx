import React, { useRef, useState } from 'react';
import { FileText, X } from 'lucide-react';
import { TooltipTrigger } from './Tooltip';
import { searchForum } from '../../api/search';
import { resolveField } from '../../utils/text';

/**
 * TopicMultiSelect — the topic twin of UserMultiSelect: a title search
 * field (`/api/aerun/search?in=title&as=topics`) with removable chips
 * for the picked topics. The parent owns the selection and decides
 * what saving it means; already-saved topics are excluded through
 * `excludeIds` so the picker never offers a duplicate.
 */
export default function TopicMultiSelect({
  selectedTopics = [],
  onChange,
  excludeIds = [],
  placeholder = '',
  inputId = 'topic-multi-select-input',
  disabled = false,
  lang,
  t,
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const searchTokenRef = useRef(0);

  const selectedIds = new Set(selectedTopics.map((topic) => topic.id));
  const excluded = new Set(excludeIds);

  const handleSearchChange = async (value) => {
    setQuery(value);
    const trimmed = value.trim();
    const token = ++searchTokenRef.current;
    if (trimmed.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    try {
      // The FTS index matches whole words; a picker types prefixes,
      // so every term gets the trailing-* prefix marker.
      const prefixQuery = trimmed.split(/\s+/)
        .map((word) => `${word.replace(/\*+$/, '')}*`)
        .join(' ');
      const res = await searchForum({
        q: prefixQuery, in: 'title', as: 'topics', limit: 8, sort: 'relevance',
      });
      if (searchTokenRef.current !== token) return;
      setResults(Array.isArray(res?.items) ? res.items : []);
    } catch {
      if (searchTokenRef.current === token) setResults([]);
    } finally {
      if (searchTokenRef.current === token) setSearching(false);
    }
  };

  const handleAddTopic = (topic) => {
    if (!topic?.id || selectedIds.has(topic.id) || excluded.has(topic.id)) return;
    onChange?.([
      ...selectedTopics,
      {
        id: topic.id,
        title: topic.title || topic.id,
        category_name: topic.category_name || null,
      },
    ]);
    setQuery('');
    setResults([]);
  };

  const visibleResults = results.filter(
    (topic) => topic?.id && !selectedIds.has(topic.id) && !excluded.has(topic.id),
  );

  return (
    <div className="ui-user-multi">
      <input
        type="text"
        id={inputId}
        className="ui-form__control ui-user-multi__input"
        value={query}
        onChange={(e) => handleSearchChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
        disabled={disabled}
      />
      {searching && visibleResults.length === 0 && (
        <div className="ui-form__hint ui-user-multi__hint">
          {t?.('editor.hide_searching') || 'Searching...'}
        </div>
      )}
      {visibleResults.length > 0 && (
        <div className="ui-user-multi__dropdown" role="listbox">
          {visibleResults.map((topic) => (
            <button
              key={topic.id}
              type="button"
              className="ui-user-multi__option"
              onClick={() => handleAddTopic(topic)}
            >
              <FileText size={16} aria-hidden="true" />
              <span className="ui-user-multi__option-name">
                {topic.title}
                {resolveField(topic.category_name, lang) && (
                  <span className="ui-muted"> · {resolveField(topic.category_name, lang)}</span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
      {selectedTopics.length > 0 && (
        <div className="ui-user-multi__chips">
          {selectedTopics.map((topic) => (
            <span key={topic.id} className="ui-user-multi__chip">
              <FileText size={14} aria-hidden="true" />
              <span className="ui-user-multi__chip-name">{topic.title}</span>
              {!disabled && (
                <TooltipTrigger content={t?.('common.remove') || 'Remove'}>
                  <button
                    type="button"
                    className="ui-user-multi__chip-remove"
                    onClick={() => onChange?.(selectedTopics.filter((x) => x.id !== topic.id))}
                    aria-label={t?.('common.remove') || 'Remove'}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </TooltipTrigger>
              )}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
