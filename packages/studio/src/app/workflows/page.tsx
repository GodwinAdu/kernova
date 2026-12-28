'use client';

import { fetchWorkflows, type Workflow } from '@/lib/api';
import { usePoll } from '@/lib/use-poll';
import { DataTable, type Column } from '@/components/data-table';
import { PageHeader, Problem } from '@/components/page';

const columns: Column<Workflow>[] = [
  { header: 'Workflow', render: w => <><span className="font-medium text-white">{w.name}</span>{w.description && <p className="mt-0.5 text-xs text-zinc-500">{w.description}</p>}</> },
  { header: 'Steps', render: w => <span className="tabular-nums">{w.steps}</span> },
  { header: 'Now', render: w => <span className={w.status === 'active' ? 'text-emerald-300' : 'text-zinc-500'}>{w.status === 'active' ? 'running' : 'not running'}</span> },
];

export default function WorkflowsPage() {
  const { data, error } = usePoll(fetchWorkflows, 5000);
  return (
    <div className="space-y-6">
      <PageHeader title="Workflows">The workflows defined in your code.</PageHeader>
      {error && <Problem>{error}</Problem>}
      <DataTable columns={columns} data={data} empty="No workflows. Define one in code with kernel.workflows.define()." />
    </div>
  );
}
