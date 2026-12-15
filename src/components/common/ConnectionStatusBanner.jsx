import React, { useState, useEffect, useRef } from 'react';
import { TooltipTrigger } from './Tooltip';
import { WifiOff, AlertTriangle, RefreshCw, X } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { subscribeToStatus, probeStatus } from '../../api/rtdb-presence';
import { notifyConnectionRestored } from '../../api/connection';
import { useSandboxOptOut } from '../../contexts/SandboxOptOutContext';

/**
 * ConnectionStatusBanner — Global sticky alert when network or backend connection is lost.
 */
const ConnectionStatusBanner = ({ forcedDisconnected = false }) => {
  const { t } = useI18n();
  const sandboxOptOut = useSandboxOptOut();
  const [isDisconnected, setIsDisconnected] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const disconnectTimerRef = useRef(null);

  // Announce the recovery exactly once per transition, not on every passing probe.
  // The banner is mounted globally, so it is the only component that knows the
  // backend came back — without this signal nothing re-runs the reads that failed
  // while we were down, and the page keeps showing the empty state it settled on.
  const wasDisconnectedRef = useRef(false);

  useEffect(() => {
    if (sandboxOptOut) return undefined;
    // 1. Browser online/offline event
    const handleBrowserOffline = () => {
      setIsDisconnected(true);
    };
    const handleBrowserOnline = () => {
      // Coming back is the moment a stale "disconnected" verdict is most
      // likely, so probe immediately rather than waiting for the next tick.
      probeStatus();
    };

    window.addEventListener('offline', handleBrowserOffline);
    window.addEventListener('online', handleBrowserOnline);

    // 2. Backend health, from the SHARED /api/aerun/status snapshot.
    //
    // This banner used to run its own 25-second interval against that endpoint
    // while the presence module ran a 20-second one — two loops, one endpoint,
    // and the second one existed only to decide whether to show a red strip.
    // Subscribing to the same resource removes the duplicate entirely, and
    // brings the two clocks into agreement: the banner can no longer disagree
    // with the online list it sits above.
    let isMounted = true;
    const onStatus = (_snapshot, error) => {
      if (!isMounted) return;
      if (!error) {
        if (disconnectTimerRef.current) {
          clearTimeout(disconnectTimerRef.current);
          disconnectTimerRef.current = null;
        }
        setIsDisconnected(false);
        setDismissed(false);

        // Only on a real offline→online transition. This succeeds most of the
        // time, so announcing unconditionally would refetch the whole app every
        // twenty seconds.
        if (wasDisconnectedRef.current) {
          wasDisconnectedRef.current = false;
          notifyConnectionRestored();
        }
        return;
      }
      // A single failed probe is not a disconnection — a member on a flaky
      // mobile connection should not be shown a red banner for one dropped
      // request. Four seconds of continuous failure is the same threshold this
      // component always used.
      if (!disconnectTimerRef.current) {
        disconnectTimerRef.current = setTimeout(() => {
          if (isMounted) {
            setIsDisconnected(true);
            wasDisconnectedRef.current = true;
          }
        }, 4000);
      }
    };

    const unsubscribe = subscribeToStatus(onStatus);

    return () => {
      isMounted = false;
      window.removeEventListener('offline', handleBrowserOffline);
      window.removeEventListener('online', handleBrowserOnline);
      unsubscribe();
      if (disconnectTimerRef.current) {
        clearTimeout(disconnectTimerRef.current);
      }
    };
  }, [sandboxOptOut]);

  const disconnected = forcedDisconnected || isDisconnected;
  if (!disconnected || dismissed) {
    return null;
  }

  return (
    <div className="connection-status-banner" role="alert">
      <div className="ui-container connection-status-banner__inner">
        <div className="connection-status-banner__main">
          <WifiOff size={20} aria-hidden="true" />
          <span>
            {t('connection.lost')}
          </span>
        </div>
        <div className="connection-status-banner__actions">
          <button
            type="button"
            className="ui-btn connection-status-banner__reload"
            onClick={() => window.location.reload()}
          >
            <RefreshCw size={12} aria-hidden="true" />
            {t('connection.refresh')}
          </button>
          <TooltipTrigger content={t('connection.dismiss')}><button
 type="button"
 onClick={() => setDismissed(true)}
 className="ui-btn connection-status-banner__dismiss"
 aria-label={t('connection.dismiss')}>
            <X size={18} aria-hidden="true" />
          </button></TooltipTrigger>
        </div>
      </div>
    </div>
  );
};

export default ConnectionStatusBanner;
