import type { ReactNode } from 'react';

export function PageHeader({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold text-white">{title}</h1>
        <p className="mt-0.5 text-sm text-zinc-500">{children}</p>
      </div>
      {aside}
    </div>
  );
}

export function Problem({ children }: { children: ReactNode }) {
  return <div role="alert" className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-300">{children}</div>;
}

export function Select({ label, value, options, onChange }: { label: string; value: string; options: Array<[value: string, text: string]>; onChange: (value: string) => void }) {
  return (
    <select aria-label={label} value={value} onChange={e => onChange(e.target.value)} className="rounded-md border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white focus:border-kernova-500 focus:outline-none">
      {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
    </select>
  );
}

export const inputClass = 'rounded-md border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-kernova-500 focus:outline-none disabled:opacity-50';
export const buttonClass = 'rounded-md bg-kernova-600 px-4 py-2 text-sm font-medium text-white hover:bg-kernova-500 disabled:cursor-not-allowed disabled:opacity-50';
