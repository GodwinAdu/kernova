/**
 * What `kernova dev` shows: the agent server's and Next.js's startup output turned into one status
 * line each and a box of links, then their logs under a coloured name. The details they print at
 * startup (the route list, the counts, Next.js's own address lines) are read here, not repeated;
 * `kernova dev --verbose` shows every line as it comes.
 */
import { paint } from './ui.js';

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '');
}

/** Splits a stream's chunks into whole lines, keeping a partial last line for the next chunk */
export class LineSplitter {
  private rest = '';

  push(chunk: string): string[] {
    const lines = (this.rest + chunk).split(/\r?\n/);
    this.rest = lines.pop() ?? '';
    return lines;
  }

  flush(): string[] {
    const last = this.rest;
    this.rest = '';
    return last ? [last] : [];
  }
}

export interface AgentFacts {
  agents?: number;
  tools?: number;
  teams?: number;
  triggers?: number;
  remotes?: number;
  memory?: string;
  skills?: string[];
  store?: string;
  /** No AI keys: the keyless free models answer */
  keyless?: boolean;
}

/**
 * hide: read into the facts, not shown; show: a log line; ready: the server is listening;
 * reload: tsx saw a change and restarts it; failed: it couldn't start
 */
export type AgentLineKind = 'hide' | 'show' | 'ready' | 'reload' | 'failed';

