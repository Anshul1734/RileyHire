import { AlertTriangle, CheckCircle2, Info, Loader2, type LucideIcon, XCircle } from 'lucide-react';
import Link from 'next/link';
import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/* ---------------------------------------------------------------- buttons */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-ghost';
type ButtonSize = 'sm' | 'md' | 'lg';

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-primary-ink shadow-sm hover:bg-primary-hover',
  secondary: 'border border-line bg-surface text-ink shadow-sm hover:bg-surface-2 hover:border-line-strong',
  ghost: 'text-ink-2 hover:bg-surface-2 hover:text-ink',
  danger: 'bg-critical text-white shadow-sm hover:brightness-110',
  'danger-ghost': 'text-critical-text hover:bg-critical-soft',
};
const BUTTON_SIZE: Record<ButtonSize, string> = {
  sm: 'h-8 gap-1.5 px-3 text-[13px]',
  md: 'h-9 gap-2 px-4 text-sm',
  lg: 'h-11 gap-2 px-5 text-[15px]',
};

export function buttonClass({
  variant = 'primary',
  size = 'md',
  className,
}: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}) {
  return cx(
    'inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-lg font-medium transition-colors disabled:pointer-events-none disabled:opacity-50',
    BUTTON_VARIANT[variant],
    BUTTON_SIZE[size],
    className,
  );
}

export function Button({
  variant,
  size,
  loading = false,
  icon: Icon,
  className,
  children,
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: LucideIcon;
}) {
  return (
    <button className={buttonClass({ variant, size, className })} disabled={disabled || loading} {...props}>
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : Icon && <Icon className="h-4 w-4" aria-hidden />}
      {children}
    </button>
  );
}

export function LinkButton({
  href,
  variant,
  size,
  icon: Icon,
  className,
  children,
}: {
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: LucideIcon;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link href={href} className={buttonClass({ variant, size, className })}>
      {Icon && <Icon className="h-4 w-4" aria-hidden />}
      {children}
    </Link>
  );
}

export function IconButton({
  icon: Icon,
  label,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string }) {
  return (
    <button
      aria-label={label}
      title={label}
      className={cx(
        'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <Icon className="h-4 w-4" aria-hidden />
    </button>
  );
}

/* ------------------------------------------------------------------ layout */

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
}) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <div className="mb-2">{eyebrow}</div>}
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-sm text-ink-2">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({
  title,
  description,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  const hasHeader = title || description || action;
  return (
    <section className={cx('rounded-xl border border-line bg-surface shadow-sm', className)}>
      {hasHeader && (
        <header className="flex items-start justify-between gap-3 px-5 pt-5">
          <div className="min-w-0">
            {title && <h2 className="text-[15px] font-semibold text-ink">{title}</h2>}
            {description && <p className="mt-1 text-sm text-ink-2">{description}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </header>
      )}
      <div className={cx(hasHeader ? 'px-5 pb-5 pt-4' : 'p-5', bodyClassName)}>{children}</div>
    </section>
  );
}

export function StatTile({
  label,
  value,
  hint,
  icon: Icon,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-ink-2">{label}</span>
        {Icon && <Icon className="h-4 w-4 text-ink-3" aria-hidden />}
      </div>
      <div className="tabular mt-2 text-[26px] font-semibold leading-none tracking-tight text-ink">{value}</div>
      {hint && <div className="mt-2 text-xs text-ink-3">{hint}</div>}
    </div>
  );
}

/* ------------------------------------------------------------- indicators */

export type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'info';

const BADGE_TONE: Record<Tone, string> = {
  neutral: 'bg-surface-2 text-ink-2 ring-line',
  good: 'bg-good-soft text-good ring-transparent',
  warn: 'bg-warn-soft text-warn ring-transparent',
  bad: 'bg-critical-soft text-critical-text ring-transparent',
  info: 'bg-accent-soft text-accent ring-transparent',
};
const DOT: Record<Tone, string> = {
  neutral: 'var(--text-3)',
  good: 'var(--good)',
  warn: 'var(--warning)',
  bad: 'var(--critical)',
  info: 'var(--accent)',
};

