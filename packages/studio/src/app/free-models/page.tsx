'use client';

import { useEffect, useState } from 'react';
import { StatCard } from '@/components/stat-card';
import { fetchFreeReport, type FreeReport } from '@/lib/api';

const compact = (n: number) =>
  n < 1000 ? String(n) : n < 1_000_000 ? `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}K` : `${(n / 1_000_000).toFixed(1)}M`;
const money = (usd: number) => (usd > 0 && usd < 0.01 ? '< $0.01' : `$${usd.toFixed(2)}`);

export default function FreeModelsPage() {
  const [report, setReport] = useState<FreeReport | null | undefined>(undefined);

  useEffect(() => {
    const load = async () => setReport(await fetchFreeReport());
    load();
    const interval = setInterval(load, 10_000);
    return () => clearInterval(interval);
  }, []);

  const models = [...(report?.models ?? [])].sort((a, b) => b.month.requests - a.month.requests);
  const monthName = report ? new Date(`${report.month}-01T00:00:00Z`).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Free Models</h1>
        <p className="text-sm text-zinc-500 mt-0.5">What the free models answered for this app, and what that saved • Auto-refreshing</p>
      </div>

      {report === null && (
        <div className="glass-card rounded-xl p-4 text-sm text-zinc-400">
          The app didn&apos;t answer <code className="text-zinc-300">/v1/free-models</code>. Start it, or update <code className="text-zinc-300">@kernova/core</code> to 2.6 or later.
        </div>
      )}

      {report && (
        <>
          <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-5">
            <p className="text-[11px] font-medium uppercase tracking-wider text-emerald-400/80">Saved in {monthName}</p>
            <p className="mt-1 text-4xl font-semibold tabular-nums text-emerald-300">{money(report.savedUsd)}</p>
            <p className="mt-1 text-xs text-zinc-400">
              {report.requests.toLocaleString('en-US')} requests and {compact(report.tokens)} tokens answered for free.
              {' '}Estimated at ${report.costPerMillionTokens.toFixed(2)} per million tokens on a paid model.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <StatCard title="Requests this month" value={report.requests.toLocaleString('en-US')} />
            <StatCard title="Tokens this month" value={compact(report.tokens)} />
            <StatCard title="Free models available" value={report.models.length} subtitle={report.models.length ? 'with the keys this app has' : 'add a free key: kernova models free'} />
          </div>

          <div className="glass-card overflow-hidden rounded-xl">
            <table className="w-full text-sm">
              <thead className="border-b border-zinc-800/60 text-left text-[11px] uppercase tracking-wider text-zinc-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Model</th>
                  <th className="px-4 py-3 font-medium">Today</th>
                  <th className="px-4 py-3 font-medium">This month</th>
                  <th className="px-4 py-3 font-medium">Limit used</th>
                </tr>
              </thead>
              <tbody>
                {models.map((m) => {
                  const used = m.usedFraction === null ? null : Math.round(m.usedFraction * 100);
                  return (
                    <tr key={`${m.provider}:${m.model}`} className="border-b border-zinc-800/40 last:border-0">
                      <td className="px-4 py-3">
                        <div className="text-zinc-200">{m.name}</div>
                        <div className="text-[11px] text-zinc-500">
                          {m.provider}:{m.model}
                          {m.tier !== 'free' && <span className="ml-1.5 text-amber-400/80">{m.tier}</span>}
                          {m.sharedLimits && <span className="ml-1.5">· limits shared across the provider</span>}
                        </div>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-zinc-300">{m.today.requests} req · {compact(m.today.tokens)} tok</td>
                      <td className="px-4 py-3 tabular-nums text-zinc-300">{m.month.requests} req · {compact(m.month.tokens)} tok</td>
                      <td className="px-4 py-3">
                        {used === null ? (
                          <span className="text-zinc-600">no known limit</span>
                        ) : (
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-24 overflow-hidden rounded-full bg-zinc-800">
                              <div className={`h-full ${used >= 90 ? 'bg-red-500' : used >= 60 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${used}%` }} />
                            </div>
                            <span className="tabular-nums text-xs text-zinc-400">{used}%</span>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!models.length && (
                  <tr><td colSpan={4} className="px-4 py-6 text-center text-zinc-500">No free models are set up. Run <code>kernova models free</code> to see which free keys to get.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
