'use client';

import { useState } from 'react';
import { fetchEvents } from '@/lib/api';
import { clock } from '@/lib/format';
import { usePoll } from '@/lib/use-poll';
import { PageHeader, Problem, Select } from '@/components/page';

const categories: Array<[string, string]> = [['', 'All kinds'], ['agent', 'Agents'], ['intent', 'Requests'], ['model', 'Models'], ['tool', 'Tools'], ['memory', 'Memory'], ['workflow', 'Workflows'], ['governance', 'Safety and policy'], ['identity', 'Identity'], ['system', 'System']];
const severities: Array<[string, string]> = [['', 'All levels'], ['info', 'Info'], ['warn', 'Warnings'], ['error', 'Errors'], ['critical', 'Critical']];
const badge: Record<string, string> = { error: 'bg-red-500/20 text-red-300', critical: 'bg-red-500/20 text-red-300', warn: 'bg-amber-500/20 text-amber-300' };

export default function EventsPage() {
  const [category, setCategory] = useState('');
  const [severity, setSeverity] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const { data: events, error } = usePoll(() => fetchEvents({ category, severity, limit: 100 }), 2000, `${category}|${severity}`);

  return (
    <div className="space-y-6">
      <PageHeader title="Events" aside={<div className="flex gap-3"><Select label="Kind" value={category} onChange={setCategory} options={categories} /><Select label="Level" value={severity} onChange={setSeverity} options={severities} /></div>}>
        Everything that happens in your app, live. Click one for its details.
      </PageHeader>
      {error && <Problem>{error}</Problem>}
      <div className="glass-card divide-y divide-zinc-800/50 overflow-hidden rounded-xl">
        {!events?.length && <p className="px-4 py-12 text-center text-sm text-zinc-500">{events ? 'No events match.' : 'Loading…'}</p>}
        {events?.map(event => (
          <div key={event.id}>
            <button onClick={() => setExpanded(expanded === event.id ? null : event.id)} aria-expanded={expanded === event.id} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-zinc-800/30">
              <span className="w-20 shrink-0 text-xs tabular-nums text-zinc-500">{clock(event.timestamp)}</span>
              <span className={`w-14 shrink-0 rounded px-2 py-0.5 text-center text-xs ${badge[event.severity] ?? 'bg-zinc-700/40 text-zinc-400'}`}>{event.severity}</span>
              <span className="flex-1 truncate text-sm text-zinc-200">{event.message}</span>
              <span className="hidden font-mono text-xs text-zinc-500 md:block">{event.type}</span>
            </button>
            {expanded === event.id && (
              <pre className="mx-4 mb-3 overflow-auto rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-400">{JSON.stringify(event.data ?? {}, null, 2)}</pre>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
