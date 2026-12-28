'use client';

import { useState } from 'react';
import { searchMemory, type MemoryEntry } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { usePoll } from '@/lib/use-poll';
import { DataTable, type Column } from '@/components/data-table';
import { inputClass, PageHeader, Problem, Select } from '@/components/page';

const columns: Column<MemoryEntry>[] = [
  { header: 'Memory', render: m => <p className="max-w-xl whitespace-pre-wrap break-words text-zinc-200">{m.content}</p> },
  { header: 'Belongs to', render: m => m.owner ?? <span className="text-zinc-500">everyone</span> },
  { header: 'Layer', render: m => <span className="text-xs text-zinc-400">{m.layer}</span> },
  { header: 'Tags', render: m => <span className="text-xs text-zinc-500">{m.tags.join(', ')}</span> },
  { header: 'Saved', render: m => <span className="whitespace-nowrap text-xs text-zinc-500">{dateTime(m.timestamp)}</span> },
];

export default function MemoryPage() {
  const [query, setQuery] = useState('');
  const [layer, setLayer] = useState('');
  const { data, error } = usePoll(() => searchMemory(query.trim(), layer || undefined), 10_000, `${query.trim()}|${layer}`);

  return (
    <div className="space-y-6">
      <PageHeader title="Memory">What your agents remember, the latest first.</PageHeader>
      <div className="flex flex-wrap gap-3">
        <input aria-label="Search memories" type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search memories…" className={`${inputClass} min-w-60 flex-1`} />
        <Select label="Layer" value={layer} onChange={setLayer} options={[['', 'All layers'], ['longterm', 'Long-term'], ['session', 'Session'], ['working', 'Working'], ['organizational', 'Organizational'], ['global', 'Global']]} />
      </div>
      {error && <Problem>{error}</Problem>}
      <DataTable columns={columns} data={data} empty={query.trim() || layer ? 'No memory matches.' : 'No memories yet. Agents save them as they learn about people.'} />
    </div>
  );
}
