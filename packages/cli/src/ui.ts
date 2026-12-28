/**
 * CLI UI utilities
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Version from this package's package.json (dist/ui.js → ../package.json) */
const VERSION: string = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

const DOCS_URL = 'https://docs-app.kernova.site';

/** Colour when the output is a terminal, unless NO_COLOR is set; FORCE_COLOR turns it on */
export const colour: boolean = process.env.NO_COLOR
  ? false
  : Boolean(process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') || Boolean(process.stdout.isTTY);

const sgr = (open: number, close: number) => (text: string) => colour ? `\x1b[${open}m${text}\x1b[${close}m` : text;

export const paint = {
  bold: sgr(1, 22),
  dim: sgr(2, 22),
  red: sgr(31, 39),
  green: sgr(32, 39),
  yellow: sgr(33, 39),
  blue: sgr(34, 39),
  magenta: sgr(35, 39),
  cyan: sgr(36, 39),
};

/** Terminals that show 24-bit colour: Windows Terminal, VS Code, iTerm2, most Linux ones */
function trueColour(env: NodeJS.ProcessEnv = process.env): boolean {
  return colour && (/truecolor|24bit/i.test(env.COLORTERM ?? '') || Boolean(env.WT_SESSION) || env.TERM_PROGRAM === 'vscode' || env.TERM_PROGRAM === 'iTerm.app');
}

/** Cyan (#22d3ee) to indigo (#818cf8) to violet (#c084fc), as in the installer's wordmark */
const STOPS: Array<[number, number, number]> = [[34, 211, 238], [129, 140, 248], [192, 132, 252]];

/** Text shaded along the Kernova gradient; cyan without 24-bit colour */
export function gradient(text: string): string {
  if (!colour) return text;
  if (!trueColour()) return paint.cyan(text);
  const chars = [...text];
  return chars.map((ch, x) => {
    if (ch === ' ') return ch;
    const t = chars.length > 1 ? x / (chars.length - 1) : 0;
    const scaled = t * (STOPS.length - 1);
    const i = Math.min(Math.floor(scaled), STOPS.length - 2);
    const f = scaled - i;
    const [r, g, b] = STOPS[i].map((c, k) => Math.round(c + (STOPS[i + 1][k] - c) * f));
    return `\x1b[38;2;${r};${g};${b}m${ch}`;
  }).join('') + '\x1b[39m';
}

/** "◆ KERNOVA  v1.8.0  dev": the CLI's name, version and, when given, the command */
export function printBanner(command?: string): void {
  console.log(`\n  ${paint.bold(gradient('◆ K E R N O V A'))}  ${paint.dim(`v${VERSION}`)}${command ? `  ${paint.dim('·')}  ${command}` : ''}\n`);
}

export function printVersion(): void {
  console.log(`kernova v${VERSION}`);
}

export function printHelp(): void {
  console.log(`
  Usage: kernova <command> [options]

  Develop:
    create <name>       Scaffold a full-stack project (Next.js or React + agents)
    dev                 Start frontend + agents with hot reload
                          --free: also run FreeLLMAPI in Docker as a free-model backup
                          --lan:  let phones on this Wi-Fi reach the agents (mobile apps)
                          --verbose: every line both servers print
                          keys: o open, r restart agents, c clear, q quit
    skill new <name>    Create an Agent Skill (skills/<name>/SKILL.md)
    skill list|validate List the project's skills, or check them against the standard
    skill add <source>  Install skills from a folder, git URL or GitHub link, after review
    doctor              Test every configured AI provider
    models free         The free models this project can use, in the order they're tried
    free                Free models for Claude Code, Cursor and OpenAI/Ollama tools, at
                          http://127.0.0.1:4141 (no project needed)
    free connect        Set up Claude Code, Codex, Continue, OpenCode, Aider or Cline to use them
                          (free disconnect undoes it; free run claude: one session only)
    connect freellmapi  Use free models from a running FreeLLMAPI (desktop app or server)

  Build & deploy:
    build               Build for production
    start               Run the production build
    deploy [target]     Deploy to Kernova Cloud, or generate docker / node artifacts
    login               Authenticate with Kernova Cloud
    logout              Remove saved credentials

  Kernova Cloud (the folder's project, or --project <name>):
    whoami              Who your key is, its scope and workspace
    projects            The workspace's projects
    logs                The app's output (-f to follow, --since 1h, --search text)
    deployments         Recent deployments, the live one marked
    rollback [id]       Make an earlier deployment live (default: the one before)
    restart             Restart the app in place
    env ls|set|rm       Environment variables (set K=V…, --file .env; values never shown)

  Operate:
    serve               Run agents as a long-lived daemon
    studio              Open the Kernova Studio dashboard
    status              Show runtime status
    agent <action>      Manage agents (create, list, inspect)
    schedule <action>   Manage scheduled jobs (list, enable, disable)
    queue <action>      Manage the task queue (status, replay)
    triggers <action>   Manage proactive triggers (list, enable, disable)
    init [name]         Create an agents-only project (legacy)

  Options:
    -h, --help          Show this help message
    -v, --version       Show version number

  Examples:
    kernova create my-app
    kernova dev
    kernova dev --free
    kernova connect freellmapi
    kernova doctor
    kernova deploy
    kernova logs -f
    kernova env set API_URL=https://api.example.com
    kernova serve --config ./agents/ --watch
    kernova studio --gateway http://localhost:3000

  Documentation: ${DOCS_URL}
  `);
}

export function success(message: string): void {
  console.log(`  ${paint.green('✓')} ${message}`);
}

export function info(message: string): void {
  console.log(`  ${paint.cyan('→')} ${message}`);
}

export function warn(message: string): void {
  console.log(`  ${paint.yellow('⚠')} ${message}`);
}

export function error(message: string): void {
  console.error(`  ${paint.red('✗')} ${message}`);
}

/** Data directory when --data-dir isn't given: $KERNOVA_DATA_DIR, else ./kernova-data */
export function defaultDataDir(): string {
  return resolve(process.cwd(), process.env.KERNOVA_DATA_DIR || 'kernova-data');
}
