/**
 * kernova studio
 *
 * Opens Kernova Studio, a dashboard for the app running on this computer: its agents,
 * conversations, events, memory and model use.
 */

import { openInBrowser } from '../open-browser.js';
import { startStudioServer, STUDIO_PORT, type StudioConnection } from '../studio-server.js';
import { error, paint, printBanner } from '../ui.js';
import { box, statusLine } from '../dev-ui.js';

export async function handleStudio(args: string[]): Promise<void> {
  let options: StudioArgs;
  try {
    options = parseStudioArgs(args);
  } catch (err) {
    error((err as Error).message);
    process.exitCode = 1;
    return;
  }
  if (options.help) {
    printStudioHelp();
    return;
  }

  printBanner('studio');
  let studio;
  try {
    studio = await startStudioServer({ port: options.port, gateway: options.gateway, token: options.token });
  } catch (err) {
    error((err as Error).message);
    process.exitCode = 1;
    return;
  }

  const { connection, url } = studio;
  console.log(statusLine('ok', 'studio', 'ready'));
  for (const line of connectionLines(connection)) console.log(line);
  console.log('');
  for (const line of box([
    ['Studio', paint.cyan(url)],
    ...(connection.url && connection.status !== 'offline' ? [['App', connection.url] as [string, string]] : []),
  ])) console.log(line);
  const keys = Boolean(process.stdin.isTTY);
  console.log(`  ${paint.dim(keys ? 'press' : 'Ctrl+C to stop')}${keys ? ` ${paint.bold('o')} ${paint.dim('open in browser')}  ${paint.dim('·')}  ${paint.bold('q')} ${paint.dim('quit')}` : ''}`);
  console.log('');
  if (options.open && process.stdout.isTTY) openInBrowser(url);

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    if (keys) { try { process.stdin.setRawMode(false); } catch { /* not a terminal any more */ } }
    await studio.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
  if (keys) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', (data: Buffer) => {
      const key = data.toString();
      if (key === '\u0003' || key === 'q') void stop();
      else if (key === 'o') openInBrowser(url);
    });
  }
  await new Promise(() => {});
}

/** What Studio is connected to, or what to do about it */
export function connectionLines({ status, url, name, message }: StudioConnection): string[] {
  switch (status) {
    case 'ready': return [statusLine('ok', 'app', `connected to ${name ?? url}`)];
    case 'token': return [
      statusLine('warn', 'app', `${name ?? url} needs its key`, message),
      `    ${paint.dim('Set KERNOVA_API_KEY in the app\'s .env.local (or pass --token), then restart the app.')}`,
    ];
    case 'old': return [
      statusLine('warn', 'app', `${name ?? url} runs an older Kernova that Studio can't read`),
      `    ${paint.dim('In the app\'s folder:')} npm install @kernova/core@latest @kernova/framework@latest`,
    ];
    case 'offline': return [
      statusLine('warn', 'app', url ? `nothing answers at ${url}` : 'no running app found', 'start yours with: kernova dev'),
      `    ${paint.dim('Studio connects by itself once it runs.')}`,
    ];
  }
}

interface StudioArgs {
  port?: number;
  gateway?: string;
  token?: string;
  open: boolean;
  help?: boolean;
}

export function parseStudioArgs(args: string[]): StudioArgs {
  const options: StudioArgs = { open: true };
  for (let i = 0; i < args.length; i++) {
    const value = () => {
      const next = args[++i];
      if (next === undefined || next.startsWith('-')) throw new Error(`${args[i - 1]} needs a value`);
      return next;
    };
    switch (args[i]) {
      case '--port':
      case '-p': {
        const port = Number(value());
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('--port must be a number from 1 to 65535');
        options.port = port;
        break;
      }
      case '--gateway':
      case '-g': {
        const gateway = value();
        if (!/^https?:\/\//.test(gateway)) throw new Error('--gateway must start with http:// or https://');
        options.gateway = gateway;
        break;
      }
      case '--token':
      case '-t':
        options.token = value();
        break;
      case '--no-open':
        options.open = false;
        break;
      case '--help':
      case '-h':
        options.help = true;
        break;
      default:
        throw new Error(`Unknown option: ${args[i]} (see kernova studio --help)`);
    }
  }
  return options;
}

function printStudioHelp(): void {
  console.log(`
  Usage: kernova studio [options]

  Opens Kernova Studio, a dashboard for your running app: its agents, conversations,
  events, memory and model use.

  Run it in your app's folder while \`kernova dev\` is running (or press s in kernova dev).
  Studio finds the app by itself, and connects when the app starts later.

  Options:
    -p, --port <number>     Studio's port (default: ${STUDIO_PORT}, or the next free one)
    -g, --gateway <url>     The app's address, when it isn't found by itself
    -t, --token <token>     The app's key (default: KERNOVA_API_KEY, also from .env.local)
        --no-open           Don't open the browser
    -h, --help              Show this help message

  Examples:
    kernova studio
    kernova studio --gateway http://localhost:3000        # kernova serve --port 3000
    kernova studio --gateway https://staging.example.com --token $STAGING_TOKEN

  Studio listens on this computer only. It adds the key to requests itself, so the
  key never reaches the browser.
  `);
}
