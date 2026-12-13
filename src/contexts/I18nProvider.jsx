/* eslint-disable react-refresh/only-export-components, react-hooks/set-state-in-effect */
import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { translations } from '../i18n/dictionary.js';
import {
  SUPPORTED_LANGUAGE_CODES,
  DEFAULT_LANGUAGE,
  detectLanguageFromBrowser,
  isSupportedLanguage,
} from '../i18n/languages';
import { useAuth } from './AuthProvider';
import { makeStorageKey } from '../utils/storageScope';

export const I18nContext = createContext();

export const useI18n = () => {
  const context = useContext(I18nContext);
  if (!context) throw new Error('useI18n must be used within I18nProvider');
  return context;
};

// Soft variant for strap-line components that can render OUTSIDE the
// provider tree (the boot preloader mounts inside AuthProvider, above
// I18nProvider in main.jsx): returns null instead of throwing, so the
// caller falls back to a literal label or the bare glyph.
export const useI18nOptional = () => useContext(I18nContext);

export const I18nProvider = ({ children }) => {
  const { profile, updateSettings } = useAuth();
  
  // Detect browser language or use saved preference
  const getInitialLang = () => {
    const saved = localStorage.getItem(makeStorageKey('language', profile?.uid || 'guest'));
    if (saved && isSupportedLanguage(saved)) return saved;

    const browserLang = navigator.language || navigator.userLanguage;
    return detectLanguageFromBrowser(browserLang);
  };

  const [lang, setLangState] = useState(getInitialLang());

  useEffect(() => {
    if (profile?.settings?.language && isSupportedLanguage(profile.settings.language)) {
      setLangState(profile.settings.language);
    }
  }, [profile]);

  const setLang = async (newLang, { persist = true } = {}) => {
    setLangState(newLang);
    localStorage.setItem(makeStorageKey('language', profile?.uid || 'guest'), newLang);
    // `persist: false` is for callers that already saved the language in the
    // same request (ProfilePage's settings save): a second updateSettings
    // here would merge against the pre-save profile and overwrite the other
    // settings the save just wrote — e.g. it reverted a theme changed in the
    // same save back to the old value.
    if (persist && profile) {
      await updateSettings({ language: newLang });
    }
  };

  // `t` is stable per language: it only reads the static dictionary and the
  // current `lang`. Without the memo the provider hands out a new `t` on
  // every render — and this provider re-renders whenever the auth value
  // changes (profile, unread counts, forum stats), which would churn every
  // downstream callback that lists `t` in its deps.
  const t = useCallback((path, params = {}, fallback = null) => {
    let fallbackText = null;
    let actualParams = params;

    if (typeof params === 'string') {
      fallbackText = params;
      actualParams = (typeof fallback === 'object' && fallback !== null) ? fallback : {};
    } else if (typeof fallback === 'string') {
      fallbackText = fallback;
    }

    const keys = path.split('.');
    let result = translations[lang];

    for (const key of keys) {
      if (result) {
        result = result[key];
      }
    }

    // Fallback to English if translation missing in current language
    if (!result && lang !== 'en') {
      let fallbackDict = translations['en'];
      for (const key of keys) {
        if (fallbackDict) fallbackDict = fallbackDict[key];
      }
      result = fallbackDict;
    }

    // Handle string translations with interpolation
    if (typeof result === 'string') {
      // Basic interpolation: replace {key} with actualParams[key]
      Object.keys(actualParams).forEach(key => {
        const regex = new RegExp(`{${key}}`, 'g');
        result = result.replace(regex, actualParams[key]);
      });
      return result;
    }

    // Handle non-string translations (arrays, objects, numbers, etc.)
    // These are valid translation values (e.g., dow_names array for day names)
    if (result !== undefined && result !== null) {
      return result;
    }

    // Missing translation — log to help catch missing keys during development.
    console.warn(
      `[i18n] missing translation key "${path}" for lang "${lang}"` +
      (lang !== 'en' ? ` (checked en fallback too)` : '')
    );

    // Never return a nested translation object as a React child — that would
    // throw "Objects are not valid as a React child". Fall back to the path.
    return fallbackText || path;
  }, [lang]);

  const value = {
    lang,
    setLang,
    t,
    translations
  };

  return (
    <I18nContext.Provider value={value}>
      {children}
    </I18nContext.Provider>
  );
};