export function Badge({ tone = 'neutral', dot = true, children }: { tone?: Tone; dot?: boolean; children: ReactNode }) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
        BADGE_TONE[tone],
      )}
    >
      {dot && <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: DOT[tone] }} />}
      {children}
    </span>
  );
}

const ALERT: Record<Exclude<Tone, 'neutral'>, { cls: string; icon: LucideIcon }> = {
  info: { cls: 'border-accent/25 bg-accent-soft', icon: Info },
  good: { cls: 'border-transparent bg-good-soft', icon: CheckCircle2 },
  warn: { cls: 'border-transparent bg-warn-soft', icon: AlertTriangle },
  bad: { cls: 'border-transparent bg-critical-soft', icon: XCircle },
};
const ALERT_ICON: Record<Exclude<Tone, 'neutral'>, string> = {
  info: 'text-accent',
  good: 'text-good',
  warn: 'text-warn',
  bad: 'text-critical-text',
};

export function Alert({
  tone = 'info',
  title,
  icon,
  children,
  className,
}: {
  tone?: Exclude<Tone, 'neutral'>;
  title?: ReactNode;
  icon?: LucideIcon;
  children?: ReactNode;
  className?: string;
}) {
  const Icon = icon ?? ALERT[tone].icon;
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={cx('flex gap-3 rounded-xl border p-4', ALERT[tone].cls, className)}>
      <Icon className={cx('mt-0.5 h-[18px] w-[18px] shrink-0', ALERT_ICON[tone])} aria-hidden />
      <div className="min-w-0 text-sm text-ink">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={cx(title ? 'mt-1' : undefined, 'text-ink-2')}>{children}</div>}
      </div>
    </div>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <Alert tone="bad" className="my-3 py-3">
      {children}
    </Alert>
  );
}

export function Empty({
  icon: Icon,
  title,
  children,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('flex flex-col items-center rounded-xl border border-dashed border-line-strong px-6 py-10 text-center', className)}>
      {Icon && (
        <span className="mb-3 grid h-10 w-10 place-items-center rounded-full bg-surface-2 text-ink-3">
          <Icon className="h-5 w-5" aria-hidden />
        </span>
      )}
      <p className="text-sm font-medium text-ink">{title}</p>
      {children && <div className="mt-1 max-w-sm text-sm text-ink-2">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 aria-label="Loading" className={cx('h-5 w-5 animate-spin text-ink-3', className)} />;
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx('skeleton rounded-lg', className)} />;
}

export function PageLoader() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-8 w-56" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
      <Skeleton className="h-72" />
    </div>
  );
}

/* ------------------------------------------------------------------ forms */

export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1.5 block text-[13px] font-medium text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs text-ink-3">{hint}</span>}
    </label>
  );
}

const inputCls =
  'w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink shadow-sm outline-none transition placeholder:text-ink-3 hover:border-line-strong focus:border-accent focus:ring-[3px] focus:ring-accent/15 disabled:opacity-60';

export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(inputCls, 'h-9', p.className)} />;
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => (
  <select {...p} className={cx(inputCls, 'h-9 pr-8', p.className)} />
);
export const Textarea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <textarea {...p} className={cx(inputCls, 'min-h-28 py-2 leading-relaxed', p.className)} />
);

