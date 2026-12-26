// Builds the docs' Changelog page from the repository's CHANGELOG.md and the packages' versions,
// and src/data/release.json (the latest version, for the version menu). Both are committed, so the
// website also builds on its own, without the rest of the repository (as Kernova Cloud and other
// hosts build a folder of a repository). Runs before `dev` and `build`.
//
//   node scripts/changelog-page.mjs          refresh both from CHANGELOG.md and packages/
//   node scripts/changelog-page.mjs --check  exit 1 if they're out of date (CI)
//
// Edit CHANGELOG.md, not the generated page.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const website = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(website, '..');
const REPO = 'https://github.com/GodwinAdu/kernova';
const pagePath = join(website, 'src', 'content', 'docs', 'versions', 'changelog.md');
const releasePath = join(website, 'src', 'data', 'release.json');
const check = process.argv.includes('--check');

const changelogPath = join(repoRoot, 'CHANGELOG.md');
const packagesDir = join(repoRoot, 'packages');

if (!existsSync(changelogPath) || !existsSync(packagesDir)) {
  // Built without the rest of the repository: the committed copies are used
  if (!existsSync(pagePath) || !existsSync(releasePath)) {
    console.error('The changelog page or src/data/release.json is missing, and CHANGELOG.md is not here to make them.');
    process.exit(1);
  }
  console.log('Changelog page: using the committed copy (CHANGELOG.md is not in this build).');
  process.exit(0);
}

const changelog = readFileSync(changelogPath, 'utf8').replace(/\r\n/g, '\n');

// From the first release heading on, without the file's own title and intro
const start = changelog.search(/^## \[/m);
let body = start === -1 ? changelog : changelog.slice(start);

// An empty Unreleased section says nothing
body = body.replace(/^## \[Unreleased\]\s*\n(?=## \[)/m, '');

// Links relative to the repository root point to GitHub
body = body.replace(/\]\((?!https?:|#|mailto:)([^)\s]+)\)/g, (_m, path) => `](${REPO}/blob/main/${path.replace(/^\.\//, '')})`);

// The published packages and their versions
const packages = readdirSync(packagesDir)
  .map(dir => join(packagesDir, dir, 'package.json'))
  .filter(existsSync)
  .map(file => JSON.parse(readFileSync(file, 'utf8')))
  .filter(pkg => !pkg.private)
  .sort((a, b) => a.name.localeCompare(b.name));
const rows = packages.map(
  pkg => `| [\`${pkg.name}\`](https://www.npmjs.com/package/${pkg.name}) | ${pkg.version} | ${pkg.description ?? ''} |`,
);
const core = packages.find(pkg => pkg.name === '@kernova/core');

const page = `---
title: Changelog
description: Every Kernova release, what it added, changed and fixed.
tableOfContents:
  maxHeadingLevel: 2
editUrl: ${REPO}/edit/main/CHANGELOG.md
---

<!-- Generated from CHANGELOG.md by website/scripts/changelog-page.mjs. Edit CHANGELOG.md, not this file. -->

This page is built from [\`CHANGELOG.md\`](${REPO}/blob/main/CHANGELOG.md) each time the docs are published. Releases follow [Semantic Versioning](https://semver.org/); see [Versions and Support](/versions/) for what that means for you.

## Current versions

| Package | Version | What it is |
|---|---|---|
${rows.join('\n')}

${body.trim()}
`;
const release = `${JSON.stringify({ version: core?.version ?? null }, null, 2)}\n`;

const outdated = [
  [pagePath, page],
  [releasePath, release],
].filter(([path, text]) => !existsSync(path) || readFileSync(path, 'utf8').replace(/\r\n/g, '\n') !== text);

if (check) {
  if (outdated.length) {
    console.error(
      `Out of date: ${outdated.map(([p]) => p.slice(website.length + 1)).join(', ')}. ` +
        'Run `node website/scripts/changelog-page.mjs` and commit the result.',
    );
    process.exit(1);
  }
  console.log('Changelog page and release.json are up to date.');
  process.exit(0);
}

for (const [path, text] of outdated) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
console.log(`Changelog page: ${outdated.length ? 'updated' : 'up to date'} (${rows.length} packages, core ${core?.version}).`);
