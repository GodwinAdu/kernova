'use client';

import { fetchMetrics, type Metrics } from '@/lib/api';
import { compact, count, duration, money, uptime } from '@/lib/format';
import { usePoll } from '@/lib/use-poll';
import { DataTable, type Column } from '@/components/data-table';
import { PageHeader, Problem } from '@/components/page';
import { StatCard } from '@/components/stat-card';

type ModelRow = Metrics['last24h']['models'][number] & { id: string };

const columns: Column<ModelRow>[] = [
  { header: 'Model', render: m => <span className="font-mono text-xs text-zinc-200">{m.id}</span> },
  { header: 'Answered', render: m => <span className="tabular-nums">{count(m.requests)}</span> },
  { header: 'Failed', render: m => <span className={`tabular-nums ${m.failed ? 'text-red-300' : 'text-zinc-500'}`}>{count(m.failed)}</span> },
  { header: 'Tokens', render: m => <span className="tabular-nums">{compact(m.tokens)}</span> },
  { header: 'Average time', render: m => <span className="tabular-nums">{duration(m.avgLatencyMs)}</span> },
];

export default function MonitoringPage() {
  const { data: metrics, error } = usePoll(fetchMetrics, 5000);
  const day = metrics?.last24h;
  return (
    <div className="space-y-6">
      <PageHeader title="Monitoring">Model use over the last 24 hours{metrics ? `. This process has been up ${uptime(metrics.uptime)}.` : ''}</PageHeader>
      {error && <Problem>{error}</Problem>}
      {day?.partial && <p className="text-xs text-amber-300">This app is busy: the figures cover its latest 5,000 model events.</p>}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard title="Model calls" value={day ? count(day.requests) : '–'} />
        <StatCard title="Failed" value={metrics ? `${(metrics.errorRate * 100).toFixed(1)}%` : '–'} subtitle={day ? `${count(day.failed)} calls; another model may have answered` : undefined} />
        <StatCard title="Tokens in" value={day ? compact(day.promptTokens) : '–'} />
        <StatCard title="Tokens out" value={day ? compact(day.completionTokens) : '–'} />
        <StatCard title="Estimated cost" value={day ? money(day.costUsd) : '–'} />
      </div>
      <DataTable columns={columns} data={day ? day.models.map(m => ({ ...m, id: `${m.provider}:${m.model}` })) : null} empty="No model calls in the last 24 hours." />
    </div>
  );
}
