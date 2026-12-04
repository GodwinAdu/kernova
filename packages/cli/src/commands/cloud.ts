/**
 * Kernova Cloud from the terminal, with the same API key as `kernova deploy`:
 *
 *   kernova whoami                         who the key is, its scope and workspace
 *   kernova projects                       the workspace's projects
 *   kernova logs [-f] [--since 1h]         the app's output; -f follows it
 *   kernova deployments                    recent deployments, the live one marked
 *   kernova rollback [deployment-id]       make an earlier deployment live (default: the one before)
 *   kernova restart                        restart the app in place
 *   kernova env ls | set K=V… | rm K…      environment variables (values are never shown)
 *
 * The project is the folder's (the name `kernova deploy` uses), or --project <name or id>.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cloudRequest, CloudError, requireSession, seg, type CloudSession } from '../cloud.js';
import { parseEnv } from '../env-file.js';
import { info, success, warn } from '../ui.js';
import { projectNameOf } from './deploy.js';

// ─── Arguments ────────────────────────────────────────────────

/** Flags and the words between them: `--since 1h -f shop` → { since: '1h', f: true }, ['shop'] */
export function parseArgs(args: string[], withValue: string[]): { flags: Record<string, string | true>; words: string[] } {
  const flags: Record<string, string | true> = {};
  const words: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('-') || arg === '-') {
      words.push(arg);
      continue;
    }
    const [name, inline] = arg.replace(/^--?/, '').split(/=(.*)/s, 2);
    if (inline !== undefined) flags[name] = inline;
    else if (withValue.includes(name)) {
      const value = args[++i];
      if (value === undefined) throw new CloudError(400, `${arg} needs a value`);
      flags[name] = value;
    } else flags[name] = true;
  }
  return { flags, words };
}

/** --project (or -p), else the folder's project, as `kernova deploy` names it */
function projectOf(flags: Record<string, string | true>, cwd = process.cwd()): string {
  const given = flags.project ?? flags.p;
  return typeof given === 'string' && given.trim() ? given.trim() : projectNameOf(resolve(cwd));
}

/** "30m", "2h", "7d" (before now), or a date and time: an ISO time for Cloud */
export function timeArg(value: string, now = Date.now()): string {
  const relative = /^(\d+)\s*(s|m|h|d)$/.exec(value.trim());
  if (relative) {
    const unit = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[relative[2] as 's' | 'm' | 'h' | 'd'];
    return new Date(now - Number(relative[1]) * unit).toISOString();
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new CloudError(400, `"${value}" isn't a time. Use 30m, 2h, 7d, or a date like 2026-12-01T10:00:00Z`);
  return date.toISOString();
}

function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.round(s)}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** Columns padded to their widest cell */
function table(rows: string[][]): string {
  const widths = rows[0].map((_, c) => Math.max(...rows.map(r => r[c].length)));
  return rows.map(r => `  ${r.map((cell, c) => (c === r.length - 1 ? cell : cell.padEnd(widths[c]))).join('  ')}`.trimEnd()).join('\n');
}

// ─── whoami, projects ─────────────────────────────────────────

interface Me {
  user: { email: string; name: string | null };
  key: { name: string; prefix: string; scope: string; workspace: string | null; expiresAt: string | null } | null;
  workspaces: Array<{ id: string; name: string; role: string }>;
}

export async function handleWhoami(_args: string[], session: CloudSession = requireSession()): Promise<void> {
  const me = await cloudRequest<Me>(session, '/me');
  console.log(`  ${me.user.name ? `${me.user.name} <${me.user.email}>` : me.user.email}`);
  if (me.key) {
    const where = me.workspaces.length === 1 ? me.workspaces[0].name : 'all your workspaces';
    console.log(`  Key ${me.key.name} (${me.key.prefix}…): ${me.key.scope} scope, in ${where}${me.key.expiresAt ? `, expires ${me.key.expiresAt.slice(0, 10)}` : ''}`);
  }
  for (const w of me.workspaces) console.log(`    ${w.name}: acts as ${w.role.toLowerCase()}`);
  console.log(`  Cloud: ${session.cloudUrl}`);
}

