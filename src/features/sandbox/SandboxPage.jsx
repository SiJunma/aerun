import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { fetchSingleDesign } from '../../api/designs';
import { useAuth } from '../../contexts/AuthProvider';
import { useI18n } from '../../contexts/I18nProvider';
import { usePageTitle } from '../../contexts/TitleProvider';
import ForumSpinner from '../../components/common/ForumSpinner';
import ErrorCard from '../../components/common/ErrorCard';
import SandboxHeader from './components/SandboxHeader';
import SandboxSidebar from './components/SandboxSidebar';
import SandboxCanvas from './components/SandboxCanvas';
import SandboxControls from './components/SandboxControls';
import SandboxStoryOutlet from './components/SandboxStoryOutlet';
import SandboxVariablesPanel from './components/SandboxVariablesPanel';
import SandboxProviders from './providers/SandboxProviders';
import { makeSettingsFixture } from './fixtures/settings';
import { useCodePreview, previewValueFor } from '../../utils/codePreview';
import { STORIES, DEFAULT_STORY_ID, findStoryById } from './registry';
import {
  VIEWPORT_PRESETS, DEFAULT_VIEWPORT_ID, SANDBOX_ROLES, SANDBOX_STATUSES, SANDBOX_LANGUAGES,
} from './constants';
import './styles/sandbox.css';

// S9: manage_designs opens any card; an assigned account opens ONLY a
// card the server marked assigned_to_me in their authorised fetch —
// the route admits any signed-in account, this predicate does the rest.
const canAccessSandboxCard = (card, { hasPermission, PERMISSIONS }) => {
  if (!card) return false;
  if (hasPermission(PERMISSIONS.MANAGE_DESIGNS)) return true;
  return Boolean(
    card.assignedToMe === true
    && !card.isDefaultDesign,
  );
};

const getDefaultControlValues = (story) => {
  const values = {};
  for (const ctrl of story?.controls || []) {
    values[ctrl.key] = ctrl.defaultValue;
  }
  return values;
};

const VIEWPORT_ZOOMS = [0.5, 0.75, 1, 1.25];
const parseViewportSize = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(3840, Math.max(240, parsed));
};
const parseZoom = (value) => {
  const parsed = Number(value);
  return VIEWPORT_ZOOMS.includes(parsed) ? parsed : 1;
};
const parseBooleanParam = (value) => value === '1' || value === 'true';

