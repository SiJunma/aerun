import React, { useEffect, useRef, useState } from 'react';
import { TooltipTrigger } from '../common/Tooltip';
import { useI18n } from '../../contexts/I18nProvider';
import ForumSpinner from '../common/ForumSpinner';
import ProviderIcon from './ProviderIcon';

/**
 * ProviderButtons — the shared sign-in provider row for LoginForm and
 * RegisterForm (Sprint 7). The list comes from the /gate bootstrap
 * (`authProviders`: enabled+configured catalog entries) — no hardcoded
 * provider list on the client beyond the Telegram special case, which
 * exists because Telegram has no PocketBase OAuth2 provider at all.
 *
 * OAuth2 providers render as compact icon buttons in one row (local
 * inline SVG glyphs from ProviderIcon — no third-party CDN icons, the
 * pre-Sprint-7 gstatic Google image stays gone). Full-width text buttons
 * per provider do not scale: with several providers enabled they would
 * eat half the card. The provider name lives in aria-label/title (plus
 * the signInLabel text for assistive tech). Telegram renders its
 * official Login Widget in the same row; if the widget script fails to
 * load (offline, blocked, localhost), the widget simply never appears
 * and every other provider keeps working — the plan's explicit
 * requirement.
 */

const TELEGRAM_WIDGET_SRC = 'https://telegram.org/js/telegram-widget.js?22';

/**
 * TelegramWidget mounts the official widget the classic script-tag way
 * (https://core.telegram.org/widgets/login#using... legacy iframe widget):
 * a <script id="telegram-widget-login" data-telegram-login="USERNAME"
 * data-size="large" data-request-access="write" async> whose callback is
 * the global `window.ontelegramauth(user)`. The script renders its iframe
 * next to itself and then removes the tag, so we append it into our host
 * div and let Telegram do the rest. If the script never loads, nothing
 * renders — the plan's explicit requirement.
 */
let telegramCallbackSeq = 0;

// Exported for the profile Security tab, which mounts the same widget to
// LINK Telegram to an already signed-in account (see linkTelegramHandler).
export const TelegramWidget = ({ botUsername, onAuth, disabled }) => {
  const hostRef = useRef(null);
  const [ready, setReady] = useState(false);
  const callbackRef = useRef(onAuth);
  useEffect(() => { callbackRef.current = onAuth; }, [onAuth]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !botUsername) return undefined;
    telegramCallbackSeq += 1;
    const callbackName = `ontelegramauth_${telegramCallbackSeq}`;
    window[callbackName] = (user) => { if (user) callbackRef.current?.(user); };

    const script = document.createElement('script');
    script.src = TELEGRAM_WIDGET_SRC;
    script.async = true;
    script.setAttribute('data-telegram-login', botUsername);
    script.setAttribute('data-size', 'large');
    script.setAttribute('data-request-access', 'write');
    script.setAttribute('data-userpic', 'true');
    script.setAttribute('data-onauth', `${callbackName}(user)`);
    // The widget script removes its own tag after rendering; `load` fires
    // before that, which is enough to know the button is on its way.
    script.onload = () => { if (host.isConnected) setReady(true); };
    host.appendChild(script);

    return () => {
      delete window[callbackName];
      script.remove();
    };
  }, [botUsername]);

  if (!botUsername) return null;
  return (
    <div
      ref={hostRef}
      className="auth-form__telegram-widget"
      style={disabled ? { opacity: 0.5, pointerEvents: 'none' } : undefined}
      aria-hidden={!ready}
    />
  );
};

const ProviderButtons = ({ providers, loadingId, onOAuth2, onTelegram, signInLabel, dividerLabel, disabled }) => {
  const { t } = useI18n();
  if (!providers?.length) return null;

  return (
    <>
      <div className="auth-form__divider">
        <div className="auth-form__divider-line"></div>
        <div className="auth-form__divider-text">{dividerLabel || t('auth.or_continue_with')}</div>
        <div className="auth-form__divider-line"></div>
      </div>

      <div className="auth-form__providers">
        {providers.map((provider) => {
          if (provider.id === 'telegram') {
            return (
              <TelegramWidget
                key={provider.id}
                botUsername={provider.botUsername}
                onAuth={(user) => onTelegram?.(provider, user)}
                disabled={disabled || !!loadingId}
              />
            );
          }
          const busy = loadingId === provider.id;
          const label = signInLabel ? signInLabel(provider) : provider.name || provider.id;
          return (
            <TooltipTrigger key={provider.id} content={label}>
              <button
                type="button"
                className="ui-btn ui-btn--outline-secondary auth-form__provider-btn"
                onClick={() => onOAuth2?.(provider)}
                disabled={disabled || !!loadingId}
                aria-label={label}
              >
                {busy ? <ForumSpinner size="sm" /> : <ProviderIcon id={provider.id} />}
                <span className="auth-form__provider-btn-name">{provider.name || provider.id}</span>
              </button>
            </TooltipTrigger>
          );
        })}
      </div>
    </>
  );
};

export default ProviderButtons;
