'use client';

import Link from 'next/link';
import { fetchAgents, fetchEvents, fetchMetrics } from '@/lib/api';
import { clock, compact, count, duration, money, uptime } from '@/lib/format';
import { usePoll } from '@/lib/use-poll';
import { AskAgent } from '@/components/ask-agent';
import { useConnection } from '@/components/connection';
import { PageHeader, Problem } from '@/components/page';
import { StatCard } from '@/components/stat-card';

export default function DashboardPage() {
  const { about, connection } = useConnection();
  const { data: metrics, error } = usePoll(fetchMetrics, 5000);
  const { data: agents } = usePoll(fetchAgents, 15_000);
  const { data: events } = usePoll(() => fetchEvents({ limit: 8 }), 5000);
  const day = metrics?.last24h;

  return (
    <div className="space-y-6">
      <PageHeader title={about?.name ?? connection.name ?? 'Your app'}>
        {[about?.environment, connection.url, metrics && `up ${uptime(metrics.uptime)}`].filter(Boolean).join(' · ')}
      </PageHeader>
      {error && <Problem>{error}</Problem>}

      <section className="space-y-3">
        <h2 className="text-sm font-medium text-zinc-400">Last 24 hours</h2>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard title="Model calls" value={day ? count(day.requests) : '–'} subtitle={day?.failed ? `${count(day.failed)} more failed` : 'none failed'} />
          <StatCard title="Tokens" value={day ? compact(day.tokens) : '–'} subtitle={day ? `${compact(day.promptTokens)} in · ${compact(day.completionTokens)} out` : undefined} />
          <StatCard title="Average answer time" value={duration(day?.avgLatencyMs ?? null)} subtitle="per model call" />
          <StatCard title="Estimated cost" value={day ? money(day.costUsd) : '–'} subtitle="a rough estimate; free models $0" />
        </div>
      </section>

      <AskAgent agents={agents ?? []} />

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="glass-card rounded-xl p-4">
          <h2 className="mb-3 text-sm font-medium text-zinc-300">Just now</h2>
          <ul className="space-y-2 text-sm">
            {events?.map(event => (
              <li key={event.id} className="flex gap-3">
                <span className="w-20 shrink-0 tabular-nums text-zinc-500">{clock(event.timestamp)}</span>
                <span className={`truncate ${event.severity === 'error' ? 'text-red-300' : 'text-zinc-300'}`}>{event.message}</span>
              </li>
            ))}
            {events && !events.length && <li className="text-zinc-500">Nothing yet. Ask an agent something.</li>}
          </ul>
          <Link href="/events" className="mt-3 inline-block text-xs text-kernova-400 hover:text-kernova-300">All events</Link>
        </div>
        <div className="glass-card rounded-xl p-4">
          <h2 className="mb-3 text-sm font-medium text-zinc-300">This app</h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            <dt className="text-zinc-500">Agents</dt><dd className="text-zinc-300">{agents ? count(agents.length) : '–'}</dd>
            <dt className="text-zinc-500">Working on</dt><dd className="text-zinc-300">{metrics ? `${count(metrics.pendingTasks)} requests` : '–'}</dd>
            <dt className="text-zinc-500">Models from</dt><dd className="text-zinc-300">{about?.providers.join(', ') || 'no provider yet'}</dd>
            {Object.entries(about?.packages ?? {}).map(([name, version]) => (
              <div key={name} className="contents"><dt className="text-zinc-500">{name}</dt><dd className="font-mono text-xs leading-5 text-zinc-300">{version || '–'}</dd></div>
            ))}
          </dl>
        </div>
      </section>
    </div>
  );
}
