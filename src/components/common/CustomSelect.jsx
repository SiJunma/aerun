// @ts-check
import React, { forwardRef, useRef, useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * @typedef {{value: string, label: React.ReactNode, disabled?: boolean, group?: false}} SelectOption
 * @typedef {{group: true, label: React.ReactNode, options: SelectOption[], value?: never}} SelectGroup
 * @typedef {object} SelectProps
 * @property {string | null | undefined} value
 * @property {(value: string) => void} onChange
 * @property {(SelectOption | SelectGroup)[]} [options]
 * @property {React.ReactNode} [placeholder]
 * @property {boolean} [disabled]
 * @property {string} [className]
 * @property {string} [id]
 * @property {string} [ariaLabel]
 * @property {string} [ariaLabelledBy]
 */

export const CustomSelect = forwardRef(
/**
 * @param {SelectProps} props
 * @param {React.ForwardedRef<HTMLButtonElement>} forwardedRef
 */
function CustomSelect({
  value,
  onChange,
  options = [],
  placeholder,
  disabled = false,
  className = '',
  id,
  ariaLabel,
  ariaLabelledBy,
}, forwardedRef) {
  const [isOpen, setIsOpen] = useState(false);
  /** @type {React.RefObject<HTMLDivElement | null>} */
  const wrapperRef = useRef(null);
  /** @type {React.RefObject<HTMLButtonElement | null>} */
  const localButtonRef = useRef(null);
  // Callback refs receive the button but only object refs expose it for Escape.
  /** @type {React.RefObject<HTMLButtonElement | null> | (React.RefCallback<HTMLButtonElement> & {current?: never})} */
  const buttonRef = forwardedRef || localButtonRef;

  const flatOptions = React.useMemo(() => {
    /** @type {Array<(SelectGroup & {isGroup: boolean}) | (SelectOption & {groupLabel?: React.ReactNode})>} */
    const result = [];
    options.forEach((opt) => {
      if (opt.group) {
        result.push({ ...opt, isGroup: true });
        opt.options.forEach((o) => result.push({ ...o, groupLabel: opt.label }));
      } else {
        result.push(opt);
      }
    });
    return result;
  }, [options]);

  /** @param {SelectProps['value']} val */
  const getDisplayLabel = (val) => {
    if (val == null) return placeholder || '';
    // An explicit empty-string option (e.g. «All categories») is a real
    // value: show its label in the closed toggle instead of collapsing
    // to the placeholder, which left the control blank and shorter.
    const opt = flatOptions.find((o) => o.value === val);
    if (opt) return opt.label;
    if (val === '') return placeholder || '';
    return '';
  };

  useEffect(() => {
    const handleClickOutside = {
      /** @param {MouseEvent & {target: Node | null}} event Mouse events reaching document have a DOM target. */
      handleEvent(event) {
        if (wrapperRef.current && !wrapperRef.current.contains(event.target)) {
          setIsOpen(false);
        }
      },
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    /** @param {KeyboardEvent} event */
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
    // buttonRef is a stable ref object; the listener only needs mount-time focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A long list (timezones) opens at the selected row, not at the top:
  // the current value is the anchor the admin scans from.
  /** @type {React.RefObject<HTMLDivElement | null>} */
  const menuRef = useRef(null);
  useEffect(() => {
    if (!isOpen) return;
    // Scroll the MENU only: scrollIntoView also scrolls the page, so
    // opening a dropdown near the bottom yanked the whole screen up
    // to centre the selected row (owner, 2026-12-28).
    const menu = menuRef.current;
    /** @type {HTMLElement | null | undefined} */
    const active = menu?.querySelector('.custom-select__item--active');
    if (menu && active) {
      menu.scrollTop = active.offsetTop - menu.clientHeight / 2 + active.clientHeight / 2;
    }
  }, [isOpen]);

  /** @param {string} val */
  const handleSelect = (val) => {
    onChange(val);
    setIsOpen(false);
  };

  const currentLabel = getDisplayLabel(value);

  return (
    <div className={"custom-select " + className} ref={wrapperRef}>
      <button
        type="button"
        ref={buttonRef}
        data-custom-select-toggle=""
        id={id}
        aria-labelledby={ariaLabelledBy}
        aria-label={ariaLabel}
        className="custom-select__toggle"
        onClick={() => !disabled && setIsOpen(!isOpen)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
      >
        <span className="custom-select__label">{currentLabel}</span>
        <ChevronDown size={14} className={"custom-select__chevron " + (isOpen ? "custom-select__chevron--open" : "")} />
      </button>

      {isOpen && (
        <div className="custom-select__menu" role="listbox" ref={menuRef}>
          {options.map((opt, groupIndex) => (
            <React.Fragment key={groupIndex}>
              {opt.group && (
                <>
                  {groupIndex > 0 && <div className="custom-select__divider" />}
                  <div className="custom-select__group-label">{opt.label}</div>
                </>
              )}
              {(opt.group ? opt.options : [opt]).map((o) => (
                <button
                  key={o.value}
                  type="button"
                  className={"custom-select__item " + (value === o.value ? "custom-select__item--active" : "") + (o.disabled ? " custom-select__item--disabled" : "")}
                  role="option"
                  aria-selected={value === o.value}
                  aria-disabled={o.disabled}
                  onClick={() => !o.disabled && handleSelect(o.value)}
                  disabled={o.disabled}
                >
                  <span>{o.label}</span>
                </button>
              ))}
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
});

export default CustomSelect;
