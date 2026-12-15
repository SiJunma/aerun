import React from 'react';
import { useI18n } from '../../contexts/I18nProvider';
import { TooltipTrigger } from './Tooltip';

/**
 * Button: Unified button component for the forum.
 * Replaces all ad-hoc button classes with a single semantic component.
 * 
 * Variants:
 * - primary: Main action button (filled primary color)
 * - secondary: Secondary action (outlined, subtle)
 * - ghost: Text-only button (like link but button semantics)
 * - filled: Filled with secondary color (for less prominent filled buttons)
 * - danger: Destructive action (red)
 * 
 * Sizes:
 * - default: Standard size (matches other page buttons)
 * - sm: Small (for compact spaces like inline editor)
 * - lg: Large (for prominent CTAs)
 * 
 * Props:
 * - variant: 'primary' | 'secondary' | 'ghost' | 'filled' | 'danger'
 * - size: 'default' | 'sm' | 'lg'
 * - fullWidth: boolean (block button)
 * - iconOnly: boolean (icon only, square)
 * - leftIcon: ReactNode
 * - rightIcon: ReactNode
 * - loading: boolean
 * - disabled: boolean
 * - type: 'button' | 'submit' | 'reset'
 * - onClick: handler
 * - children: label
 * - className: additional classes
 * - tooltip: hover hint (custom Tooltip, never the native title attribute;
 *   a `title` passed via ...rest is dropped so the OS bubble cannot return)
 * - ...rest: other button attributes
 */
export const Button = ({
  variant = 'primary',
  size = 'default',
  fullWidth = false,
  iconOnly = false,
  leftIcon,
  rightIcon,
  loading = false,
  disabled = false,
  type = 'button',
  onClick,
  tooltip,
  // Сознательно выбрасываем: нативный title запрещён, подсказка — через tooltip.
  title: _title,
  children,
  className = '',
  ...rest
}) => {
  const { t } = useI18n();

  const baseClasses = 'ui-btn';
  const variantClasses = {
    primary: 'ui-btn--primary',
    secondary: 'ui-btn--secondary',
    ghost: 'ui-btn--ghost',
    filled: 'ui-btn--filled',
    danger: 'ui-btn--danger',
  };
  const sizeClasses = {
    default: '',
    sm: 'ui-btn--sm',
    lg: 'ui-btn--lg',
  };
  const widthClass = fullWidth ? 'ui-btn--block' : '';
  const iconOnlyClass = iconOnly ? 'ui-btn--icon' : '';
  const loadingClass = loading ? 'ui-btn--loading' : '';

  const classNames = [
    baseClasses,
    variantClasses[variant],
    sizeClasses[size],
    widthClass,
    iconOnlyClass,
    loadingClass,
    className,
  ].filter(Boolean).join(' ');

  // If loading, show spinner and keep button width stable
  const content = loading ? (
    <>
      <span className="ui-btn__spinner" aria-hidden="true" />
      <span className="ui-btn__loading-text">{t?.('common.loading') || 'Loading...'}</span>
    </>
  ) : (
    <>
      {iconOnly && leftIcon && <span className="ui-btn__icon">{leftIcon}</span>}
      {!iconOnly && leftIcon && <span className="ui-btn__icon ui-btn__icon--left">{leftIcon}</span>}
      <span className="ui-btn__label">{children}</span>
      {!iconOnly && rightIcon && <span className="ui-btn__icon ui-btn__icon--right">{rightIcon}</span>}
    </>
  );

  const button = (
    <button
      type={type}
      className={classNames}
      disabled={disabled || loading}
      onClick={onClick}
      {...rest}
    >
      {content}
    </button>
  );

  // Кастомный тултип вместо нативного title: title из ...rest сознательно
  // выбрасывается (см. деструктуризацию выше), подсказка идёт через tooltip.
  return tooltip ? <TooltipTrigger content={tooltip}>{button}</TooltipTrigger> : button;
};

export default Button;