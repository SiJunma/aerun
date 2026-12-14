/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { CheckCircle, AlertTriangle, Info, XCircle, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { usePortalTarget } from './PortalTargetContext';

export const ToastContext = createContext();

export const useToast = () => useContext(ToastContext);

export const ToastProvider = ({ children }) => {
  const [toasts, setToasts] = useState([]);
  const timersRef = useRef(new Map());
  const portalTarget = usePortalTarget();

  // variant: 'success' | 'danger' | 'warning' | 'info'
  const showToast = useCallback((message, variant = 'success', duration = 4000) => {
    const id = Date.now() + Math.random().toString(36).substring(2);
    setToasts(prev => [...prev, { id, message, variant, duration }]);
    if (duration > 0) {
      const timer = setTimeout(() => {
        setToasts(prev => prev.filter((t) => t.id !== id));
        timersRef.current.delete(id);
      }, duration);
      timersRef.current.set(id, timer);
    }
  }, []);

  const removeToast = useCallback((id) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const getIcon = (variant) => {
    switch(variant) {
      case 'success': return <CheckCircle size={18} />;
      case 'danger': return <XCircle size={18} />;
      case 'warning': return <AlertTriangle size={18} />;
      default: return <Info size={18} />;
    }
  };

  const stack = toasts.length > 0 ? (
    <div className="ui-toast-stack" aria-live="polite">
      {toasts.map(toast => (
        <div
          key={toast.id}
          role="status"
          className={`ui-toast ui-toast--${toast.variant} global-toast`}
        >
          {/* Icon and text share one line: the icon stays whole when a
              message wraps, and the message (flex: 1) pushes the close
              button to the far edge — the old header layout, kept. */}
          <span className={`ui-toast__icon ui-toast__icon--${toast.variant}`} aria-hidden="true">
            {getIcon(toast.variant)}
          </span>
          <strong className="ui-toast__message">
            {toast.message}
          </strong>
          <button
            type="button"
            className="ui-toast__close"
            aria-label="Close"
            onClick={() => removeToast(toast.id)}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  ) : null;

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {stack && portalTarget ? createPortal(stack, portalTarget) : null}
    </ToastContext.Provider>
  );
};