export function Segmented<T extends string | number>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; icon?: LucideIcon; title?: string }[];
  label: string;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cx('inline-flex rounded-lg bg-surface-2 p-0.5 ring-1 ring-inset ring-line', className)}>
      {options.map((o) => {
        const active = o.value === value;
        const Icon = o.icon;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={active}
            title={o.title}
            onClick={() => onChange(o.value)}
            className={cx(
              'inline-flex h-7 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-[13px] font-medium transition',
              active ? 'bg-surface text-ink shadow-sm ring-1 ring-line' : 'text-ink-2 hover:text-ink',
            )}
          >
            {Icon && <Icon className="h-3.5 w-3.5" aria-hidden />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Large selectable cards for choices that need a description. */
export function ChoiceCards<T extends string>({
  value,
  onChange,
  options,
  label,
  columns = 1,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; title: string; description?: string; badge?: ReactNode; icon?: LucideIcon }[];
  label: string;
  columns?: 1 | 2 | 3;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx('grid gap-2', columns === 2 && 'sm:grid-cols-2', columns === 3 && 'sm:grid-cols-3')}
    >
      {options.map((o) => {
        const active = o.value === value;
        const Icon = o.icon;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={cx(
              'flex items-start gap-3 rounded-lg border p-3 text-left transition',
              active ? 'border-accent bg-accent-soft ring-1 ring-accent' : 'border-line bg-surface hover:border-line-strong hover:bg-surface-2',
            )}
          >
            {Icon && <Icon className={cx('mt-0.5 h-4 w-4 shrink-0', active ? 'text-accent' : 'text-ink-3')} aria-hidden />}
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 text-sm font-medium text-ink">
                {o.title}
                {o.badge}
              </span>
              {o.description && <span className="mt-0.5 block text-xs leading-relaxed text-ink-2">{o.description}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition disabled:opacity-50',
        checked ? 'bg-accent' : 'bg-surface-3',
      )}
    >
      <span className={cx('inline-block h-4 w-4 rounded-full bg-white shadow transition', checked ? 'translate-x-[18px]' : 'translate-x-0.5')} />
    </button>
  );
}

/* ------------------------------------------------------------------ tables */

export const th = 'whitespace-nowrap px-4 py-2.5 text-left text-xs font-medium text-ink-3';
export const td = 'whitespace-nowrap px-4 py-3 text-sm text-ink';

export function Table({ children }: { children: ReactNode }) {
  return (
    <div className="-mx-5 overflow-x-auto">
      <table className="tabular w-full border-collapse [&_tbody_tr]:border-t [&_tbody_tr]:border-line [&_thead]:bg-surface-2/60">
        {children}
      </table>
    </div>
  );
}

/* ---------------------------------------------------------------- display */

/** Donut gauge for a 0-100 score. The number is always printed, so the arc is never the only cue. */
export function ScoreRing({ value, size = 132, label }: { value: number | null; size?: number; label?: string }) {
  const stroke = Math.max(8, Math.round(size / 13));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = value == null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-2)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--series-1)"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${(v / 100) * c} ${c}`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="tabular text-[34px] font-semibold leading-none tracking-tight text-ink" style={{ fontSize: size / 3.9 }}>
          {value == null ? '—' : Math.round(value)}
        </span>
        <span className="mt-1 text-xs text-ink-3">{label ?? 'out of 100'}</span>
      </div>
    </div>
  );
}

export function Avatar({ label, className }: { label: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cx('grid h-8 w-8 shrink-0 place-items-center rounded-full bg-surface-3 text-xs font-semibold uppercase text-ink-2', className)}
    >
      {label.slice(0, 2)}
    </span>
  );
}

/** RileyHire mark: a voice waveform in a rounded square. */
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="shrink-0">
      <rect width="32" height="32" rx="9" fill="#2563eb" />
      <g fill="#fff">
        <rect x="7.5" y="13" width="3" height="6" rx="1.5" />
        <rect x="12.5" y="9" width="3" height="14" rx="1.5" />
        <rect x="17.5" y="6.5" width="3" height="19" rx="1.5" />
        <rect x="22.5" y="11.5" width="3" height="9" rx="1.5" opacity="0.85" />
      </g>
    </svg>
  );
}

export function Logo({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-2.5', className)}>
      <LogoMark size={size} />
      <span className="text-[15px] font-semibold tracking-tight text-ink">RileyHire</span>
    </span>
  );
}
