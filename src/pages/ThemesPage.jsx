import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthProvider';
import { useI18n } from '../contexts/I18nProvider';
import { usePageTitle } from '../contexts/TitleProvider';
import { fetchMyDesigns, resolveDesignBaseTheme, subscribeToDefaultDesigns } from '../api/designs';
import { builtinThemeLabel } from '../utils/defaultDesignPicker';
import DesignCardEditor from '../components/designs/DesignCardEditor';
import ThemesList from '../components/themes/ThemesList';

// Designer hub (Theme Sandbox S10/H2): the hired designer's home
// outside the admin. Route-gated by ProtectedRoute to
// edit_assigned_designs OR manage_designs (App.jsx). The list comes
// from the authorised designs fetch filtered on the server's
// assigned_to_me flag — never from the actor-blind shared cache, and
// never a client-side filter over other people's data. Edit opens
// the shared DesignCardEditor in 'designer' mode unless the viewer
// also holds manage_designs (then the full admin mode — they may
// assign, clone and set forum defaults from here too).
const ThemesPage = () => {
  const { hasPermission, PERMISSIONS, settings } = useAuth();
  const { t } = useI18n();
  const { setPageTitle } = usePageTitle();
  const [searchParams, setSearchParams] = useSearchParams();

  const canManage = hasPermission(PERMISSIONS.MANAGE_DESIGNS);
  const editorMode = canManage ? 'admin' : 'designer';

  const [designs, setDesigns] = useState([]);
  const [defaultDesigns, setDefaultDesigns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [editing, setEditing] = useState(null); // summary card being edited

  useEffect(() => {
    setPageTitle(t('themes.title'));
  }, [setPageTitle, t]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const mine = await fetchMyDesigns();
      setDesigns(mine);
    } catch (err) {
      console.error('[ThemesPage] failed to load assigned designs:', err);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Base-theme labels come from the built-in cards (shared picker
  // helper), falling back to the dictionary while they load.
  useEffect(() => subscribeToDefaultDesigns(setDefaultDesigns), []);
  const baseThemeLabelFor = useCallback(
    (design) => builtinThemeLabel(defaultDesigns, t, resolveDesignBaseTheme(design, settings)),
    [defaultDesigns, settings, t],
  );

  // The editor identity rides the ?theme=<id> slug (replace, like the
  // admin's ?design=): a shared/bookmarked link reopens the same card,
  // and the hub-level Back returns to the grid.
  const themeParam = searchParams.get('theme');
  const openEditor = useCallback((design) => {
    setEditing(design);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('theme', design.id);
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const closeEditor = useCallback(() => {
    setEditing(null);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('theme');
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  // Direct link: ?theme=<id> opens the card once the list lands.
  useEffect(() => {
    if (!themeParam || editing || loading) return;
    const found = designs.find((d) => d.id === themeParam);
    if (found) setEditing(found);
  }, [themeParam, designs, editing, loading]);

  // After a save the cached full record was overwritten by the API
  // layer; refetch the hub list so flags/name are fresh.
  const handleSaved = useCallback(() => {
    closeEditor();
    load();
  }, [closeEditor, load]);

  const handlePreview = (design) => {
    window.open(`/?preview_design=${design.id}`, '_blank');
  };

  const handleSandbox = (design) => {
    window.open(`/sandbox/${encodeURIComponent(design.id)}`, '_blank', 'noopener');
  };

  if (editing) {
    return (
      <main id="themes-page" className="themes-page">
        <DesignCardEditor
          key={editing.id}
          target={{ kind: 'custom', id: editing.id, card: editing }}
          summary={editing}
          designs={designs}
          defaultDesigns={defaultDesigns}
          settings={settings}
          mode={editorMode}
          onSaved={handleSaved}
          onClose={closeEditor}
        />
      </main>
    );
  }

  return (
    <main id="themes-page" className="themes-page">
      <header className="themes-header">
        <h1 className="themes-title">{t('themes.title')}</h1>
        <p className="themes-subtitle">{t('themes.subtitle')}</p>
      </header>
      <ThemesList
        loading={loading}
        error={loadError}
        designs={designs}
        baseThemeLabelFor={baseThemeLabelFor}
        onRetry={load}
        onEdit={openEditor}
        onPreview={handlePreview}
        onSandbox={handleSandbox}
      />
    </main>
  );
};

export default ThemesPage;
