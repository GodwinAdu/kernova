/**
 * kernova models free
 *
 * Shows the chain `model: 'free'` builds from the keys this project has (environment and .env
 * files): the models in the order they're tried, their free limits, and where to get a key for
 * the free providers not set up yet, and each model's use today (from kernova-data/kernova.db,
 * where the app counts it). Uses the newer signed list the app saved from Kernova Cloud, when there
 * is one. Sends no requests.
 *
 * Usage:
 *   kernova models free
 *   kernova models free --profile fast|smart|tools
 *   kernova models free --json
 */

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  FREE_PROFILES,
  FreeModelList,
  FREE_PROVIDERS,
  detectProvidersFromCatalog,
  freeChain,
  FreeUsageTracker,
  SqliteFreeUsageStore,
  type FreeLimits,
  type FreeModel,
  type FreeProfile,
} from '@kernova/core';
import { defaultDataDir, info, warn } from '../ui.js';
import { loadEnvFiles } from '../env-file.js';
import { readFreeMonth, savingsText } from '../free-savings.js';

export async function handleModels(args: string[]): Promise<void> {
  const [sub, ...rest] = args;
  if (sub !== 'free') {
    console.log(`
  Usage: kernova models free [--profile smart|fast|tools|vision] [--json]

  Shows the free models this project can use, in the order they're tried.`);
    if (sub && sub !== '--help' && sub !== '-h') process.exitCode = 1;
    return;
  }

  let profile: FreeProfile = 'smart';
  let json = false;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--json') json = true;
    else if (rest[i] === '--profile' || rest[i] === '-p') {
      const value = rest[++i] as FreeProfile;
      if (!FREE_PROFILES.includes(value)) throw new Error(`--profile takes ${FREE_PROFILES.join(', ')}`);
      profile = value;
    }
  }

  loadEnvFiles(resolve(process.cwd()));
  const setUp = new Set(detectProvidersFromCatalog().map(p => p.id));
  // Keyless providers answer with no key, as the app does: while developing, or when named in
  // KERNOVA_FREE_ALLOW in production
  const production = process.env.NODE_ENV === 'production';
  const allowed = new Set((process.env.KERNOVA_FREE_ALLOW ?? '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean));
  const keyless = Object.values(FREE_PROVIDERS).filter(p => p.keyless);
  for (const p of keyless) if (!production || allowed.has(p.provider)) setUp.add(p.provider);
  if (production) for (const p of keyless) if (!allowed.has(p.provider)) setUp.delete(p.provider);
  // Restricted providers (SambaNova) only when named in production; unofficial gateways only when named
  for (const p of Object.values(FREE_PROVIDERS)) {
    if (p.unofficial && !allowed.has(p.provider)) setUp.delete(p.provider);
    if (p.restricted && !p.keyless && production && !allowed.has(p.provider)) setUp.delete(p.provider);
  }
  // The list the app uses: built in, or a newer one it saved from Kernova Cloud
  const list = new FreeModelList({ url: false, cachePath: join(defaultDataDir(), 'free-models.json') });
  const models = list.models();
  const listInfo = list.info();
  const chain = freeChain({ profile, models, available: id => setUp.has(id) });
  const missing = Object.values(FREE_PROVIDERS).filter(p => !p.keyless && !p.unofficial && !setUp.has(p.provider));
  const unofficial = Object.values(FREE_PROVIDERS).filter(p => p.unofficial);

  // The app's counts, when it has run here
  const dbPath = join(defaultDataDir(), 'kernova.db');
  const tracker = existsSync(dbPath) ? new FreeUsageTracker({ store: new SqliteFreeUsageStore(dbPath) }) : undefined;
  const usage = (m: FreeModel) => tracker?.usage(m);

  const month = readFreeMonth(defaultDataDir());

  if (json) {
    console.log(JSON.stringify({ profile, list: listInfo, chain: chain.map(m => ({ ...m, usage: usage(m) })), missing, ...(month && { thisMonth: month }) }, null, 2));
    tracker?.close();
    return;
  }

  console.log('');
  console.log(`  Free models, profile "${profile}" (model: { provider: 'free', model: '${profile}' })`);
  console.log(`  List of ${listInfo.issuedAt.slice(0, 10)}, ${listInfo.source === 'built-in' ? 'built in' : 'from Kernova Cloud'}`);
  if (month) console.log(`  Free models: ${savingsText(month)} (at about $3 per million tokens on a paid model)`);
  console.log('');
  if (!chain.length) {
    warn('No free provider is set up yet, so `free` has nothing to answer with.');
  } else {
    chain.forEach((m, i) => {
      console.log(`  ${String(i + 1).padStart(2)}. ${describe(m)}`);
      const used = usage(m);
      if (used && (used.day.requests || used.month.requests)) {
        const reached = tracker!.check(m);
        console.log(`      used today: ${used.day.requests} requests, ${used.day.tokens.toLocaleString('en-US')} tokens${reached ? ` — skipped until ${new Date(reached.untilMs).toISOString().slice(0, 16).replace('T', ' ')} UTC (${reached.reason})` : ''}`);
      }
    });
  }

  const notes = [...new Set(chain.map(m => m.provider))]
    .map(id => FREE_PROVIDERS[id])
    .filter(p => p?.terms);
  if (notes.length) {
    console.log('');
    for (const p of notes) info(`${p.name}: ${p.terms}`);
  }

  if (missing.length) {
    console.log('');
    console.log('  More free models: get a key and set it in .env');
    for (const p of missing) {
      const count = models.filter(m => m.provider === p.provider).length;
      console.log(`    ${p.env.join(' + ').padEnd(48)} ${p.signupUrl}  (${count} model${count === 1 ? '' : 's'})`);
    }
  }
  tracker?.close();
  console.log('');
  console.log('  Several keys of your own for one provider: GROQ_API_KEYS=key1,key2 (they take turns).');
  if (unofficial.length) console.log(`  Unofficial gateways (${unofficial.map(p => p.name).join(', ')}): off until named in KERNOVA_FREE_ALLOW, with their own key. They resell other providers' models and see every prompt.`);
  console.log(`  Keyless (${keyless.map(p => p.name).join(', ')}): used last, with no key, ${production ? 'only when named in KERNOVA_FREE_ALLOW in production' : 'while developing; off in production unless named in KERNOVA_FREE_ALLOW'}.`);
  console.log('');
}

function describe(m: FreeModel): string {
  const traits = [
    `${Math.round(m.contextTokens / 1000)}K context`,
    m.tools && 'tools',
    m.vision && 'images',
    m.tier === 'trial' && 'trial',
  ].filter(Boolean).join(', ');
  return `${m.provider}:${m.model}  (${traits})  ${limitsText(m.limits, m.limitsChecked)}`;
}

function limitsText(limits: FreeLimits, checked: boolean): string {
  if (!checked) return 'limits: see the provider\'s console';
  const parts = [
    limits.requestsPerMinute && `${limits.requestsPerMinute}/min`,
    limits.requestsPerDay && `${limits.requestsPerDay}/day`,
    limits.requestsPerMonth && `${limits.requestsPerMonth}/month`,
    limits.tokensPerDay && `${limits.tokensPerDay.toLocaleString('en-US')} tokens/day`,
    limits.unitsPerDay && `${limits.unitsPerDay.amount.toLocaleString('en-US')} ${limits.unitsPerDay.unit}/day`,
  ].filter(Boolean);
  return parts.length ? `limits: ${parts.join(', ')}${limits.sharedAcrossModels ? ' (shared)' : ''}` : '';
}
