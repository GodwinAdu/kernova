/**
 * Kernova versions for the version menu and the Versions pages.
 *
 * The current version is in src/data/release.json, which scripts/changelog-page.mjs writes from
 * @kernova/core's package.json, so the menu follows each release on its own. When you release a new minor or major version, add the one it
 * replaces to OLDER_DOCS (its last tag), so its docs stay one click away.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const REPO = 'https://github.com/GodwinAdu/kernova';

/** Earlier versions whose docs are kept at a git tag, newest first */
export const OLDER_DOCS = [
  { version: '2.7', tag: 'v2.7.0', date: '2026-12-28' },
  { version: '2.6', tag: 'v2.6.0', date: '2026-12-28' },
  { version: '2.5', tag: 'v2.5.1', date: '2026-12-27' },
  { version: '2.3', tag: 'v2.3.1', date: '2026-12-11' },
  { version: '2.2', tag: 'v2.2.0', date: '2026-12-07' },
  { version: '2.0', tag: 'v2.0.1', date: '2026-11-04' },
];

/** The docs of a tag, as Markdown on GitHub */
export const docsAtTag = tag => `${REPO}/tree/${tag}/website/src/content/docs`;

/** The latest version, e.g. "2.5.0": src/data/release.json, written from @kernova/core's package.json */
export function currentVersion() {
  try {
    // Builds run in website/; this file is bundled elsewhere, so not relative to it
    return JSON.parse(readFileSync(join(process.cwd(), 'src', 'data', 'release.json'), 'utf8')).version ?? undefined;
  } catch {
    return undefined;
  }
}

/** "2.5.0" -> "2.5" */
export const minorOf = version => version.split('.').slice(0, 2).join('.');
