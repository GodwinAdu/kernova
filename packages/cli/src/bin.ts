#!/usr/bin/env node
/**
 * kernova CLI Entry Point
 * 
 * The developer's first interaction with kernova.
 * `kernova init` → `kernova dev` → `kernova deploy`
 */

import { handleInit } from './commands/init.js';
import { handleCreate } from './commands/create.js';
import { handleDev } from './commands/dev.js';
import { handleBuild } from './commands/build.js';
import { handleStart } from './commands/start.js';
import { handleLogin, handleLogout } from './commands/login.js';
import { handleAgent } from './commands/agent.js';
import { handleSkill } from './commands/skill.js';
import { handleStatus } from './commands/status.js';
import { handleDeploy } from './commands/deploy.js';
import { handleServe } from './commands/serve.js';
import { handleSchedule } from './commands/schedule.js';
import { handleQueue } from './commands/queue.js';
import { handleTriggers } from './commands/triggers.js';
import { handleStudio } from './commands/studio.js';
import { handleDoctor } from './commands/doctor.js';
import { handleConnect } from './commands/connect.js';
import { handleModels } from './commands/models.js';
import { handleFree } from './commands/free.js';
import { handleDeployments, handleEnv, handleLogs, handleProjects, handleRestart, handleRollback, handleWhoami } from './commands/cloud.js';
import { printHelp, printVersion, printBanner } from './ui.js';

const commands: Record<string, (args: string[]) => Promise<void>> = {
  init: handleInit,
  create: handleCreate,
  dev: handleDev,
  build: handleBuild,
  start: handleStart,
  login: handleLogin,
  logout: handleLogout,
  agent: handleAgent,
  skill: handleSkill,
  skills: handleSkill,
  status: handleStatus,
  deploy: handleDeploy,
  serve: handleServe,
  schedule: handleSchedule,
  queue: handleQueue,
  triggers: handleTriggers,
  studio: handleStudio,
  doctor: handleDoctor,
  connect: handleConnect,
  models: handleModels,
  free: handleFree,
  whoami: (args) => handleWhoami(args),
  projects: (args) => handleProjects(args),
  logs: (args) => handleLogs(args, undefined, stopOnCtrlC()),
  deployments: (args) => handleDeployments(args),
  rollback: (args) => handleRollback(args),
  restart: (args) => handleRestart(args),
  env: (args) => handleEnv(args),
};

/** Ctrl+C ends `kernova logs -f` cleanly, instead of mid-line */
function stopOnCtrlC(): { signal: AbortSignal } {
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  return { signal: stop.signal };
}

/** Commands that print help of their own; `kernova <any other> --help` prints the general help */
const OWN_HELP = new Set(['free', 'models', 'schedule', 'serve', 'studio', 'triggers']);

/** Options followed by a value, which may itself be "--help": kernova logs --search --help */
const TAKES_VALUE = new Set(['--search', '--q', '-q']);

/** Whether `args` (after the command) ask for help */
const wantsHelp = (args: string[]) => args[0] === '-h' || args.some((arg, i) => arg === '--help' && !TAKES_VALUE.has(args[i - 1]));

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  if (!command || command === '--help' || command === '-h') {
    printBanner();
    printHelp();
    return;
  }

  if (command === '--version' || command === '-v') {
    printVersion();
    return;
  }

  const handler = commands[command];
  if (!handler) {
    console.error(`Unknown command: ${command}`);
    console.error(`Run 'kernova --help' for available commands.`);
    process.exit(1);
  }

  // Without this, `kernova dev --help` started the app
  if (!OWN_HELP.has(command) && wantsHelp(args.slice(1))) {
    printBanner();
    printHelp();
    return;
  }

  try {
    await handler(args.slice(1));
  } catch (error) {
    console.error(`Error: ${(error as Error).message}`);
    process.exit(1);
  }
}

main();
