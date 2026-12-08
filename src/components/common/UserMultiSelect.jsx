import React, { useState } from 'react';
import { X } from 'lucide-react';
import { sendApi } from '../../api/pocketbase';
import { useDesign } from '../../contexts/DesignProvider';
import { identityAvatar, resolveAvatarUrl } from '../../utils/identity';

/**
 * UserMultiSelect — shared user picker with search (`/api/aerun/users/search?q=`)
 * and removable user chips (avatar + nickname). Used both in RichEditor's
 * multi-addressee [hide] modal and in the topic's allowed-posters list.
 */
export default function UserMultiSelect({
  selectedUsers = [],
  onChange,
  lockedUserIds = [],
  placeholder = '',
  inputId = 'user-multi-select-input',
  disabled = false,
  searchUsers,
  t,
}) {
  const { resolvedDesign } = useDesign() || {};
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);

  const selectedIds = new Set(selectedUsers.map((u) => u.id));
  const lockedSet = new Set(lockedUserIds);

  const handleSearchChange = async (value) => {
    setQuery(value);
    const trimmed = value.trim();
    if (trimmed.length < 2) {
      setResults([]);
      return;
    }
    setSearching(true);
    try {
      const items = searchUsers
        ? await searchUsers(trimmed)
        : (await sendApi(`/api/aerun/users/search?q=${encodeURIComponent(trimmed)}`))?.items || [];
      setResults(Array.isArray(items) ? items : []);
    } catch {
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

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

  const handleRemoveUser = (uid) => {
    if (disabled || lockedSet.has(uid)) return;
    onChange?.(selectedUsers.filter((u) => u.id !== uid));
  };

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
      {searching && (
        <div className="ui-form__hint ui-user-multi__hint">
          {t?.('editor.hide_searching') || 'Searching...'}
        </div>
      )}
      {!searching && visibleResults.length > 0 && (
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
                  <button
                    type="button"
                    className="ui-user-multi__chip-remove"
                    onClick={() => handleRemoveUser(u.id)}
                    aria-label={t?.('common.remove') || 'Remove'}
                    title={t?.('common.remove') || 'Remove'}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