interface ProjectList {
  projects: Array<{ id: string; name: string; status: string; latestDeploy: { status: string; url: string | null; createdAt: string } | null }>;
}

export async function handleProjects(_args: string[], session: CloudSession = requireSession()): Promise<void> {
  const { projects } = await cloudRequest<ProjectList>(session, '/projects');
  if (!projects.length) {
    info('No projects yet. Run "kernova deploy" in a project folder to create one.');
    return;
  }
  console.log(table([
    ['NAME', 'LAST DEPLOY', 'URL'],
    ...projects.map(p => [p.name, p.latestDeploy ? `${p.latestDeploy.status.toLowerCase()} ${ago(p.latestDeploy.createdAt)}` : 'never', p.latestDeploy?.url ?? '']),
  ]));
}

// ─── logs ─────────────────────────────────────────────────────

interface LogLine { time: string | null; stream?: 'out' | 'err'; message: string }
interface LogsAnswer { logs: LogLine[]; cursor: string | null }

function printLine(line: LogLine): void {
  const time = line.time ? line.time.slice(0, 19).replace('T', ' ') : ' '.repeat(19);
  console.log(`${time}  ${line.stream === 'err' ? 'err ' : ''}${line.message}`);
}

export interface FollowOptions {
  /** Stops following (Ctrl+C, or a test) */
  signal?: AbortSignal;
  /** Time between asks; 2 seconds */
  everyMs?: number;
}

/**
 * kernova logs [--project p] [--tail 200] [--since 1h] [--until …] [--search text] [-f]
 * Oldest first. With -f, keeps printing new lines every 2 seconds until Ctrl+C.
 */
export async function handleLogs(args: string[], session: CloudSession = requireSession(), options: FollowOptions = {}): Promise<void> {
  const { flags } = parseArgs(args, ['project', 'p', 'tail', 'n', 'since', 'until', 'search', 'q']);
  const project = projectOf(flags);
  const query = new URLSearchParams();
  const tail = flags.tail ?? flags.n;
  query.set('tail', typeof tail === 'string' ? String(Math.min(5000, Math.max(1, Number(tail) || 200))) : '200');
  if (typeof flags.since === 'string') query.set('since', timeArg(flags.since));
  if (typeof flags.until === 'string') query.set('until', timeArg(flags.until));
  const search = flags.search ?? flags.q;
  if (typeof search === 'string') query.set('q', search);
  const follow = flags.f === true || flags.follow === true;
  if (follow && query.has('until')) throw new CloudError(400, '--follow shows new lines as they come, so it can\'t have --until');

  const path = `/projects/${seg(project)}/logs`;
  let answer: LogsAnswer;
  try {
    answer = await cloudRequest<LogsAnswer>(session, `${path}?${query}`);
  } catch (err) {
    if (err instanceof CloudError && err.status === 409) throw new CloudError(409, `${project} has no logs yet: it hasn't been deployed. Run "kernova deploy".`);
    throw err;
  }
  answer.logs.forEach(printLine);
  if (!follow) {
    if (!answer.logs.length) info(`No lines${search ? ` with "${search}"` : ''}${query.has('since') ? ' in that time' : ''}.`);
    return;
  }

  // Only what's new since the last line, the way the dashboard's live view asks
  let cursor = answer.cursor;
  const next = new URLSearchParams({ tail: '1000' });
  if (typeof search === 'string') next.set('q', search);
  let failing = false;
  while (!options.signal?.aborted) {
    await sleep(options.everyMs ?? 2000, options.signal);
    if (options.signal?.aborted) break;
    if (cursor) next.set('after', cursor);
    try {
      const more = await cloudRequest<LogsAnswer>(session, `${path}?${next}`, { signal: options.signal });
      more.logs.forEach(printLine);
      cursor = more.cursor ?? cursor;
      if (failing) info('Back again.');
      failing = false;
    } catch (err) {
      if ((err as Error).name === 'AbortError') break;
      // A blip goes on; a refusal (the key revoked, the project deleted) doesn't
      if (err instanceof CloudError && err.status >= 400 && err.status < 500 && err.status !== 429) throw err;
      if (!failing) warn(`${(err as Error).message} Trying again…`);
      failing = true;
    }
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise(done => {
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); done(); }, { once: true });
  });
}

