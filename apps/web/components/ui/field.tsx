import { forwardRef, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes, useId } from 'react';
import { cn } from '@/lib/utils';

const control = 'w-full rounded-md border border-line-strong bg-surface px-2.5 text-base text-ink shadow-[0_1px_0_rgb(29_39_51/0.03)] transition-[border-color,box-shadow] duration-150 placeholder:text-ink-faint hover:border-ink-faint/60 focus:border-primary focus:outline-none focus:ring-3 focus:ring-primary/15 disabled:bg-paper disabled:text-ink-faint disabled:hover:border-line-strong aria-[invalid=true]:border-danger aria-[invalid=true]:focus:ring-danger/15';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} className={cn(control, 'h-9', className)} {...p} />
));
Input.displayName = 'Input';

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...p }, ref) => (
  <select ref={ref} className={cn(control, 'h-9 pr-8', className)} {...p} />
));
Select.displayName = 'Select';

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => (
  <textarea ref={ref} className={cn(control, 'py-2 min-h-20', className)} {...p} />
));
Textarea.displayName = 'Textarea';

/** Label + control + hint/error, wired with aria attributes. `children` receives the generated id. */
export function Field({ label, error, hint, className, children }: {
  label: string; error?: string; hint?: ReactNode; className?: string;
  children: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby'?: string }) => ReactNode;
}) {
  const id = useId();
  const describedBy = error || hint ? `${id}-desc` : undefined;
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <label htmlFor={id} className="text-sm font-medium text-ink-soft">{label}</label>
      {children({ id, 'aria-invalid': Boolean(error), 'aria-describedby': describedBy })}
      {(error || hint) && (
        <p id={describedBy} className={cn('text-sm', error ? 'text-danger' : 'text-ink-faint')}>{error ?? hint}</p>
      )}
    </div>
  );
}

export function Checkbox({ label, checked, onChange, disabled }: { label: ReactNode; checked: boolean; onChange(v: boolean): void; disabled?: boolean }) {
  return (
    <label className={cn('inline-flex items-center gap-2 text-base', disabled ? 'text-ink-faint' : 'cursor-pointer')}>
      <input type="checkbox" className="size-4 accent-primary" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