export function readAgentLine(raw: string, facts: AgentFacts): { kind: AgentLineKind; text?: string } {
  const line = stripAnsi(raw).trim();
  if (!line) return { kind: 'hide' };

  const tsx = /\[tsx\]\s*(.*)$/.exec(line);
  if (tsx) {
    const change = /change in (\S+)/.exec(tsx[1]);
    return /restarting|rerunning/i.test(tsx[1]) ? { kind: 'reload', text: change ? change[1].replace(/\\/g, '/').replace(/^\.\//, '') : undefined } : { kind: 'show', text: tsx[1] };
  }

  const count = /^[├└]─\s*(Agents|Tools|Teams|Triggers|Remotes):\s*(\d+)/.exec(line);
  if (count) {
    facts[count[1].toLowerCase() as 'agents'] = Number(count[2]);
    return { kind: 'hide' };
  }
  const memory = /^✓ Memory Engine.*adapter: ([\w-]+)/.exec(line);
  if (memory) { facts.memory = memory[1]; return { kind: 'hide' }; }
  const skills = /^✓ Skills: (.+)$/.exec(line);
  if (skills) { facts.skills = skills[1].split(/,\s*/); return { kind: 'hide' }; }
  const store = /^✓ Conversation store: (\w+)/.exec(line);
  if (store) { facts.store = store[1]; return { kind: 'hide' }; }
  if (/^\[Kernova\] No AI keys set/.test(line)) { facts.keyless = true; return { kind: 'hide' }; }

  if (/^⚡ Agent API ready/.test(line)) return { kind: 'ready' };
  if (/^Failed to start agent server/.test(line)) return { kind: 'failed', text: line };
  if (
    /^🧠 Kernova Framework Server/.test(line)
    || /^[├└]─/.test(line)
    || /^📡 Routes:/.test(line)
    || /^(GET|POST|PUT|PATCH|DELETE)\s+\//.test(line)
    || /^\[Kernova\] Kernel started/.test(line)
    || /^\[MemoryEngine\] Initialized/.test(line)
    || /^✓ (Rate limiter|Middleware):/.test(line)
    // The summary counts them; with many triggers these buried everything else on each reload
    || /^[⏰⚡] Trigger: ".*" (→|missed .*\)$)/u.test(line)
  ) return { kind: 'hide' };

  return { kind: 'show' };
}

export interface AppFacts {
  next?: string;
  bundler?: string;
  network?: string;
  readyIn?: string;
}

/** Next.js's startup lines, read into the facts; everything else is shown */
export function readAppLine(raw: string, facts: AppFacts): { kind: 'hide' | 'show' | 'ready' } {
  const line = stripAnsi(raw).trim();
  if (!line) return { kind: 'hide' };
  const next = /^▲ Next\.js (\S+)(?: \(([^)]+)\))?/.exec(line);
  if (next) {
    facts.next = next[1];
    facts.bundler = next[2];
    return { kind: 'hide' };
  }
  const network = /^- Network:\s+(\S+)/.exec(line);
  if (network) { facts.network = network[1]; return { kind: 'hide' }; }
  const ready = /^✓ Ready in (\S+)/.exec(line);
  if (ready) { facts.readyIn = ready[1]; return { kind: 'ready' }; }
  if (/^- (Local|Environments|Experiments)\b/.test(line) || /^· \w+/.test(line) || /^✓ (Starting|Running next\.config)/.test(line)) return { kind: 'hide' };
  return { kind: 'show' };
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** "1 agent · 1 tool · sqlite memory · skill clear-writing" */
export function agentSummary(facts: AgentFacts): string {
  const parts: string[] = [];
  if (facts.agents !== undefined) parts.push(plural(facts.agents, 'agent'));
  if (facts.tools) parts.push(plural(facts.tools, 'tool'));
  if (facts.teams) parts.push(plural(facts.teams, 'team'));
  if (facts.triggers) parts.push(plural(facts.triggers, 'trigger'));
  if (facts.remotes) parts.push(plural(facts.remotes, 'remote'));
  if (facts.memory) parts.push(`${facts.memory} memory`);
  if (facts.skills?.length) parts.push(`${facts.skills.length === 1 ? 'skill' : 'skills'} ${facts.skills.join(', ')}`);
  return parts.join(' · ');
}

/** "Next.js 16.5.3 · Turbopack" */
export function appSummary(facts: AppFacts): string {
  return [facts.next ? `Next.js ${facts.next}` : 'Next.js', facts.bundler].filter(Boolean).join(' · ');
}

/** "1.2s" from Next.js's "1189ms", and seconds since a start time */
export function seconds(value: string | number): string {
  if (typeof value === 'number') return `${(value / 1000).toFixed(1)}s`;
  const ms = /^([\d.]+)ms$/.exec(value);
  return ms ? `${(Number(ms[1]) / 1000).toFixed(1)}s` : value;
}

/** A status line: "  ✓ agents   ready in 2.4s  ·  1 agent · 1 tool" */
export function statusLine(state: 'ok' | 'warn' | 'fail' | 'wait', name: string, text: string, detail?: string): string {
  const mark = { ok: paint.green('✓'), warn: paint.yellow('▲'), fail: paint.red('✗'), wait: paint.cyan('◌') }[state];
  return `  ${mark} ${paint.bold(name.padEnd(8))} ${text}${detail ? paint.dim(`  ·  ${detail}`) : ''}`;
}

/** Rows of label and value in a rounded box, as wide as its longest row */
export function box(rows: Array<[label: string, value: string]>): string[] {
  const labelWidth = Math.max(...rows.map(([label]) => label.length));
  const lines = rows.map(([label, value]) => ({ plain: `${label.padEnd(labelWidth)}   ${stripAnsi(value)}`, shown: `${paint.dim(label.padEnd(labelWidth))}   ${value}` }));
  const width = Math.max(...lines.map(l => [...l.plain].length)) + 4;
  return [
    paint.dim(`  ╭${'─'.repeat(width)}╮`),
    ...lines.map(l => `  ${paint.dim('│')}  ${l.shown}${' '.repeat(width - 4 - [...l.plain].length)}  ${paint.dim('│')}`),
    paint.dim(`  ╰${'─'.repeat(width)}╯`),
  ];
}

const TAG_COLOURS = { agents: paint.magenta, app: paint.cyan } as const;

/** A child's log line: "  12:04:31 agents │ message" */
export function logLine(name: 'agents' | 'app', text: string, at = new Date()): string {
  const time = at.toTimeString().slice(0, 8);
  return `  ${paint.dim(time)} ${TAG_COLOURS[name](name.padEnd(6))} ${paint.dim('│')} ${text}`;
}

/** The keys `kernova dev` answers to in a terminal */
export function shortcuts(withAgents: boolean): string {
  const keys: Array<[string, string]> = [['o', 'open in browser'], ...(withAgents ? [['s', 'studio'] as [string, string], ['r', 'restart agents'] as [string, string], ['f', 'free models'] as [string, string]] : []), ['c', 'clear'], ['q', 'quit']];
  return `  ${paint.dim('press')} ${keys.map(([key, what]) => `${paint.bold(key)} ${paint.dim(what)}`).join(paint.dim('  ·  '))}`;
}
