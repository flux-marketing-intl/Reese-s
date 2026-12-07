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
  const [width, setWidth] = useState(480);
  const draggingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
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
      const next = Math.min(760, Math.max(360, window.innerWidth - e.clientX));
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
        className="fixed inset-0 z-30 bg-black/20 lg:hidden"
      />

      <aside
        aria-label={title}
        style={{
          width: `min(100vw, ${width}px)`,
          boxShadow: 'var(--shadow-float)',
        }}
        className="fixed right-0 top-[44px] max-md:top-0 bottom-0 z-40 flex flex-col border-l max-md:border-l-0 border-[var(--hairline)] bg-[var(--surface)] text-[var(--text)] rounded-l-[6px] max-md:rounded-none max-md:w-full transition-ui"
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
        <div className="flex items-start justify-between gap-3 border-b border-[var(--hairline)] px-4 py-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--text)] truncate">
              {title}
            </h2>
            {subtitle && (
              <div className="mt-0.5 font-mono-tabular text-[11.5px] text-[var(--muted)] truncate">
                {subtitle}
              </div>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {headerActions}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="inline-flex h-7 w-7 max-md:h-10 max-md:w-10 items-center justify-center rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
            >
              <X size={14} strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">{children}</div>
      </aside>
    </>
  );
}