const SandboxPage = () => {
  const { designRef } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { hasPermission, PERMISSIONS } = useAuth();
  const { lang: shellLang, t } = useI18n();
  const { setPageTitle } = usePageTitle();

  const [card, setCard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [notFound, setNotFound] = useState(false);

  const initialViewportId = VIEWPORT_PRESETS.some((preset) => preset.id === searchParams.get('viewport'))
    ? searchParams.get('viewport')
    : DEFAULT_VIEWPORT_ID;
  const initialRole = SANDBOX_ROLES.some((role) => role.id === searchParams.get('role'))
    ? searchParams.get('role')
    : 'player';
  const initialStatus = SANDBOX_STATUSES.some((status) => status.id === searchParams.get('status'))
    ? searchParams.get('status')
    : 'active';
  const initialLang = SANDBOX_LANGUAGES.some((lang) => lang.id === searchParams.get('lang'))
    ? searchParams.get('lang')
    : (shellLang === 'en' ? 'en' : 'ru');

  // The story is the sandbox's tab: derived from ?story= so reload,
  // deep links and Back/Forward all land on the same story; selecting
  // one pushes a history entry (the mirror effect below only replaces
  // for the remaining shareable state).
  const activeStoryId = STORIES.some((story) => story.id === searchParams.get('story'))
    ? searchParams.get('story')
    : DEFAULT_STORY_ID;
  const setActiveStoryId = useCallback((storyId) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (storyId === DEFAULT_STORY_ID) next.delete('story');
      else next.set('story', storyId);
      return next;
    });
  }, [setSearchParams]);
  const [viewportId, setViewportId] = useState(initialViewportId);
  const [customWidth, setCustomWidth] = useState(() => parseViewportSize(searchParams.get('width'), 1024));
  const [customHeight, setCustomHeight] = useState(() => parseViewportSize(searchParams.get('height'), 768));
  const [zoom, setZoom] = useState(() => parseZoom(searchParams.get('zoom')));
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => parseBooleanParam(searchParams.get('sidebar')));
  const [focusCanvas, setFocusCanvas] = useState(() => parseBooleanParam(searchParams.get('focus')));
  const [measuredSize, setMeasuredSize] = useState(null);
  const [controlsByStory, setControlsByStory] = useState(() => {
    const params = new URLSearchParams(searchParams);
    const storyControls = {};
    for (const [key, value] of params.entries()) {
      if (!key.startsWith('ctrl:')) continue;
      const controlKey = key.slice('ctrl:'.length);
      const story = STORIES.find((item) => item.controls?.some((ctrl) => ctrl.key === controlKey));
      if (!story) continue;
      const ctrl = story.controls.find((item) => item.key === controlKey);
      let parsed = value;
      if (ctrl.type === 'boolean') parsed = value === 'true' || value === '1';
      else if (ctrl.type === 'select' && !(ctrl.options || []).some((opt) => opt.value === value)) continue;
      storyControls[story.id] = { ...(storyControls[story.id] || {}), [controlKey]: parsed };
    }
    return storyControls;
  });

  const [mockRole, setMockRole] = useState(initialRole);
  const [mockStatus, setMockStatus] = useState(initialStatus);
  const [mockLang, setMockLang] = useState(initialLang);

  // S3: the Variables panel reads the live canvas document; refreshKey
  // changes on card/story/viewport switch so values re-collect.
  const [canvasDoc, setCanvasDoc] = useState(null);
  const varsOpen = parseBooleanParam(searchParams.get('vars'));
  const setVarsOpen = useCallback((updater) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      const open = typeof updater === 'function'
        ? updater(parseBooleanParam(prev.get('vars')))
        : updater;
      if (open) next.set('vars', '1');
      else next.delete('vars');
      return next;
    });
  }, [setSearchParams]);
  const handleCanvasDoc = useCallback((doc) => {
    setCanvasDoc((prev) => (prev === doc ? prev : doc));
  }, []);
  const varsRefreshKey = `${card?.id || ''}|${activeStoryId}|${viewportId}|${customWidth}|${customHeight}|${zoom}`;

  // S11: live editor preview for THIS card (owner must match designRef,
  // exactly like DesignProvider). The shell subscribes; the canvas applies.
  const cardIdentity = card ? (card.isDefaultDesign ? card.key : card.id) : null;
  const previewCssEntry = useCodePreview('design:css');
  const previewJsEntry = useCodePreview('design:js');
  const previewHeaderEntry = useCodePreview('design:header');
  const previewFooterEntry = useCodePreview('design:footer');
  const previewCss = previewValueFor(previewCssEntry, cardIdentity);
  const previewJs = previewValueFor(previewJsEntry, cardIdentity);
  const previewHeader = previewValueFor(previewHeaderEntry, cardIdentity);
  const previewFooter = previewValueFor(previewFooterEntry, cardIdentity);
  const [liveAppliedAt, setLiveAppliedAt] = useState(null);
  const [outlineOn, setOutlineOn] = useState(() => parseBooleanParam(new URLSearchParams(window.location.search).get('outline')));
  const [canvasError, setCanvasError] = useState(null);
  const [canvasRemountKey, setCanvasRemountKey] = useState(0);
  const prevPreviewRef = React.useRef({ css: previewCss, js: previewJs, header: previewHeader, footer: previewFooter });
  useEffect(() => {
    const prev = prevPreviewRef.current;
    if (prev.css !== previewCss || prev.js !== previewJs || prev.header !== previewHeader || prev.footer !== previewFooter) {
      setLiveAppliedAt(new Date());
      prevPreviewRef.current = { css: previewCss, js: previewJs, header: previewHeader, footer: previewFooter };
    }
  }, [previewCss, previewJs, previewHeader, previewFooter]);
  const hasLivePreview = Boolean(
    (card?.overwriteCss && previewCss != null)
    || (card?.overwriteJs && previewJs != null)
    || (card?.overwriteHeader && previewHeader != null)
    || (card?.overwriteFooter && previewFooter != null),
  );
  const handleCanvasError = useCallback((err) => {
    setCanvasError(err);
  }, []);

  const fixtureSettings = useMemo(() => makeSettingsFixture('open'), []);

  const loadDesign = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setNotFound(false);
    try {
      const fetched = await fetchSingleDesign(designRef);
      if (!fetched) {
        setCard(null);
        setNotFound(true);
      } else {
        setCard(fetched);
      }
    } catch (err) {
      setCard(null);
      setLoadError(err);
    } finally {
      setLoading(false);
    }
  }, [designRef]);

  useEffect(() => {
    loadDesign();
  }, [loadDesign]);

  useEffect(() => {
    const label = card?.name || designRef;
    setPageTitle(label ? `${t('sandbox.title')}: ${label}` : t('sandbox.title'));
    return () => setPageTitle('');
  }, [card?.name, designRef, setPageTitle, t]);

  const activeStory = useMemo(() => findStoryById(activeStoryId), [activeStoryId]);
  const activeViewport = useMemo(() => {
    const preset = VIEWPORT_PRESETS.find((v) => v.id === viewportId) || VIEWPORT_PRESETS[0];
    if (preset.id === 'custom') {
      return { ...preset, width: customWidth, height: customHeight, zoom };
    }
    return { ...preset, zoom };
  }, [viewportId, customWidth, customHeight, zoom]);

  // S7: the shareable sandbox state lives only in the URL query. Invalid
  // values were already rejected during initialisation; this effect only
  // mirrors valid state back and never writes to storage.
  useEffect(() => {
    const next = new URLSearchParams(searchParams);
    const setParam = (key, value, include) => {
      if (include) next.set(key, value);
      else next.delete(key);
    };
    setParam('story', activeStoryId, activeStoryId !== DEFAULT_STORY_ID);
    setParam('viewport', viewportId, viewportId !== DEFAULT_VIEWPORT_ID);
    setParam('width', String(customWidth), viewportId === 'custom');
    setParam('height', String(customHeight), viewportId === 'custom');
    setParam('zoom', String(zoom), zoom !== 1);
    setParam('role', mockRole, mockRole !== 'player');
    setParam('status', mockStatus, mockStatus !== 'active');
    setParam('lang', mockLang, mockLang !== (shellLang === 'en' ? 'en' : 'ru'));
    setParam('sidebar', '1', sidebarCollapsed);
    setParam('focus', '1', focusCanvas);
    setParam('outline', '1', outlineOn);
    const activeControls = controlsByStory[activeStoryId] || {};
    for (const key of [...next.keys()]) {
      if (key.startsWith('ctrl:') && !(key.slice(5) in activeControls)) next.delete(key);
    }
    for (const [key, value] of Object.entries(activeControls)) {
      next.set(`ctrl:${key}`, typeof value === 'boolean' ? String(value) : String(value));
    }
    if (next.toString() !== new URLSearchParams(searchParams).toString()) {
      setSearchParams(next, { replace: true });
    }
  }, [activeStoryId, viewportId, customWidth, customHeight, zoom, mockRole, mockStatus, mockLang, sidebarCollapsed, focusCanvas, outlineOn, controlsByStory, searchParams, setSearchParams, shellLang]);

  const handleSelectViewport = useCallback((presetId) => {
    setViewportId(presetId);
    if (presetId !== 'custom') return;
    const preset = VIEWPORT_PRESETS.find((item) => item.id === viewportId);
    if (preset?.width) {
      setCustomWidth(preset.width);
      setCustomHeight(preset.height);
    }
  }, [viewportId]);

  const handleCustomSizeChange = useCallback((field, value) => {
    const parsed = parseViewportSize(value, field === 'width' ? customWidth : customHeight);
    if (field === 'width') setCustomWidth(parsed);
    else setCustomHeight(parsed);
    setViewportId('custom');
  }, [customWidth, customHeight]);

  const handleRotateViewport = useCallback(() => {
    if (viewportId === 'custom') {
      setCustomWidth(customHeight);
      setCustomHeight(customWidth);
      return;
    }
    const preset = VIEWPORT_PRESETS.find((item) => item.id === viewportId);
    if (preset?.width) {
      setCustomWidth(preset.height);
      setCustomHeight(preset.width);
      setViewportId('custom');
    }
  }, [viewportId, customWidth, customHeight]);

  const controlValues = useMemo(
    () => ({
      ...getDefaultControlValues(activeStory),
      ...(controlsByStory[activeStory.id] || {}),
    }),
    [activeStory, controlsByStory]
  );

  // S11 hotkeys: 1-4 presets, [/] neighbouring stories, f focus, r remount.
  // Dormant while typing in a field or while a shell modal is open.
  useEffect(() => {
    const onKeyDown = (event) => {
      const target = event.target;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], .ui-modal__dialog')) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key;
      const presetIds = ['mobile-compact', 'tablet', 'desktop', 'desktop-wide'];
      if (['1', '2', '3', '4'].includes(key)) {
        event.preventDefault();
        handleSelectViewport(presetIds[Number(key) - 1]);
        return;
      }
      if (key === '[' || key === ']') {
        event.preventDefault();
        const index = STORIES.findIndex((s) => s.id === activeStoryId);
        const next = key === ']' ? Math.min(STORIES.length - 1, index + 1) : Math.max(0, index - 1);
        setActiveStoryId(STORIES[next]?.id || activeStoryId);
        return;
      }
      if (key.toLowerCase() === 'f') {
        event.preventDefault();
        setFocusCanvas((v) => !v);
        return;
      }
      if (key.toLowerCase() === 'r') {
        event.preventDefault();
        setCanvasRemountKey((v) => v + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeStoryId, handleSelectViewport, setActiveStoryId]);

  const handleControlChange = useCallback((key, value) => {
    setControlsByStory((prev) => ({
      ...prev,
      [activeStory.id]: {
        ...(prev[activeStory.id] || {}),
        [key]: value,
      },
    }));
  }, [activeStory.id]);

  const handleSandboxAction = useCallback((actionName, detail) => {
    console.info('[Sandbox]', actionName, detail);
  }, []);

  const hasCardAccess = card
    ? canAccessSandboxCard(card, { hasPermission, PERMISSIONS })
    : true;

  // S2: the bbcode/hide story's viewerPosts control drives the PARSER's
  // [hide=<n>] threshold via a profile override — a story control, not a
  // new global shell switch (brief S2).
  const viewerPosts = Number(controlValues.viewerPosts);
  const profileOverrides = activeStory.id === 'bbcode/hide' && Number.isFinite(viewerPosts)
    ? { post_count: viewerPosts, posts_count: viewerPosts }
    : null;

  // S5: MainPage state story drives the mock forum state (loading /
  // error / empty / loaded) through the providers — no component edits.
  const forumStateOverrides = useMemo(() => {
    if (activeStory.id !== 'forum-blocks/main-page') return null;
    switch (controlValues.mainState) {
      case 'loading':
        return { loading: true, error: null };
      case 'error': {
        // MainPage shows its ErrorCard only after the loading timeout
        // expires, so the fixture error state keeps loading=true (the
        // component's real semantics — see MainPage timeoutExpired).
        const err = new Error('Sandbox fixture forum-state failure');
        err.status = 500;
        return { loading: true, error: err };
      }
      case 'empty':
        return { loading: false, error: null, categories: [], categoryGroups: [] };
      default:
        return { loading: false, error: null };
    }
  }, [activeStory.id, controlValues.mainState]);

  // S5 layout story: maintenance banner visibility is a settings flag the
  // story owns (the real Layout reads it from mock settings).
  const settingsOverrides = useMemo(() => {
    if (activeStory.id === 'forum-blocks/layout') {
      return controlValues.maintenanceOn ? { maintenanceMode: true } : { maintenanceMode: false };
    }
    if (activeStory.group === 'pages') {
      const wallOn = controlValues.gateWallOn !== false;
      const maintenanceOn = Boolean(controlValues.gateMaintenanceOn);
      const maintenanceMessage = controlValues.gateMaintenanceMessage === 'hidden'
        ? ''
        : 'Scheduled world maintenance in progress.';
      return {
        whitelistMode: wallOn,
        maintenanceMode: maintenanceOn,
        showMaintenanceMessage: maintenanceOn && controlValues.gateMaintenanceMessage === 'shown',
        maintenanceMessage,
        registrationEnabled: !maintenanceOn,
        requireApproval: true,
      };
    }
    return null;
  }, [activeStory.group, activeStory.id, controlValues.gateMaintenanceMessage, controlValues.gateMaintenanceOn, controlValues.gateWallOn, controlValues.maintenanceOn]);

  // S6: gate pages read the decided bootstrap (gate.*), not the settings
  // snapshot behind the wall. The story controls are the only source here;
  // no fetch and no storage read happens inside the canvas for it.
  const gateBootstrapOverrides = useMemo(() => {
    if (activeStory.group !== 'pages') return null;
    const wallOn = controlValues.gateWallOn !== false;
    const maintenanceOn = Boolean(controlValues.gateMaintenanceOn);
    const showMaintenanceMessage = maintenanceOn && controlValues.gateMaintenanceMessage === 'shown';
    const maintenanceMessage = controlValues.gateMaintenanceMessage === 'hidden'
      ? ''
      : 'Scheduled world maintenance in progress.';
    return {
      gateMode: true,
      gate: {
        whitelistMode: wallOn,
        maintenanceMode: maintenanceOn,
        showMaintenanceMessage,
        maintenanceMessage,
        registrationEnabled: !maintenanceOn,
        requireApproval: true,
        authProviders: [],
        gatePages: {},
      },
    };
  }, [activeStory.group, controlValues.gateMaintenanceMessage, controlValues.gateMaintenanceOn, controlValues.gateWallOn]);

  return (
    <div className="asb-shell">
      <SandboxHeader
        card={card}
        designRef={designRef}
        fixtureSettings={fixtureSettings}
        viewportId={viewportId}
        onSelectViewport={handleSelectViewport}
        customWidth={customWidth}
        customHeight={customHeight}
        onCustomSizeChange={handleCustomSizeChange}
        onRotateViewport={handleRotateViewport}
        zoom={zoom}
        onZoomChange={setZoom}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
        focusCanvas={focusCanvas}
        onToggleFocus={() => setFocusCanvas((value) => !value)}
        measuredSize={measuredSize}
        mockRole={mockRole}
        onSelectMockRole={setMockRole}
        mockStatus={mockStatus}
        onSelectMockStatus={setMockStatus}
        mockLang={mockLang}
        onSelectMockLang={setMockLang}
        varsOpen={varsOpen}
        onToggleVars={() => setVarsOpen((open) => !open)}
        outlineOn={outlineOn}
        onToggleOutline={() => setOutlineOn((v) => !v)}
        livePreview={hasLivePreview}
        liveAppliedAt={liveAppliedAt}
      />

      {loading ? (
        <div className="asb-state">
          <ForumSpinner variant="block" size="lg" labelKey="sandbox.loading_design" />
        </div>
      ) : loadError ? (
        <div className="asb-state">
          <div className="asb-state__card">
            <ErrorCard
              title={t('sandbox.load_error_title')}
              message={t('sandbox.load_error_message')}
              error={loadError}
              onRetry={loadDesign}
            />
          </div>
        </div>
      ) : notFound || !card ? (
        <div className="asb-state">
          <div className="asb-state__card">
            <ErrorCard
              title={t('sandbox.not_found_title')}
              message={t('sandbox.not_found_message', { ref: designRef })}
              onRetry={loadDesign}
              hideTechnicalDetails
            />
          </div>
        </div>
      ) : !hasCardAccess ? (
        <div className="asb-state">
          <div className="asb-state__card">
            <ErrorCard
              title={t('sandbox.access_denied_title')}
              message={t('sandbox.access_denied_message')}
              hideTechnicalDetails
            />
          </div>
        </div>
      ) : (
        <div className={`asb-workspace${sidebarCollapsed ? ' asb-workspace--sidebar-collapsed' : ''}${focusCanvas ? ' asb-workspace--focus-canvas' : ''}`}>
          <SandboxSidebar
            stories={STORIES}
            activeStoryId={activeStory.id}
            onSelectStory={setActiveStoryId}
          />

          <main className="asb-stage">
            <div className="asb-stage__meta">
              <h2 className="asb-stage__story-title">{t(activeStory.titleKey)}</h2>
              <span className="asb-stage__story-id">{activeStory.id}</span>
            </div>

            {canvasError && (
              <div className="asb-stage__error" role="alert">
                {t('sandbox.canvas_js_error', { message: canvasError.message })}
              </div>
            )}

            <SandboxCanvas
              key={canvasRemountKey}
              card={card}
              settings={fixtureSettings}
              storyId={activeStory.id}
              viewport={activeViewport}
              outlineOn={outlineOn}
              previewCss={card?.overwriteCss ? previewCss : null}
              previewJs={card?.overwriteJs ? previewJs : null}
              onViewportMeasure={setMeasuredSize}
              onSandboxAction={handleSandboxAction}
              onCanvasDoc={handleCanvasDoc}
              onCanvasError={handleCanvasError}
            >
              <SandboxProviders
                card={card}
                role={mockRole}
                status={mockStatus}
                lang={mockLang}
                onSelectLang={setMockLang}
                profileOverrides={profileOverrides}
                forumStateOverrides={forumStateOverrides}
                gateBootstrapOverrides={gateBootstrapOverrides}
                previewHeaderOverride={card?.overwriteHeader ? previewHeader : null}
                previewFooterOverride={card?.overwriteFooter ? previewFooter : null}
                settingsOverrides={settingsOverrides}
                onAction={handleSandboxAction}
              >
                <SandboxStoryOutlet
                  story={activeStory}
                  controlValues={controlValues}
                  onAction={handleSandboxAction}
                />
              </SandboxProviders>
            </SandboxCanvas>

            <SandboxControls
              controls={activeStory.controls}
              values={controlValues}
              onChange={handleControlChange}
            />

            <div className="asb-stage__cheatsheet" aria-label={t('sandbox.cheatsheet_title')}>
              <strong>{t('sandbox.cheatsheet_title')}:</strong>
              <span>{t('sandbox.cheatsheet_variables')}</span>
              <span>{t('sandbox.cheatsheet_bbcode')}</span>
              <span>{t('sandbox.cheatsheet_hide_guest')}</span>
              <span>{t('sandbox.cheatsheet_system')}</span>
              <span>{t('sandbox.cheatsheet_mobile')}</span>
            </div>
          </main>

          {varsOpen && (
            <SandboxVariablesPanel
              canvasDoc={canvasDoc}
              refreshKey={varsRefreshKey}
            />
          )}
        </div>
      )}
    </div>
  );
};

export default SandboxPage;
