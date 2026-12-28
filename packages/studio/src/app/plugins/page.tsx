'use client';

import { fetchPlugins } from '@/lib/api';
import { usePoll } from '@/lib/use-poll';
import { DataTable, type Column } from '@/components/data-table';
import { PageHeader, Problem } from '@/components/page';

interface Tool { id: string; listed: string; description: string; from: string }

const columns: Column<Tool>[] = [
  { header: 'Tool', render: t => <span className="whitespace-nowrap font-mono text-xs text-white">{t.listed}</span> },
  { header: 'What it does', render: t => <p className="max-w-2xl text-xs text-zinc-400">{t.description}</p> },
  { header: 'From', render: t => <span className="whitespace-nowrap text-xs text-zinc-500">{t.from}</span> },
];

export default function ToolsPage() {
  const { data, error } = usePoll(fetchPlugins, 15_000);
  const tools = data?.flatMap(p => p.tools.map(t => ({ listed: t.id, description: t.description, id: `${p.id}/${t.id}`, from: p.id.startsWith('fw_') ? 'your app' : p.id === '@kernova/built-in-tools' ? 'built in' : p.name }))) ?? null;
  return (
    <div className="space-y-6">
      <PageHeader title="Tools">What your agents can use. An agent uses the ones listed in its <code className="text-zinc-300">tools</code>.</PageHeader>
      {error && <Problem>{error}</Problem>}
      <DataTable columns={columns} data={tools} empty="No tools." />
    </div>
  );
}
