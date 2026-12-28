'use client';

import { useState } from 'react';
import { fetchLogs } from '@/lib/api';
import { clock } from '@/lib/format';
import { usePoll } from '@/lib/use-poll';
import { PageHeader, Problem, Select } from '@/components/page';

const levelColour: Record<string, string> = { debug: 'text-zinc-500', info: 'text-blue-300', warn: 'text-amber-300', error: 'text-red-300' };

export default function LogsPage() {
  const [level, setLevel] = useState('');
  const { data: logs, error } = usePoll(() => fetchLogs({ level, limit: 200 }), 3000, level);

  return (
    <div className="space-y-6">
      <PageHeader title="Logs" aside={<Select label="Level" value={level} onChange={setLevel} options={[['', 'All levels'], ['debug', 'Debug'], ['info', 'Info'], ['warn', 'Warnings'], ['error', 'Errors']]} />}>
        The same activity as plain lines, the latest first.
      </PageHeader>
      {error && <Problem>{error}</Problem>}
      <div className="max-h-[75vh] overflow-auto rounded-xl border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs">
        {!logs?.length && <p className="py-8 text-center text-zinc-500">{logs ? 'No lines at this level.' : 'Loading…'}</p>}
        {logs?.map(log => (
          <div key={log.id} className="flex gap-3 rounded px-2 py-1 hover:bg-zinc-900">
            <span className="w-20 shrink-0 text-zinc-500">{clock(log.timestamp)}</span>
            <span className={`w-12 shrink-0 ${levelColour[log.level] ?? 'text-zinc-400'}`}>{log.level.toUpperCase()}</span>
            <span className="w-28 shrink-0 truncate text-zinc-500">{log.source}</span>
            <span className="min-w-0 flex-1 break-words text-zinc-300">{log.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
