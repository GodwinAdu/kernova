/**
 * tsx (a dependency of the CLI) as a script for this Node to run: `node <tsx cli> watch app.ts`.
 *
 * Not `npx tsx`: with pnpm (and Yarn Plug'n'Play) a dependency's dependency isn't in the project's
 * node_modules/.bin, so a shell finds no `tsx` ("'tsx' is not recognized"). Resolving it from the
 * CLI's own folder works with every package manager, and needs no shell.
 */
import { fileURLToPath } from 'node:url';

export function tsxCli(): string {
  return fileURLToPath(import.meta.resolve('tsx/cli'));
}
