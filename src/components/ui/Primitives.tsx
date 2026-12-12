import React from 'react';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = 'secondary', size = 'md', className = '', children, ...props }, ref) => {
    const base =
      'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-ui disabled:opacity-50 disabled:pointer-events-none cursor-pointer select-none whitespace-nowrap shrink-0';
    const sizes =
      size === 'sm'
        ? 'h-8 px-3 text-[12.5px] min-h-[32px] max-md:min-h-[40px]'
        : 'h-9 px-3.5 text-[13px] min-h-[36px] max-md:min-h-[42px]';

    const variants = {
      primary:
        'bg-[var(--accent)] text-[var(--accent-text)] hover:bg-[var(--accent-hover)] border border-transparent shadow-[var(--shadow-xs)]',
      secondary:
        'bg-[var(--surface)] text-[var(--text)] border border-[var(--hairline)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)] shadow-[var(--shadow-xs)]',
      ghost:
        'bg-transparent text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] border border-transparent',
      danger:
        'bg-[var(--surface)] text-[var(--status-brick)] border border-[var(--hairline)] hover:border-[var(--status-brick)]/40 hover:bg-[var(--status-brick)]/8',
    }[variant];

    return (
      <button ref={ref} className={`${base} ${sizes} ${variants} ${className}`} {...props}>
        {children}
      </button>
    );
  },
);
Button.displayName = 'Button';

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className = '', ...props }, ref) => (
  <input
    ref={ref}
    className={`h-9 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-3 text-[13px] text-[var(--text)] placeholder:text-[var(--muted)] shadow-[var(--shadow-xs)] transition-ui hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none ${className}`}
    {...props}
  />
));
Input.displayName = 'Input';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className = '', ...props }, ref) => (
  <textarea
    ref={ref}
    className={`w-full rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-3 py-2 text-[13px] text-[var(--text)] placeholder:text-[var(--muted)] shadow-[var(--shadow-xs)] transition-ui hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none ${className}`}
    {...props}
  />
));
Textarea.displayName = 'Textarea';
