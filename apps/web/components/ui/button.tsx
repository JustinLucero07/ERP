import { type ButtonHTMLAttributes, forwardRef } from 'react';
import { cn } from '@/lib/utils';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
const styles: Record<Variant, string> = {
  primary: 'bg-primary text-white shadow-[0_1px_2px_rgb(10_70_85/0.25),inset_0_1px_0_rgb(255_255_255/0.08)] hover:bg-primary-strong disabled:bg-primary/50 disabled:shadow-none',
  secondary: 'bg-surface text-ink border border-line-strong shadow-[0_1px_0_rgb(29_39_51/0.04)] hover:border-ink-faint/60 hover:bg-paper',
  ghost: 'text-ink-soft hover:bg-ink/5 hover:text-ink',
  danger: 'bg-surface text-danger border border-danger/40 hover:bg-danger-wash',
};

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' }>(
  ({ className, variant = 'primary', size = 'md', type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-[background-color,border-color,color,transform] duration-150 select-none enabled:active:translate-y-px disabled:cursor-not-allowed disabled:opacity-70',
        size === 'md' ? 'h-9 px-3.5 text-base' : 'h-7 px-2.5 text-sm',
        styles[variant],
        className,
      )}
      {...props}
    />
  ),
);
Button.displayName = 'Button';
