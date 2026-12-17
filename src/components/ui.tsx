import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

export function Panel({ title, hint, actions, children, className = '' }: {
  title?: string; hint?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={`rounded-2xl border border-line bg-panel p-5 sm:p-6 ${className}`}>
      {title && (
        <header className="mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">{title}</h2>
            {hint && <p className="mt-1 max-w-2xl text-sm text-dim">{hint}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

const STYLES = {
  primary: 'bg-accent text-page hover:bg-sky-300',
  plain: 'border border-line bg-raised text-ink hover:border-faint',
  danger: 'bg-bad text-page enabled:hover:bg-red-300',
};

export function Button({ kind = 'plain', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: keyof typeof STYLES }) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-3.5 text-sm font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${STYLES[kind]} ${className}`}
      {...props}
    />
  );
}

/** Asks once more before doing something that can't be undone. */
export function ConfirmButton({ label, confirm, onConfirm, disabled }: { label: string; confirm: string; onConfirm: () => void; disabled?: boolean }) {
  const [asking, setAsking] = useState(false);
  return (
    <Button
      disabled={disabled}
      className={asking ? 'border-warn text-warn' : ''}
      onBlur={() => setAsking(false)}
      onClick={() => {
        if (asking) onConfirm();
        setAsking(!asking);
      }}
    >
      {asking ? confirm : label}
    </Button>
  );
}

export function Segmented<T extends string | number>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1 rounded-lg border border-line bg-well p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={`min-h-8 flex-1 rounded-md px-3 text-sm whitespace-nowrap transition-colors ${o.value === value ? 'bg-raised font-medium text-ink' : 'text-dim hover:text-ink'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Slider({ label, hint, value, display, min, max, step, onChange }: {
  label: string; hint: string; value: number; display: string; min: number; max: number; step: number; onChange: (value: number) => void;
}) {
  return (
    <label className="block">
      <span className="flex justify-between text-sm">
        {label}
        <span className="font-mono text-dim">{display}</span>
      </span>
      <input
        type="range"
        className="my-1.5"
        style={{ '--fill': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties}
        {...{ value, min, max, step }}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="block text-sm text-faint">{hint}</span>
    </label>
  );
}

export function Message({ result }: { result: { ok: boolean; text: string } | null }) {
  return (
    <p role="status" className={`text-sm ${result?.ok ? 'text-good' : 'text-bad'}`}>
      {result?.text}
    </p>
  );
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <Button onClick={copy}>
      {copied ? <Check size={16} /> : <Copy size={16} />}
      {copied ? 'Copied' : label}
    </Button>
  );
}

export function Code({ text, label }: { text: string; label: string }) {
  return (
    <pre tabIndex={0} aria-label={label} className="max-h-[32rem] overflow-auto rounded-xl border border-line bg-well p-4 font-mono text-[13px] leading-relaxed text-dim">
      {text}
    </pre>
  );
}

export const Dot = ({ color }: { color: string }) => (
  <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-sm" style={{ background: color }} />
);
