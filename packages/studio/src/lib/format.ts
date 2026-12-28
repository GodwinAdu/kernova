export const count = (n: number) => n.toLocaleString('en-US');

export const compact = (n: number) =>
  n < 1000 ? String(n) : n < 1_000_000 ? `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}K` : `${(n / 1_000_000).toFixed(1)}M`;

export const money = (usd: number) => (usd > 0 && usd < 0.01 ? '< $0.01' : `$${usd.toFixed(2)}`);

export const duration = (ms: number | null) =>
  ms === null ? '–' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;

export function uptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m` : `${Math.floor(seconds)}s`;
}

/** SQLite's times ("2026-01-31 10:00:00") are UTC without saying so */
const parse = (time: string) => new Date(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?$/.test(time) ? `${time.replace(' ', 'T')}Z` : time);

export function dateTime(time: string | undefined): string {
  const date = time ? parse(time) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleString() : '–';
}

export function clock(time: string): string {
  const date = parse(time);
  return Number.isNaN(date.getTime()) ? '–' : date.toLocaleTimeString();
}
