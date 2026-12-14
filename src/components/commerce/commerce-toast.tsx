"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

type Tone = "success" | "error";
type Toast = { id: number; message: string; tone: Tone };
type ShowToast = (message: string, tone?: Tone) => void;

const ToastContext = createContext<ShowToast | null>(null);

export function CommerceToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);

  const show = useCallback<ShowToast>((message, tone = "success") => {
    setToast({ id: Date.now() + Math.random(), message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const value = useMemo(() => show, [show]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div aria-live="polite" className="commerce-toast-host">
        {toast ? (
          <div
            className={`commerce-toast commerce-toast--${toast.tone}`}
            key={toast.id}
            role={toast.tone === "error" ? "alert" : "status"}
          >
            <span aria-hidden="true" className="commerce-toast__icon">
              {toast.tone === "success" ? "✓" : "!"}
            </span>
            <span>{toast.message}</span>
            <button
              aria-label="Dismiss notification"
              className="commerce-toast__close"
              onClick={() => setToast(null)}
              type="button"
            >
              ×
            </button>
          </div>
        ) : null}
      </div>
    </ToastContext.Provider>
  );
}

export function useCommerceToast(): ShowToast {
  const context = useContext(ToastContext);
  if (!context) {
    return () => {
      // Outside the provider (for example a test harness) notifications are
      // simply not shown; actions still succeed.
    };
  }
  return context;
}
