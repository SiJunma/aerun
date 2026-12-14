import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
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
import { STORIES, DEFAULT_STORY_ID, findStoryById } from './registry';
import { VIEWPORT_PRESETS, DEFAULT_VIEWPORT_ID } from './constants';
import './styles/sandbox.css';

// S9: manage_designs opens any card; a hired designer (edit_assigned_designs)
// opens ONLY the card the server marked assigned_to_me in their authorised
// fetch — the gate route admits both rights, this predicate does the rest.
const canAccessSandboxCard = (card, { hasPermission, PERMISSIONS }) => {
  if (!card) return false;
  if (hasPermission(PERMISSIONS.MANAGE_DESIGNS)) return true;
  return Boolean(
    hasPermission(PERMISSIONS.EDIT_ASSIGNED_DESIGNS)
    && card.assignedToMe === true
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

const SandboxPage = () => {
  const { designRef } = useParams();
  const { hasPermission, PERMISSIONS } = useAuth();
  const { lang: shellLang, t } = useI18n();
  const { setPageTitle } = usePageTitle();

  const [card, setCard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [notFound, setNotFound] = useState(false);

  const [activeStoryId, setActiveStoryId] = useState(DEFAULT_STORY_ID);
  const [viewportId, setViewportId] = useState(DEFAULT_VIEWPORT_ID);
  const [measuredSize, setMeasuredSize] = useState(null);
  const [controlsByStory, setControlsByStory] = useState({});

  const [mockRole, setMockRole] = useState('player');
  const [mockStatus, setMockStatus] = useState('active');
  const [mockLang, setMockLang] = useState(() => (shellLang === 'en' ? 'en' : 'ru'));

  // S3: the Variables panel reads the live canvas document; refreshKey
  // changes on card/story/viewport switch so values re-collect.
  const [canvasDoc, setCanvasDoc] = useState(null);
  const [varsOpen, setVarsOpen] = useState(false);
  const handleCanvasDoc = useCallback((doc) => {
    setCanvasDoc((prev) => (prev === doc ? prev : doc));
  }, []);
  const varsRefreshKey = `${card?.id || ''}|${activeStoryId}|${viewportId}`;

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
  const activeViewport = useMemo(
    () => VIEWPORT_PRESETS.find((v) => v.id === viewportId) || VIEWPORT_PRESETS[0],
    [viewportId]
  );

  const controlValues = useMemo(
    () => ({
      ...getDefaultControlValues(activeStory),
      ...(controlsByStory[activeStory.id] || {}),
    }),
    [activeStory, controlsByStory]
  );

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
        onSelectViewport={setViewportId}
        measuredSize={measuredSize}
        mockRole={mockRole}
        onSelectMockRole={setMockRole}
        mockStatus={mockStatus}
        onSelectMockStatus={setMockStatus}
        mockLang={mockLang}
        onSelectMockLang={setMockLang}
        varsOpen={varsOpen}
        onToggleVars={() => setVarsOpen((open) => !open)}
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
        <div className="asb-workspace">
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

            <SandboxCanvas
              card={card}
              settings={fixtureSettings}
              storyId={activeStory.id}
              viewport={activeViewport}
              onViewportMeasure={setMeasuredSize}
              onSandboxAction={handleSandboxAction}
              onCanvasDoc={handleCanvasDoc}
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
