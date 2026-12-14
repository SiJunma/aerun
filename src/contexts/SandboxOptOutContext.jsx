/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useContext } from 'react';

// Theme Sandbox realtime opt-out (S5).
//
// Components that subscribe to live channels (realtime signals, presence,
// DM unread, ...) must not open a REAL connection when rendered inside the
// sandbox canvas: the person who opened the sandbox carries a REAL session
// (pb.authStore is valid), so canReceiveSignals() would happily open the
// stream for them. The sandbox therefore provides `true` here; every
// production mount gets the default `false` — behaviour there is exactly
// as before. This is the one sanctioned production-code touch of S5.
const SandboxOptOutContext = createContext(false);

export const SandboxOptOutProvider = ({ children }) => (
  <SandboxOptOutContext.Provider value>{children}</SandboxOptOutContext.Provider>
);

export const useSandboxOptOut = () => useContext(SandboxOptOutContext);

export default SandboxOptOutContext;
