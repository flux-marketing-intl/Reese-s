import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

interface DetailDrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
}

export function DetailDrawer({
  open,
  onClose,
  title,
  subtitle,
  headerActions,
  children,
}: DetailDrawerProps) {
  const [width, setWidth] = useState(500);
  const draggingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('[role="dialog"]')) return;
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const next = Math.min(780, Math.max(380, window.innerWidth - e.clientX));
      setWidth(next);
    };
    const onMouseUp = () => {
      draggingRef.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, []);

  if (!open) return null;

  return (
    <>
      {/* Backdrop on tablet & mobile */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 z-30 bg-slate-950/35 backdrop-blur-[2px] lg:hidden"
      />

      <aside
        aria-label={title}
        style={{
          width: `min(100vw, ${width}px)`,
          boxShadow: 'var(--shadow-float)',
        }}
        className="fixed right-0 top-0 bottom-0 z-40 flex flex-col border-l max-md:border-l-0 border-[var(--hairline)] bg-[var(--surface)] text-[var(--text)] max-md:w-full transition-ui"
      >
        {/* Left resize handle (desktop/tablet) */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize detail drawer"
          onMouseDown={(e) => {
            e.preventDefault();
            draggingRef.current = true;
            document.body.style.cursor = 'col-resize';
            document.body.style.userSelect = 'none';
          }}
          className="hidden md:block absolute left-0 top-0 bottom-0 w-1.5 -translate-x-1/2 cursor-col-resize hover:bg-[var(--accent)]/40 transition-ui"
        />

        {/* Drawer Header */}
        <div className="border-b border-[var(--hairline)] bg-[var(--surface)] px-4 sm:px-5 py-3.5 sm:py-4 shrink-0 space-y-2.5 sm:space-y-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--text)] truncate">
                {title}
              </h2>
              {subtitle && (
                <div className="mt-0.5 font-mono-tabular text-[11.5px] text-[var(--muted)] truncate">
                  {subtitle}
                </div>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {headerActions && (
                <div className="hidden sm:flex items-center gap-1.5">{headerActions}</div>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close drawer"
                className="inline-flex h-8 w-8 max-md:h-11 max-md:w-11 max-md:-mr-1.5 max-md:-mt-1.5 items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-ui cursor-pointer"
              >
                <X size={17} strokeWidth={1.75} />
              </button>
            </div>
          </div>

          {headerActions && (
            <div className="flex sm:hidden flex-wrap items-center gap-1.5 pt-1">
              {headerActions}
            </div>
          )}
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-5">{children}</div>
      </aside>
    </>
  );
}
