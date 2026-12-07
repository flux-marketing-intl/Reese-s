import React, { createContext, useCallback, useContext, useState } from 'react';
import { X } from 'lucide-react';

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
        className="pointer-events-none fixed bottom-4 right-4 z-50 flex flex-col gap-1.5 max-w-sm"
      >
        {items.map((item) => (
          <div
            key={item.id}
            role="status"
            className="pointer-events-auto flex items-center justify-between gap-3 rounded-[4px] border px-3 py-2 text-[12.5px] transition-ui"
            style={{
              backgroundColor: 'var(--surface)',
              borderColor: item.tone === 'error' ? 'var(--status-brick)' : 'var(--hairline)',
              color: item.tone === 'error' ? 'var(--status-brick)' : 'var(--text)',
              boxShadow: 'var(--shadow-float)',
            }}
          >
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span>{item.message}</span>
              {item.action && (
                <button
                  type="button"
                  onClick={() => {
                    dismiss(item.id);
                    item.action?.onClick();
                  }}
                  className="font-medium underline underline-offset-2 text-[var(--accent)] hover:text-[var(--text)] cursor-pointer whitespace-nowrap"
                >
                  {item.action.label}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              aria-label="Dismiss notification"
              className="rounded-[4px] p-0.5 text-[var(--muted)] hover:text-[var(--text)]"
            >
              <X size={14} strokeWidth={1.5} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
