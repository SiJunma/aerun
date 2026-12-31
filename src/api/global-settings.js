// @ts-check
/** @import { SettingsDefaults, SettingsSnapshot, SettingsListener, SettingsResponse, EditorResponse, SettingsDelta, SeoDraft, SeoDelta } from '../contracts/global-settings' */
import { sendApi } from './pocketbase';

/**
 * @param {SettingsSnapshot} settings
 * @param {SeoDraft} draft
 * @returns {SeoDelta}
 */
export function seoSettingsPatch(settings, draft) {
  /** @type {SeoDelta} */
  const patch = {};
  if (draft.noindex !== (settings.seoNoindex ?? true)) patch.seoNoindex = draft.noindex;
  if (draft.metaRu !== (settings.metaDescriptionRu ?? '')) patch.metaDescriptionRu = draft.metaRu;
  if (draft.metaEn !== (settings.metaDescriptionEn ?? '')) patch.metaDescriptionEn = draft.metaEn;
  if (draft.ogImage !== (settings.metaOgImageUrl ?? '')) patch.metaOgImageUrl = draft.ogImage;
  // null means we have no trustworthy baseline. An empty string is a valid edit.
  if (draft.originalLlms !== null && draft.llmsTxt !== draft.originalLlms) {
    patch.llmsTxt = draft.llmsTxt;
  }
  return patch;
}

// The settings API and the five upload paths share one cache and subscriber set.
/** @param {SettingsDefaults} DEFAULT_GLOBAL_SETTINGS */
export function createGlobalSettings(DEFAULT_GLOBAL_SETTINGS) {
  /** @type {SettingsSnapshot | null} */
  let _settingsCache = null;
  /** @type {Set<SettingsListener>} */
  const _settingsSubscribers = new Set();

  const fetchGlobalSettings = async () => {
    try {
      /** @type {SettingsResponse | null} */
      const res = await sendApi('/api/aerun/settings');
      if (res?.settings) {
        _settingsCache = { ...DEFAULT_GLOBAL_SETTINGS, ...res.settings };
      }
    } catch (err) {
      console.warn('[fetchGlobalSettings err]', err);
      if (!_settingsCache) {
        _settingsCache = DEFAULT_GLOBAL_SETTINGS;
      }
    }
    const snapshot = _settingsCache;
    _settingsSubscribers.forEach(cb => {
      try { cb(snapshot); } catch (e) { console.error(e); }
    });
    return snapshot;
  };

  /** @param {SettingsListener} callback */
  const getGlobalSettings = (callback) => {
    _settingsSubscribers.add(callback);
    if (_settingsCache) {
      callback(_settingsCache);
    } else {
      fetchGlobalSettings();
    }
    return () => {
      _settingsSubscribers.delete(callback);
    };
  };

  // Stored /llms.txt content for the SEO tab (manage-forum only). Kept
  // out of the public settings snapshot: it can be large, and guests
  // read the file itself at /llms.txt.
  /** @returns {Promise<EditorResponse | null>} */
  const fetchAdminLlmsTxt = async () => sendApi('/api/aerun/admin/settings/llms-txt');

  /**
   * @param {SettingsDelta} settings
   * @param {string | undefined} [_performerId]
   */
  const updateGlobalSettings = async (settings, _performerId) => {
    try {
      /** @satisfies {{ method: 'PATCH', body: SettingsDelta }} */
      const request = {
        method: 'PATCH',
        body: settings
      };
      /** @type {SettingsResponse | null} */
      const res = await sendApi('/api/aerun/admin/settings', request);
      if (res?.settings) {
        _settingsCache = { ...DEFAULT_GLOBAL_SETTINGS, ...res.settings };
        _settingsSubscribers.forEach(cb => {
          try { cb(_settingsCache); } catch (e) { console.error(e); }
        });
      }
      return _settingsCache;
    } catch (err) {
      console.warn('[updateGlobalSettings err]', err);
      throw err;
    }
  };

  return {
    fetchGlobalSettings, getGlobalSettings, fetchAdminLlmsTxt, updateGlobalSettings,
    subscribers: _settingsSubscribers,
    get cache() { return _settingsCache; },
    set cache(value) { _settingsCache = value; },
  };
}
