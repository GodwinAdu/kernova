'use client';

import { fetchAgents, type Agent } from '@/lib/api';
import { count } from '@/lib/format';
import { usePoll } from '@/lib/use-poll';
import { AskAgent } from '@/components/ask-agent';
import { DataTable, type Column } from '@/components/data-table';
import { PageHeader, Problem } from '@/components/page';

const columns: Column<Agent>[] = [
  { header: 'Agent', render: a => (
    <div className="max-w-md">
      <span className="font-medium text-white">{a.name}</span>
      {a.id !== a.name && <span className="ml-2 font-mono text-xs text-zinc-500">{a.id}</span>}
      {a.description && <p className="mt-0.5 text-xs text-zinc-500">{a.description}</p>}
    </div>
  ) },
  { header: 'Model', render: a => <span className="font-mono text-xs text-zinc-400">{a.model}</span> },
  { header: 'Tools', render: a => <span className="text-xs text-zinc-400">{(a.tools ?? a.capabilities).join(', ') || '–'}</span> },
  { header: 'Last 24 hours', render: a => a.requests24h === undefined ? '–' : (
    <span className="tabular-nums">{count(a.requests24h)} answered{a.failed24h ? <span className="text-red-300"> · {count(a.failed24h)} failed</span> : ''}</span>
  ) },
];

export default function AgentsPage() {
  const { data, error } = usePoll(fetchAgents, 10_000);
  return (
    <div className="space-y-6">
      <PageHeader title="Agents">Your app&apos;s agents. Ask one something to try it.</PageHeader>
      {error && <Problem>{error}</Problem>}
      <AskAgent agents={data ?? []} />
      <DataTable columns={columns} data={data} empty="No agents yet. Add one in agents/, e.g. agents/helper.agent.ts." />
    </div>
  );
}
