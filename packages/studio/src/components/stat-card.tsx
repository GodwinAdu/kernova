export function StatCard({ title, value, subtitle }: { title: string; value: string | number; subtitle?: string }) {
  return (
    <div className="glass-card rounded-xl p-4">
      <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">{title}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-white">{value}</p>
      {subtitle && <p className="mt-1 text-[11px] text-zinc-500">{subtitle}</p>}
    </div>
  );
}
