/**
 * kernova connect freellmapi
 *
 * Connects the project to FreeLLMAPI (free models from many providers behind one endpoint):
 * finds the running desktop app or server, gets its unified key (read from the desktop app itself,
 * or given with --key, FREELLMAPI_API_KEY, or the prompt), checks it, and saves the settings to
 * .env.local. By default free models become the backup for every model ("--as fallback"); use
 * "--as default" to make them the main model, or "--as none" to only save the connection.
 *
 *   kernova connect freellmapi
 *   kernova connect freellmapi --url http://192.168.1.20:3001 --key freellmapi-… --as default
 */

import { createInterface } from 'node:readline';
import { join, resolve } from 'node:path';
import { loadEnvFiles, setEnvValues } from '../env-file.js';
import { checkFreeLLMAPIKey, findFreeLLMAPI, readDesktopKey, v1Url, withFreeFallback, type FetchFn } from '../freellmapi.js';
import { error, info, printBanner, success, warn } from '../ui.js';

const SOURCES = {
  configured: 'the address you gave',
  desktop: 'the desktop app',
  server: 'a Docker or self-hosted server',
  managed: 'the instance kernova dev --free runs',
} as const;

type Role = 'fallback' | 'default' | 'none';

export interface ConnectOptions {
  projectRoot?: string;
  env?: NodeJS.ProcessEnv;
  fetch?: FetchFn;
  /** Asks for the key when none was given (default: a hidden terminal prompt) */
  askKey?: () => Promise<string>;
}

export async function handleConnect(args: string[], options: ConnectOptions = {}): Promise<void> {
  const target = args.find(a => !a.startsWith('-') && !isOptionValue(args, a));
  if (target !== 'freellmapi') {
    printUsage(target);
    if (target) process.exitCode = 1;
    return;
  }

  const projectRoot = resolve(options.projectRoot ?? process.cwd());
  const env = options.env ?? process.env;
  loadEnvFiles(projectRoot, env);

  const url = optionValue(args, '--url');
  const role = (optionValue(args, '--as') ?? 'fallback') as Role;
  if (!['fallback', 'default', 'none'].includes(role)) {
    error(`--as must be fallback, default, or none (got "${role}")`);
    process.exitCode = 1;
    return;
  }

  if (!options.projectRoot) printBanner();
  info('Looking for FreeLLMAPI…');
  const found = await findFreeLLMAPI({ url, env, fetch: options.fetch });
  if (!found) {
    error(url ? `No FreeLLMAPI answered at ${url}.` : 'No running FreeLLMAPI found on this computer.');
    console.log('');
    console.log('  Start one of these, then run this command again:');
    console.log('    • The desktop app: https://github.com/tashfeenahmed/freellmapi/releases/latest');
    console.log('    • Docker, run for you: kernova dev --free');
    console.log('    • A server elsewhere: kernova connect freellmapi --url http://<host>:3001');
    process.exitCode = 1;
    return;
  }
  success(`Found FreeLLMAPI at ${found.root} (${SOURCES[found.source]})`);

  let key = optionValue(args, '--key') ?? env.FREELLMAPI_API_KEY;
  // The desktop app lets programs on this computer sign in, so its key needs no copying
  if (!key && isLocal(found.root)) {
    key = await readDesktopKey(found.root, { fetch: options.fetch });
    if (key) success('Read its unified key from the desktop app (sign-in from this computer)');
  }
  if (!key) {
    const ask = options.askKey ?? (process.stdin.isTTY ? () => promptHidden('  Paste its unified API key (FreeLLMAPI → Keys page, or the tray menu): ') : undefined);
    if (!ask) {
      error('No key given. Pass --key freellmapi-…, or set FREELLMAPI_API_KEY.');
      process.exitCode = 1;
      return;
    }
    key = (await ask()).trim();
  }

  const check = await checkFreeLLMAPIKey(found.root, key, { fetch: options.fetch });
  if (!check.ok) {
    error(check.status === 401
      ? 'FreeLLMAPI rejected that key. Copy the unified key again from FreeLLMAPI (Keys page header, or the tray menu).'
      : `Couldn't check the key: ${check.message}`);
    process.exitCode = 1;
    return;
  }
  success(`Key works: ${check.models.length} model${check.models.length === 1 ? '' : 's'} available`);
  if (check.models.length <= 1) {
    warn(`Add free provider keys in FreeLLMAPI (${found.root}) so it has models to route to.`);
  }

  const values: Record<string, string> = {
    FREELLMAPI_API_KEY: key,
    FREELLMAPI_BASE_URL: v1Url(found.root),
  };
  if (role === 'fallback') values.KERNOVA_FALLBACKS = withFreeFallback(env.KERNOVA_FALLBACKS);
  setEnvValues(join(projectRoot, '.env.local'), values, 'FreeLLMAPI: free models (kernova connect freellmapi)');
  success('Saved to .env.local');
  console.log('');

  if (role === 'fallback') {
    info('Free models now back up your agents: when the main model fails or runs out of quota, FreeLLMAPI answers.');
  } else if (role === 'default') {
    info('To make free models the main model, set this in kernova.config.ts:');
    console.log("    model: { provider: 'freellmapi', model: 'auto' },");
  }
  info('Restart kernova dev to use it.');
  info('FreeLLMAPI sends prompts to the free providers you enable in it. For private data, keep its chain to providers you trust.');
}

function printUsage(target?: string): void {
  if (target) error(`Can't connect "${target}". Available: freellmapi`);
  console.log(`
  Usage: kernova connect freellmapi [--url URL] [--key KEY] [--as fallback|default|none]

    --url   Where FreeLLMAPI runs (default: find it on this computer)
    --key   Its unified API key (default: FREELLMAPI_API_KEY, or ask)
    --as    fallback: free models back up every model (default)
            default:  show how to make free models the main model
            none:     only save the connection
`);
}

function optionValue(args: string[], name: string): string | undefined {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === name && args[i + 1] && !args[i + 1].startsWith('--')) return args[i + 1];
    if (args[i].startsWith(`${name}=`)) return args[i].slice(name.length + 1);
  }
  return undefined;
}

/** Whether `arg` is the value of an option ("--url http://…") */
function isOptionValue(args: string[], arg: string): boolean {
  const index = args.indexOf(arg);
  return index > 0 && ['--url', '--key', '--as'].includes(args[index - 1]);
}

/** Whether FreeLLMAPI runs on this computer (desktop sign-in only works there) */
function isLocal(root: string): boolean {
  try {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(root).hostname);
  } catch {
    return false;
  }
}

/** Reads a line without echoing it (for keys) */
function promptHidden(question: string): Promise<string> {
  return new Promise(resolvePrompt => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const output = rl as unknown as { _writeToOutput: (text: string) => void; output: NodeJS.WriteStream };
    let asked = false;
    output._writeToOutput = (text: string) => {
      // Show the question once; hide what's typed
      if (!asked) { output.output.write(text); asked = true; }
    };
    rl.question(question, answer => {
      rl.close();
      process.stdout.write('\n');
      resolvePrompt(answer);
    });
  });
}
