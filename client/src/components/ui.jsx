import { forwardRef } from 'react';
import { Loader2 } from 'lucide-react';

// forwardRef so a Card can be the target of the Fullscreen API.
export const Card = forwardRef(function Card({ className = '', children, ...rest }, ref) {
  return (
    <div ref={ref} className={`glass p-5 ${className}`} {...rest}>
      {children}
    </div>
  );
});

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-white">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-white/50">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function Badge({ children, tone = 'neutral', className = '' }) {
  const tones = {
    neutral: 'bg-white/[0.07] text-white/70 border-white/10',
    info: 'bg-electric-500/15 text-electric-300 border-electric-500/30',
    success: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    warn: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    danger: 'bg-red-500/15 text-red-300 border-red-500/30',
    violet: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${tones[tone]} ${className}`}>
      {children}
    </span>
  );
}

export function Stat({ label, value, hint, tone = 'info', icon: Icon }) {
  const ring = {
    info: 'text-electric-300',
    success: 'text-emerald-300',
    warn: 'text-amber-300',
    danger: 'text-red-300',
    neutral: 'text-white/70',
  }[tone];
  return (
    <div className="glass p-4">
      <div className="flex items-center justify-between">
        <span className="label">{label}</span>
        {Icon ? <Icon className={`h-4 w-4 ${ring}`} strokeWidth={1.75} /> : null}
      </div>
      <div className="mt-3 font-display text-3xl font-semibold tabular-nums text-white">{value}</div>
      {hint ? <div className="mt-1 text-xs text-white/40">{hint}</div> : null}
    </div>
  );
}

export function Spinner({ className = 'h-4 w-4' }) {
  return <Loader2 className={`animate-spin ${className}`} />;
}

export function Loading({ label = 'Loading…' }) {
  return (
    <div className="flex items-center gap-3 px-4 py-10 text-sm text-white/50">
      <Spinner className="h-4 w-4 text-electric-400" />
      {label}
    </div>
  );
}

export function EmptyState({ title, description, action }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/10 px-6 py-14 text-center">
      <p className="text-sm font-medium text-white/70">{title}</p>
      {description ? <p className="max-w-md text-xs text-white/40">{description}</p> : null}
      {action}
    </div>
  );
}

export function Field({ label, hint, error, children }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <div className="mt-1.5">{children}</div>
      {error ? (
        <span className="mt-1 block text-xs text-red-400">{error}</span>
      ) : hint ? (
        <span className="mt-1 block text-xs text-white/35">{hint}</span>
      ) : null}
    </label>
  );
}

export function Modal({ open, title, onClose, children, footer, width = 'max-w-lg' }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className={`glass-strong relative w-full ${width} animate-fade-up p-6`}>
        <div className="mb-4 flex items-start justify-between gap-4">
          <h3 className="font-display text-lg font-semibold text-white">{title}</h3>
          <button onClick={onClose} className="text-white/40 transition hover:text-white" aria-label="Close">
            ✕
          </button>
        </div>
        {children}
        {footer ? <div className="mt-6 flex justify-end gap-2">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Notice({ tone = 'info', children }) {
  const map = {
    info: 'border-electric-500/30 bg-electric-500/10 text-electric-200',
    success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200',
    warn: 'border-amber-500/30 bg-amber-500/10 text-amber-200',
    danger: 'border-red-500/30 bg-red-500/10 text-red-200',
  };
  return <div className={`rounded-xl border px-4 py-3 text-sm ${map[tone]}`}>{children}</div>;
}

export function Bar({ value, tone = 'info' }) {
  const color = { info: 'bg-electric-400', success: 'bg-emerald-400', warn: 'bg-amber-400', danger: 'bg-red-400' }[tone];
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
      <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%` }} />
    </div>
  );
}
