// Builds the docs' Changelog page from the repository's CHANGELOG.md and the packages' versions,
// so every release shows up in the docs without copying anything by hand. Runs before `dev` and
// `build`. The page it writes is generated: edit CHANGELOG.md instead (it's git-ignored).
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const website = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(website, '..');
const REPO = 'https://github.com/GodwinAdu/kernova';
const out = join(website, 'src', 'content', 'docs', 'versions', 'changelog.md');

const changelog = readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');

// From the first release heading on, without the file's own title and intro
const start = changelog.search(/^## \[/m);
let body = start === -1 ? changelog : changelog.slice(start);

// An empty Unreleased section says nothing
body = body.replace(/^## \[Unreleased\]\s*\n(?=## \[)/m, '');

// Links relative to the repository root point to GitHub
body = body.replace(/\]\((?!https?:|#|mailto:)([^)\s]+)\)/g, (_m, path) => `](${REPO}/blob/main/${path.replace(/^\.\//, '')})`);

// The published packages and their versions in this checkout
const packagesDir = join(repoRoot, 'packages');
const rows = existsSync(packagesDir)
  ? readdirSync(packagesDir)
      .map(dir => join(packagesDir, dir, 'package.json'))
      .filter(existsSync)
      .map(file => JSON.parse(readFileSync(file, 'utf8')))
      .filter(pkg => !pkg.private)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(pkg => `| [\`${pkg.name}\`](https://www.npmjs.com/package/${pkg.name}) | ${pkg.version} | ${pkg.description ?? ''} |`)
  : [];

const page = `---
title: Changelog
description: Every Kernova release, what it added, changed and fixed.
tableOfContents:
  maxHeadingLevel: 2
editUrl: ${REPO}/edit/main/CHANGELOG.md
---

{/* Generated from CHANGELOG.md by website/scripts/changelog-page.mjs. Edit CHANGELOG.md, not this file. */}

This page is built from [\`CHANGELOG.md\`](${REPO}/blob/main/CHANGELOG.md) each time the docs are published. Releases follow [Semantic Versioning](https://semver.org/); see [Versions and Support](/versions/) for what that means for you.

## Current versions

| Package | Version | What it is |
|---|---|---|
${rows.join('\n')}

${body.trim()}
`;

mkdirSync(dirname(out), { recursive: true });
// .md pages can't hold an MDX comment; use an HTML one there
writeFileSync(out, page.replace(/^\{\/\* (.*) \*\/\}$/m, '<!-- $1 -->'));
console.log(`Changelog page written (${rows.length} packages).`);
