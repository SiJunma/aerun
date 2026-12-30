import React, { useEffect, useRef, useState } from 'react';
import { Globe } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useAuth } from '../../contexts/AuthProvider';
import { useToast } from '../../contexts/ToastProvider';
import { fetchAdminLlmsTxt, updateGlobalSettings } from '../../api/admin';
import AdminTabHeader from './AdminTabHeader';

/**
 * Accessibility & SEO (owner, 2026-12-30): every discoverability
 * setting in one third-level Settings tab — the noindex toggle, the
 * meta descriptions / OG image (moved here from the Designs defaults
 * title card) and the admin-owned /llms.txt. One partial
 * global-settings PATCH saves the tab's own keys.
 */
const SeoSettingsTab = () => {
  const { t } = useI18n();
  const { settings, user } = useAuth();
  const { showToast } = useToast();
  const [noindex, setNoindex] = useState(true);
  const [metaRu, setMetaRu] = useState('');
  const [metaEn, setMetaEn] = useState('');
  const [ogImage, setOgImage] = useState('');
  const [llmsTxt, setLlmsTxt] = useState('');
  const [llmsIsDefault, setLlmsIsDefault] = useState(false);
  const [llmsLoaded, setLlmsLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => {
    setNoindex(settings?.seoNoindex ?? true);
    setMetaRu(settings?.metaDescriptionRu || '');
    setMetaEn(settings?.metaDescriptionEn || '');
    setOgImage(settings?.metaOgImageUrl || '');
  }, [settings?.seoNoindex, settings?.metaDescriptionRu, settings?.metaDescriptionEn, settings?.metaOgImageUrl]);

  useEffect(() => {
    let alive = true;
    fetchAdminLlmsTxt()
      .then((res) => {
        if (!alive) return;
        setLlmsTxt(res?.content || '');
        setLlmsIsDefault(Boolean(res?.isDefault));
        setLlmsLoaded(true);
      })
      .catch(() => { if (alive) setLlmsLoaded(true); });
    return () => { alive = false; };
  }, []);

  const onUploadLlms = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setLlmsTxt(await file.text());
      setLlmsIsDefault(false);
    } catch {
      showToast(t('admin.settings.seo_llms_upload_error'), 'danger');
    }
  };

  const llmsWarning = llmsTxt.trim() !== ''
    && (!/^#\s/m.test(llmsTxt) || !/\[[^\]]+\]\([^)]+\)/.test(llmsTxt));

  const save = async () => {
    setSaving(true);
    try {
      const patch = {
        seoNoindex: noindex,
        metaDescriptionRu: metaRu,
        metaDescriptionEn: metaEn,
        metaOgImageUrl: ogImage,
      };
      // Only send llms.txt once it actually loaded — a failed load must
      // not wipe the stored file with an empty textarea.
      if (llmsLoaded) patch.llmsTxt = llmsTxt;
      await updateGlobalSettings(patch, user?.uid);
      setLlmsIsDefault(llmsTxt.trim() === '');
      showToast(t('admin.settings.success'), 'success');
    } catch (err) {
      showToast(err?.message || t('admin.settings.error'), 'danger');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ui-stack ui-stack--md admin-settings-tab">
      <AdminTabHeader
        icon={Globe}
        title={t('admin.settings.subtab_seo')}
        description={t('admin.settings.seo_desc')}
      />
      <div className="ui-card">
        <div className="ui-card__body">
          <form className="ui-form" onSubmit={(e) => e.preventDefault()}>
            <div className="ui-settings-list">
              <div className="ui-setting">
                <label className="ui-switch" htmlFor="seo-noindex-switch">
                  <input
                    type="checkbox"
                    id="seo-noindex-switch"
                    className="ui-switch__input"
                    checked={noindex}
                    onChange={(e) => setNoindex(e.target.checked)}
                  />
                  {t('admin.settings.seo_noindex')}
                </label>
                <div className="ui-setting__hint">{t('admin.settings.seo_noindex_help')}</div>
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="seo-meta-desc-ru">
                  {t('admin.settings.seo_meta_description_ru')}
                </label>
                <textarea
                  id="seo-meta-desc-ru"
                  className="ui-form__textarea"
                  rows={2}
                  maxLength={512}
                  value={metaRu}
                  onChange={(e) => setMetaRu(e.target.value)}
                />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="seo-meta-desc-en">
                  {t('admin.settings.seo_meta_description_en')}
                </label>
                <textarea
                  id="seo-meta-desc-en"
                  className="ui-form__textarea"
                  rows={2}
                  maxLength={512}
                  value={metaEn}
                  onChange={(e) => setMetaEn(e.target.value)}
                />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="seo-meta-og-image">
                  {t('admin.settings.seo_meta_og_image')}
                </label>
                <input
                  id="seo-meta-og-image"
                  type="text"
                  className="ui-form__control"
                  value={ogImage}
                  onChange={(e) => setOgImage(e.target.value)}
                />
                <div className="ui-form__hint">{t('admin.settings.seo_meta_help')}</div>
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="seo-llms-txt">
                  {t('admin.settings.seo_llms_title')}
                </label>
                <textarea
                  id="seo-llms-txt"
                  className="ui-form__textarea"
                  rows={12}
                  maxLength={65536}
                  value={llmsTxt}
                  onChange={(e) => { setLlmsTxt(e.target.value); setLlmsIsDefault(false); }}
                  placeholder={t('admin.settings.seo_llms_placeholder')}
                />
                <div className="ui-form__hint">
                  {llmsIsDefault
                    ? t('admin.settings.seo_llms_default_hint')
                    : t('admin.settings.seo_llms_help')}
                </div>
                {llmsWarning && (
                  <div className="ui-notice ui-notice--warning">
                    {t('admin.settings.seo_llms_warning')}
                  </div>
                )}
                <div className="ui-actions">
                  <button
                    type="button"
                    className="ui-btn ui-btn--secondary"
                    onClick={() => fileRef.current?.click()}
                  >
                    {t('admin.settings.seo_llms_upload')}
                  </button>
                  <input
                    ref={fileRef}
                    id="seo-llms-file"
                    type="file"
                    accept=".txt,.md,text/plain"
                    hidden
                    onChange={onUploadLlms}
                  />
                </div>
              </div>
            </div>
            <div className="ui-actions">
              <button
                type="button"
                className="ui-btn ui-btn--primary admin-btn--wide"
                onClick={save}
                disabled={saving}
              >
                {saving ? t('admin.settings.saving') : t('admin.settings.save_btn')}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default SeoSettingsTab;
