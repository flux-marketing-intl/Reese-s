import React from 'react';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = 'secondary', size = 'md', className = '', children, ...props }, ref) => {
    const base =
      'inline-flex items-center justify-center gap-1.5 rounded-[4px] font-medium transition-ui disabled:opacity-50 disabled:pointer-events-none cursor-pointer select-none whitespace-nowrap';
    const sizes =
      size === 'sm'
        ? 'h-7 px-2.5 text-[12px] min-h-[28px] max-md:min-h-[40px]'
        : 'h-8 px-3 text-[12.5px] min-h-[32px] max-md:min-h-[40px]';

    const variants = {
      primary:
        'bg-[var(--accent)] text-[var(--accent-text)] hover:bg-[var(--accent-hover)] border border-transparent',
      secondary:
        'bg-[var(--surface)] text-[var(--text)] border border-[var(--hairline)] hover:bg-[var(--surface-hover)]',
      ghost:
        'bg-transparent text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] border border-transparent',
      danger:
        'bg-transparent text-[var(--status-brick)] border border-[var(--hairline)] hover:bg-[var(--surface-hover)]',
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
    className={`h-8 max-md:h-10 w-full rounded-[4px] border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-[12.5px] text-[var(--text)] placeholder:text-[var(--muted)] transition-ui ${className}`}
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
    className={`w-full rounded-[4px] border border-[var(--hairline)] bg-[var(--surface)] px-2.5 py-2 text-[12.5px] text-[var(--text)] placeholder:text-[var(--muted)] transition-ui ${className}`}
    {...props}
  />
));
Textarea.displayName = 'Textarea';
