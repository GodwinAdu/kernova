/**
 * Kernova versions for the version menu and the Versions pages.
 *
 * The current version is read from @kernova/core's package.json at build time, so the menu
 * follows each release on its own. When you release a new minor or major version, add the one it
 * replaces to OLDER_DOCS (its last tag), so its docs stay one click away.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const REPO = 'https://github.com/GodwinAdu/kernova';

/** Earlier versions whose docs are kept at a git tag, newest first */
export const OLDER_DOCS = [
  { version: '2.3', tag: 'v2.3.1', date: '2026-12-11' },
  { version: '2.2', tag: 'v2.2.0', date: '2026-12-07' },
  { version: '2.0', tag: 'v2.0.1', date: '2026-11-04' },
];

/** The docs of a tag, as Markdown on GitHub */
export const docsAtTag = tag => `${REPO}/tree/${tag}/website/src/content/docs`;

/** @kernova/core's version in this checkout, e.g. "2.5.0" */
export function currentVersion() {
  try {
    // Builds run in website/; this file is bundled elsewhere, so not relative to it
    const path = join(process.cwd(), '..', 'packages', 'core', 'package.json');
    return JSON.parse(readFileSync(path, 'utf8')).version;
  } catch {
    return undefined;
  }
}

/** "2.5.0" -> "2.5" */
export const minorOf = version => version.split('.').slice(0, 2).join('.');
