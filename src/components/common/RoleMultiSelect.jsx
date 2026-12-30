// @ts-check
import React, { useState } from 'react';
import { TooltipTrigger } from './Tooltip';
import { X } from 'lucide-react';

/**
 * RoleMultiSelect — role picker with local search and removable chips.
 *
 * Same interaction as UserMultiSelect (search input + dropdown + chips),
 * but the options are the already-loaded role registry, so filtering is
 * local and there is no server search. The dropdown lists every
 * not-yet-selected role while the field is focused and narrows as you type.
 *
 * `lockedRoleIds` are always shown as chips and cannot be removed — the
 * server lets staff reply regardless of this list (isTopicStaff), so
 * letting them drop out of it would lie about who can post here.
 *
 * A selected id the registry no longer knows renders as a chip with the
 * raw id, so a stale entry stays visible and removable instead of
 * vanishing silently — and the next save stops sending an id the server
 * would reject as unknown.
 * @param {{
 *   roles?: import('../../contracts/topic-selects').SelectRole[],
 *   selectedRoleIds?: string[],
 *   onChange?: (ids: string[]) => void,
 *   lockedRoleIds?: string[],
 *   placeholder?: string,
 *   inputId?: string,
 *   disabled?: boolean,
 *   t?: (key: string) => string
 * }} props
 */
export default function RoleMultiSelect({
  roles = [],
  selectedRoleIds = [],
  onChange,
  lockedRoleIds = [],
  placeholder = '',
  inputId = 'role-multi-select-input',
  disabled = false,
  t,
}) {
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);

  const selectedSet = new Set(selectedRoleIds);
  const lockedSet = new Set(lockedRoleIds);

  /** @param {string} id */
  const nameOf = (id) => roles.find((r) => r.id === id)?.name || id;

  const visibleOptions = roles.filter((r) => {
    if (!r?.id || selectedSet.has(r.id)) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (r.name || '').toLowerCase().includes(q)
      || r.id.toLowerCase().includes(q);
  });

  /** @param {string} id */
  const handleAdd = (id) => {
    if (!id || selectedSet.has(id)) return;
    onChange?.([...selectedRoleIds, id]);
    setQuery('');
  };

  /** @param {string} id */
  const handleRemove = (id) => {
    if (disabled || lockedSet.has(id)) return;
    onChange?.(selectedRoleIds.filter((x) => x !== id));
  };

  return (
    <div className="ui-user-multi">
      <input
        type="text"
        id={inputId}
        className="ui-form__control ui-user-multi__input"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={placeholder}
        autoComplete="off"
        disabled={disabled}
      />
      {focused && visibleOptions.length > 0 && (
        <div className="ui-user-multi__dropdown" role="listbox">
          {visibleOptions.map((r) => (
            <button
              key={r.id}
              type="button"
              className="ui-user-multi__option"
              onMouseDown={(e) => { e.preventDefault(); handleAdd(r.id); }}
            >
              <span className="ui-user-multi__option-name">{r.name || r.id}</span>
            </button>
          ))}
        </div>
      )}
      {selectedRoleIds.length > 0 && (
        <div className="ui-user-multi__chips">
          {selectedRoleIds.map((id) => {
            const isLocked = lockedSet.has(id);
            return (
              <span key={id} className="ui-user-multi__chip">
                <span className="ui-user-multi__chip-name">{nameOf(id)}</span>
                {!isLocked && !disabled && (
                  <TooltipTrigger content={t?.('common.remove') || 'Remove'}><button
 type="button"
 className="ui-user-multi__chip-remove"
 onClick={() => handleRemove(id)}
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