// ─── deployments, rollback, restart ───────────────────────────

interface Deployment {
  id: string;
  status: string;
  createdAt: string;
  commitHash: string | null;
  commitMsg: string | null;
  url: string | null;
  live: boolean | null;
  kept: boolean | null;
}

async function deploymentsOf(session: CloudSession, project: string, limit = 20): Promise<Deployment[]> {
  return (await cloudRequest<{ deployments: Deployment[] }>(session, `/projects/${seg(project)}/deployments?limit=${limit}`)).deployments;
}

export async function handleDeployments(args: string[], session: CloudSession = requireSession()): Promise<void> {
  const { flags } = parseArgs(args, ['project', 'p', 'limit']);
  const project = projectOf(flags);
  const list = await deploymentsOf(session, project, typeof flags.limit === 'string' ? Math.min(100, Math.max(1, Number(flags.limit) || 20)) : 20);
  if (!list.length) {
    info(`${project} has no deployments yet. Run "kernova deploy".`);
    return;
  }
  console.log(table([
    ['', 'ID', 'STATUS', 'CREATED', 'COMMIT'],
    ...list.map(d => [
      d.live ? '●' : '',
      d.id,
      d.status.toLowerCase(),
      ago(d.createdAt),
      [d.commitHash, d.commitMsg?.split('\n')[0].slice(0, 50)].filter(Boolean).join(' '),
    ]),
  ]));
  if (list.some(d => d.live)) console.log('\n  ● live now');
  else if (list.every(d => d.live === null)) console.log('\n  The host didn\'t say which is live right now.');
}

/** The deployment a bare `kernova rollback` goes back to: the newest kept one older than the live one */
export function previousDeployment(list: Deployment[]): Deployment | null {
  const live = list.findIndex(d => d.live);
  if (live === -1) return null;
  return list.slice(live + 1).find(d => d.status === 'SUCCESS' && d.kept !== false) ?? null;
}

export async function handleRollback(args: string[], session: CloudSession = requireSession()): Promise<void> {
  const { flags, words } = parseArgs(args, ['project', 'p']);
  const project = projectOf(flags);
  let target = words[0];
  if (!target) {
    const list = await deploymentsOf(session, project, 50);
    if (list.every(d => d.live === null)) throw new CloudError(503, 'The host didn\'t say which deployment is live, so there\'s no "previous" one. Give a deployment id: kernova deployments lists them.');
    const previous = previousDeployment(list);
    if (!previous) throw new CloudError(404, `${project} has no earlier deployment to go back to.`);
    target = previous.id;
  }
  info(`Making ${target} live again…`);
  await cloudRequest(session, `/projects/${seg(project)}/deployments/${seg(target)}/rollback`, { method: 'POST' });
  success(`${project} is serving ${target}, with today's environment variables.`);
}

export async function handleRestart(args: string[], session: CloudSession = requireSession()): Promise<void> {
  const { flags } = parseArgs(args, ['project', 'p']);
  const project = projectOf(flags);
  await cloudRequest(session, `/projects/${seg(project)}/restart`, { method: 'POST' });
  success(`${project} restarted.`);
}

// ─── env ──────────────────────────────────────────────────────

