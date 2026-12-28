import type { ReactNode } from 'react';

export interface Column<T> {
  header: string;
  render: (item: T) => ReactNode;
}

export function DataTable<T extends { id: string }>({ columns, data, empty }: { columns: Column<T>[]; data: T[] | null; empty: ReactNode }) {
  return (
    <div className="glass-card overflow-x-auto rounded-xl">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-zinc-800/60">
            {columns.map((col, i) => (
              <th key={i} className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{col.header}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800/40">
          {data?.length ? data.map(item => (
            <tr key={item.id} className="hover:bg-zinc-800/30">
              {columns.map((col, i) => <td key={i} className="px-4 py-3 align-top text-zinc-300">{col.render(item)}</td>)}
            </tr>
          )) : (
            <tr><td colSpan={columns.length} className="px-4 py-12 text-center text-zinc-500">{data ? empty : 'Loading…'}</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
