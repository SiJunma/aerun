import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import './styles/utilities.css'
import './styles/theme-variables.css'
import './styles/layout.css'
import './styles/forum-index.css'
import './styles/forum-stats.css'
import './styles/forum-view.css'
import './styles/topic-row.css'
import './styles/forum-breadcrumbs.css'
import './styles/forum-pagination.css'
import './styles/topic-view.css'
import './styles/author-meta.css'
import './styles/ui.css'
// Shared surfaces (the ForumModal core, global banners, toasts) load right
// after ui.css for the same reason: their .ui-btn delta rules win by order.
import './styles/shared-surfaces.css'
import './styles/admin-settings.css'
// Page modules load AFTER ui.css so their contextual deltas on the shared
// primitives (.ui-btn/.ui-badge/…) win at equal specificity by order.
import './styles/notifications.css'
import './styles/messages.css'
import './styles/auth-pages.css'
import './styles/profile.css'
import './styles/drafts.css'
import './styles/members.css'
import './styles/themes.css'
import './styles/economy.css'
import './styles/blacklist.css'
import './styles/tops.css'
import './styles/SearchPage.css'
import App from './App.jsx'
import { AuthProvider } from './contexts/AuthProvider'
import { I18nProvider } from './contexts/I18nProvider'
import { ThemeProvider } from './contexts/ThemeProvider'
import { ToastProvider } from './contexts/ToastProvider'
import { DesignProvider } from './contexts/DesignProvider'
import { TitleProvider } from './contexts/TitleProvider'
import { SmilesProvider } from './contexts/SmilesProvider'
import { ReactionsProvider } from './contexts/ReactionsProvider'
import { BlacklistProvider } from './contexts/BlacklistProvider'

// Handle chunk load errors after new deploys (stale assets on open tabs)
window.addEventListener('vite:preloadError', (event) => {
  console.warn('New version detected or asset failed to load. Reloading page...', event);
  window.location.reload();
});

// Service Worker registration for PWA
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then((registration) => {
        console.log('[SW] Service Worker registered with scope:', registration.scope);
      })
      .catch((error) => {
        console.warn('[SW] Service Worker registration failed:', error);
      });
  });
}

if (typeof __APP_BUILD_TIME__ !== 'undefined') {
  console.info(`[Aerun] Build time: ${__APP_BUILD_TIME__}`);
}


createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <I18nProvider>
          <DesignProvider>
            <ThemeProvider>
              <TitleProvider>
                <ToastProvider>
                  <SmilesProvider>
                    <ReactionsProvider>
                      <BlacklistProvider>
                        <App />
                      </BlacklistProvider>
                    </ReactionsProvider>
                  </SmilesProvider>
                </ToastProvider>
              </TitleProvider>
            </ThemeProvider>
          </DesignProvider>
        </I18nProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
