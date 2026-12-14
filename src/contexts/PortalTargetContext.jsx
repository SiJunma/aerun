/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useContext } from 'react';

export const PortalTargetContext = createContext(null);

export const PortalTargetProvider = ({ target, children }) => (
  <PortalTargetContext.Provider value={target || null}>
    {children}
  </PortalTargetContext.Provider>
);

export const usePortalTarget = () => {
  const target = useContext(PortalTargetContext);
  if (target) return target;
  return typeof document !== 'undefined' ? document.body : null;
};
