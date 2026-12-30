// @ts-check
import React, { useEffect, useRef, useState } from 'react';
import { TooltipTrigger } from './Tooltip';
import { X } from 'lucide-react';
import { sendApi } from '../../api/pocketbase';
import { useDesign } from '../../contexts/DesignProvider';
import { identityAvatar, resolveAvatarUrl } from '../../utils/identity';

/** @typedef {import('../../contracts/topic-selects').SelectedUser} SelectedUser */

/**
 * UserMultiSelect — shared user picker with search (`/api/aerun/users/search?q=`)
 * and removable user chips (avatar + nickname). Used both in RichEditor's
 * multi-addressee [hide] modal and in the topic's allowed-posters list.
 * @param {{
 *   selectedUsers?: SelectedUser[],
 *   onChange?: (users: SelectedUser[]) => void,
 *   lockedUserIds?: string[],
 *   placeholder?: string,
 *   inputId?: string,
 *   disabled?: boolean,
 *   searchUsers?: (query: string) => Promise<SelectedUser[]>,
 *   minLength?: number,
 *   t?: (key: string) => string
 * }} props
 */
export default function UserMultiSelect({
  selectedUsers = [],
  onChange,
  lockedUserIds = [],
  placeholder = '',
  inputId = 'user-multi-select-input',
  disabled = false,
  searchUsers,
  minLength = 2,
  t,
}) {
  const { resolvedDesign } = useDesign() || {};
  const [query, setQuery] = useState('');
  /** @type {SelectedUser[]} */
  const initialResults = [];
  const [results, setResults] = useState(initialResults);
  const [searching, setSearching] = useState(false);

  const selectedIds = new Set(selectedUsers.map((u) => u.id));
  const lockedSet = new Set(lockedUserIds);

  // Debounced, sequence-guarded search: a slow earlier response must
  // never overwrite a newer query's results (that read as the dropdown
  // flashing open and vanishing), and previous results stay visible
  // while the next read is in flight instead of blinking out.
  const searchSeq = useRef(0);
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < minLength) {
      searchSeq.current += 1;
      setResults([]);
      setSearching(false);
      return undefined;
    }
    const seq = ++searchSeq.current;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const items = searchUsers
          ? await searchUsers(trimmed)
          : (await sendApi(`/api/aerun/users/search?q=${encodeURIComponent(trimmed)}`))?.items || [];
        if (searchSeq.current !== seq) return;
        setResults(Array.isArray(items) ? items : []);
      } catch {
        if (searchSeq.current === seq) setResults([]);
      } finally {
        if (searchSeq.current === seq) setSearching(false);
      }
    }, 200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, minLength]);

  /** @param {string} value */
  const handleSearchChange = (value) => setQuery(value);

  /** @param {SelectedUser} u */
  const handleAddUser = (u) => {
    if (!u?.id || selectedIds.has(u.id)) return;
    onChange?.([
      ...selectedUsers,
      {
        id: u.id,
        nickname: u.nickname || u.id,
        avatar_url: u.avatar_url || '',
        role: u.role || '',
      },
    ]);
    setQuery('');
    setResults([]);
  };

  /** @param {string} uid */
  const handleRemoveUser = (uid) => {
    if (disabled || lockedSet.has(uid)) return;
    onChange?.(selectedUsers.filter((u) => u.id !== uid));
  };

  /** @param {SelectedUser} u */
  const renderAvatar = (u) => {
    const src = u.avatar_url
      ? resolveAvatarUrl(u.avatar_url)
      : identityAvatar({
          name: u.nickname || '',
          avatar: '',
          customPlaceholder: resolvedDesign?.placeholderNoAvatar,
          size: 24,
        });
    return <img src={src} alt="" className="ui-user-multi__avatar" />;
  };

  const visibleResults = results.filter((u) => u?.id && !selectedIds.has(u.id));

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
          {visibleResults.map((u) => (
            <button
              key={u.id}
              type="button"
              className="ui-user-multi__option"
              onClick={() => handleAddUser(u)}
            >
              {renderAvatar(u)}
              <span className="ui-user-multi__option-name">{u.nickname}</span>
            </button>
          ))}
        </div>
      )}
      {selectedUsers.length > 0 && (
        <div className="ui-user-multi__chips">
          {selectedUsers.map((u) => {
            const isLocked = lockedSet.has(u.id);
            return (
              <span key={u.id} className="ui-user-multi__chip">
                {renderAvatar(u)}
                <span className="ui-user-multi__chip-name">{u.nickname || u.id}</span>
                {!isLocked && !disabled && (
                  <TooltipTrigger content={t?.('common.remove') || 'Remove'}><button
 type="button"
 className="ui-user-multi__chip-remove"
 onClick={() => handleRemoveUser(u.id)}
 aria-label={t?.('common.remove') || 'Remove'}>
                    <X size={14} aria-hidden="true" />
                  </button></TooltipTrigger>
                )}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
