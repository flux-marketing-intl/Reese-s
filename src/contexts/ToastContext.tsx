import React, { createContext, useCallback, useContext, useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  message: string;
  tone?: 'default' | 'error';
  action?: ToastAction;
}

export type ToastOptions =
  | 'default'
  | 'error'
  | {
      tone?: 'default' | 'error';
      action?: ToastAction;
    };

interface ToastContextValue {
  toast: (message: string, toneOrOpts?: ToastOptions) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    (message: string, toneOrOpts: ToastOptions = 'default') => {
      const opts = typeof toneOrOpts === 'string' ? { tone: toneOrOpts } : toneOrOpts;
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setItems((prev) => [
        ...prev.slice(-3),
        { id, message, tone: opts.tone ?? 'default', action: opts.action },
      ]);
      window.setTimeout(() => dismiss(id), opts.action ? 6500 : 3600);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm"
      >
        {items.map((item) => {
          const isError = item.tone === 'error';
          return (
            <div
              key={item.id}
              role="status"
              className="pointer-events-auto flex items-center justify-between gap-3 rounded-xl border bg-[var(--surface)] px-3.5 py-2.5 text-[13px] transition-ui"
              style={{
                borderColor: isError ? 'var(--status-brick)' : 'var(--hairline)',
                color: 'var(--text)',
                boxShadow: 'var(--shadow-float)',
              }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {isError ? (
                  <AlertCircle
                    size={16}
                    strokeWidth={2}
                    className="shrink-0 text-[var(--status-brick)]"
                  />
                ) : (
                  <CheckCircle2
                    size={16}
                    strokeWidth={2}
                    className="shrink-0 text-[var(--status-olive)]"
                  />
                )}
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
                  <span className={isError ? 'text-[var(--status-brick)] font-medium' : ''}>
                    {item.message}
                  </span>
                  {item.action && (
                    <button
                      type="button"
                      onClick={() => {
                        dismiss(item.id);
                        item.action?.onClick();
                      }}
                      className="font-semibold text-[var(--accent)] hover:underline underline-offset-2 cursor-pointer whitespace-nowrap"
                    >
                      {item.action.label}
                    </button>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => dismiss(item.id)}
                aria-label="Dismiss notification"
                className="rounded-lg p-1 text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] transition-ui cursor-pointer shrink-0"
              >
                <X size={14} strokeWidth={1.75} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