interface EnvVar { key: string; updatedAt: string; inProduction: boolean; inPreview: boolean; hasPreviewValue: boolean }
interface Changed { set: string[]; removed: string[]; notFound: string[]; applied: boolean; warning?: string }

/** Every change in one request, so the running app restarts once */
async function changeEnv(session: CloudSession, path: string, body: { set?: Record<string, string>; remove?: string[]; environments?: string[] }): Promise<void> {
  const changed = await cloudRequest<Changed>(session, path, { method: 'PATCH', body });
  for (const key of changed.set) success(`Set ${key}`);
  for (const key of changed.removed) success(`Removed ${key}`);
  for (const key of changed.notFound) warn(`${key} wasn't set`);
  if (changed.warning) warn(changed.warning);
  else if (changed.applied) info('The running app restarted with the change.');
  else info('Saved. The next deploy uses it.');
}

/** stdin, when something is piped in (a value kept out of shell history) */
async function readPiped(): Promise<string | null> {
  if (process.stdin.isTTY) return null;
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data.replace(/\r?\n$/, '');
}

/**
 * kernova env ls
 * kernova env set KEY=VALUE [KEY2=VALUE2…] [--file .env.production] [--production | --preview]
 * kernova env set KEY < value.txt        (the value from stdin, so it stays out of shell history)
 * kernova env rm KEY [KEY2…]
 */
export async function handleEnv(args: string[], session: CloudSession = requireSession(), stdin: () => Promise<string | null> = readPiped): Promise<void> {
  const [action = 'ls', ...rest] = args;
  const { flags, words } = parseArgs(rest, ['project', 'p', 'file']);
  const project = projectOf(flags);
  const path = `/projects/${seg(project)}/env`;

  if (action === 'ls' || action === 'list') {
    const { envVars } = await cloudRequest<{ envVars: EnvVar[] }>(session, path);
    if (!envVars.length) {
      info(`${project} has no environment variables.`);
      return;
    }
    console.log(table([
      ['NAME', 'SET IN', 'UPDATED'],
      ...envVars.map(v => [
        v.key,
        [v.inProduction && 'production', v.inPreview && (v.hasPreviewValue ? 'preview (own value)' : 'preview')].filter(Boolean).join(', ') || 'nowhere',
        ago(v.updatedAt),
      ]),
    ]));
    console.log('\n  Values are never shown. Set one again to change it.');
    return;
  }

  if (action === 'set' || action === 'add') {
    const values: Record<string, string> = {};
    if (typeof flags.file === 'string') {
      const file = resolve(flags.file);
      if (!existsSync(file)) throw new CloudError(400, `--file: ${flags.file} not found`);
      Object.assign(values, parseEnv(readFileSync(file, 'utf-8')));
    }
    for (const word of words) {
      const eq = word.indexOf('=');
      if (eq > 0) values[word.slice(0, eq)] = word.slice(eq + 1);
      else {
        const piped = words.length === 1 ? await stdin() : null;
        if (piped === null) throw new CloudError(400, `Give ${word} a value: kernova env set ${word}=value, or pipe it in: kernova env set ${word} < file`);
        values[word] = piped;
      }
    }
    const names = Object.keys(values);
    if (!names.length) throw new CloudError(400, 'Nothing to set. Use kernova env set KEY=VALUE, or --file .env.production');
    if (flags.production === true && flags.preview === true) throw new CloudError(400, 'Use --production or --preview, not both (without either, it\'s set in both)');
    const environments = flags.production === true ? ['production'] : flags.preview === true ? ['preview'] : undefined;
    await changeEnv(session, path, { set: values, ...(environments && { environments }) });
    return;
  }

  if (action === 'rm' || action === 'remove') {
    if (!words.length) throw new CloudError(400, 'Name the variables to remove: kernova env rm KEY');
    await changeEnv(session, path, { remove: words });
    return;
  }

  throw new CloudError(400, `Unknown action "${action}". Use kernova env ls, set or rm.`);
}
