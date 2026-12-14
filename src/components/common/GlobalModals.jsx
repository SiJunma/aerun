import React, { useState, useEffect } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { makeStorageKey } from '../../utils/storageScope';
import MaintenanceLogoutModal from '../modals/MaintenanceLogoutModal';
import BannedLogoutModal from '../modals/BannedLogoutModal';
import DeletedLogoutModal from '../modals/DeletedLogoutModal';

const GlobalModals = () => {
  const { hasPermission, PERMISSIONS } = useAuth();
  const [showMaintenanceModal, setShowMaintenanceModal] = useState(false);
  const [showBannedModal, setShowBannedModal] = useState(false);
  const [showDeletedModal, setShowDeletedModal] = useState(false);

  useEffect(() => {
    // Check flags whenever the component mounts or permissions load.
    // Every flag here is ONE-SHOT, armed by a sign-in attempt (or a
    // mid-session eviction) and consumed on first read — a plain reload
    // never re-arms them, so the modal cannot resurrect after F5.
    const isAdmin = hasPermission(PERMISSIONS.ADMIN_ACCESS);
    // maintenance_logout: maintenance without the wall evicted a member
    // (sign-in interstitial or mid-session) — the modal IS the explanation.
    // maintenance_wall: the same eviction behind the wall, where routing
    // lands on /maintenance — the page carries the message, and the modal
    // still fires once so the member actually reads what happened ("наконец
    // прочитал"). Both clear on read.
    const maintenanceFlag = ['maintenance_logout', 'maintenance_wall']
      .map((key) => makeStorageKey(key, 'guest'))
      .find((key) => sessionStorage.getItem(key) === 'true');
    if (maintenanceFlag) {
      if (!isAdmin) {
        setTimeout(() => setShowMaintenanceModal(true), 0);
      }
      sessionStorage.removeItem(maintenanceFlag);
    }

    const isBannedRedirect = sessionStorage.getItem(makeStorageKey('banned_logout', 'guest')) === 'true';
    if (isBannedRedirect) {
      setTimeout(() => setShowBannedModal(true), 0);
      // We don't remove the banned flag here; it's cleared on onHide,
      // so the modal survives page transitions until manually acknowledged.
    }

    // Same shape as the ban: the flag survives until the member acknowledges
    // the modal, so the explanation is not lost to a redirect.
    const isDeletedRedirect = sessionStorage.getItem(makeStorageKey('deleted_logout', 'guest')) === 'true';
    if (isDeletedRedirect) {
      setTimeout(() => setShowDeletedModal(true), 0);
    }
  }, [hasPermission, PERMISSIONS.ADMIN_ACCESS]);

  return (
    <>
      <MaintenanceLogoutModal 
        show={showMaintenanceModal} 
        onHide={() => setShowMaintenanceModal(false)} 
      />

      <BannedLogoutModal
        show={showBannedModal}
        onHide={() => {
          setShowBannedModal(false);
          sessionStorage.removeItem(makeStorageKey('banned_logout', 'guest'));
          sessionStorage.removeItem(makeStorageKey('ban_details', 'guest'));
        }}
      />

      <DeletedLogoutModal
        show={showDeletedModal}
        onHide={() => {
          setShowDeletedModal(false);
          sessionStorage.removeItem(makeStorageKey('deleted_logout', 'guest'));
        }}
      />
    </>
  );
};

export default GlobalModals;
