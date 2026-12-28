import type { ButtonHTMLAttributes, ReactNode } from 'react';

// 扩展页面（options、applications、popup）共用的几个小组件

export function Section({
  title,
  headingId,
  description,
  children,
}: {
  title: string;
  /** 标题的 id：这一块里的 form 用 aria-labelledby 指过来 */
  headingId?: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
      <h2 id={headingId} className="text-base font-semibold">
        {title}
      </h2>
      {description && <div className="mt-1 space-y-1 text-slate-500">{description}</div>}
      <div className="mt-4 space-y-3">{children}</div>
    </section>
  );
}

type Variant = 'primary' | 'secondary' | 'danger';

const VARIANT: Record<Variant, string> = {
  primary: 'bg-slate-900 text-white hover:bg-slate-700',
  secondary: 'border border-slate-300 bg-white hover:bg-slate-50',
  danger: 'border border-red-300 bg-white text-red-700 hover:bg-red-50',
};

export function Button({
  variant = 'secondary',
  small = false,
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; small?: boolean }) {
  const size = small ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-sm';
  return (
    <button
      type="button"
      className={`rounded-md font-medium disabled:cursor-not-allowed disabled:opacity-40 ${size} ${VARIANT[variant]} ${className}`}
      {...props}
    />
  );
}

export type Tone = 'ok' | 'warn' | 'error' | 'info';

const TONE: Record<Tone, string> = {
  ok: 'text-green-700',
  warn: 'text-amber-700',
  error: 'text-red-700',
  info: 'text-slate-500',
};

export type StatusMessage = { tone: Tone; text: string };

export function Status({ message }: { message: StatusMessage | null }) {
  if (!message) return null;
  return <p className={`text-sm ${TONE[message.tone]}`}>{message.text}</p>;
}

export const INPUT = 'rounded-md border border-slate-300 px-2 py-1.5 text-sm focus:border-slate-500 focus:outline-none';

export const SELECT = 'rounded-md border border-slate-400 bg-white px-2 py-1.5';

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
