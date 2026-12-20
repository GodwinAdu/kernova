/**
 * kernova skill add <source>: install Agent Skills from a folder, a git repository or a GitHub
 * folder link, after showing everything in them for review.
 *
 *   kernova skill add ../shared/skills/brand-voice
 *   kernova skill add https://github.com/anthropics/skills/tree/main/skills/pdf
 *   kernova skill add https://github.com/acme/skills.git#skills/brand-voice
 *
 * A skill is instructions the model follows, and may hold scripts: a malicious one can tell the
 * model to send data elsewhere. So nothing is installed until a person has seen the SKILL.md,
 * every file, the scripts and the web addresses it mentions, and said yes (or passed --yes).
 */

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { SkillLibrary, SKILL_FILE, type Skill } from '@kernova/core';
import { info, success, warn } from '../ui.js';

const SCRIPT_EXTENSIONS = /\.(m?js|cjs|ts|py|sh|bash|ps1|bat|cmd|rb|pl|exe)$/i;
const SKIPPED = new Set(['.git', 'node_modules', '__pycache__', '.venv']);
const TEXT_LIMIT = 200_000;

export interface SkillSource {
  /** A local folder, or a git repository to clone */
  kind: 'local' | 'git';
  location: string;
  /** Branch or tag to clone */
  ref?: string;
  /** Folder inside the repository */
  subpath?: string;
}

/**
 * Where to get skills from: a local folder, a GitHub folder link
 * (https://github.com/owner/repo/tree/<ref>/<path>), or a git URL with an optional "#<path>".
 */
export function parseSkillSource(source: string, cwd = process.cwd()): SkillSource {
  const local = resolve(cwd, source);
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(source) && !source.startsWith('git@') && existsSync(local)) {
    return { kind: 'local', location: local };
  }

  const tree = source.match(/^https:\/\/github\.com\/([^/]+)\/([^/#?]+?)(?:\.git)?\/(?:tree|blob)\/([^/]+)(?:\/(.+?))?\/?$/);
  if (tree) {
    const [, owner, repo, ref, subpath] = tree;
    const path = subpath?.replace(/\/SKILL\.md$/, '');
    return { kind: 'git', location: `https://github.com/${owner}/${repo}.git`, ref, ...(path && { subpath: path }) };
  }

  if (/^(https?|ssh|git|file):\/\//i.test(source) || source.startsWith('git@')) {
    const [location, subpath] = source.split('#', 2);
    return { kind: 'git', location, ...(subpath && { subpath: subpath.replace(/^\/+|\/+$/g, '') }) };
  }

  throw new Error(`"${source}" isn't a folder here, a git URL or a GitHub link`);
}

/** The folder holding the source's skills; for git, a shallow clone in a temporary folder */
function fetchSource(source: SkillSource): { dir: string; cleanup: () => void } {
  if (source.kind === 'local') return { dir: source.location, cleanup: () => {} };

  const temp = mkdtempSync(join(tmpdir(), 'kernova-skill-'));
  const cleanup = () => rmSync(temp, { recursive: true, force: true });
  try {
    const args = ['clone', '--depth', '1', ...(source.ref ? ['--branch', source.ref] : []), '--', source.location, join(temp, 'repo')];
    info(`Fetching ${source.location}${source.ref ? ` (${source.ref})` : ''}...`);
    // No shell: the URL is passed as one argument, never parsed as a command
    execFileSync('git', args, { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (err) {
    cleanup();
    const detail = (err as { stderr?: Buffer }).stderr?.toString().trim();
    throw new Error(`couldn't fetch ${source.location}${detail ? `: ${detail}` : ''}`);
  }

  const repo = join(temp, 'repo');
  const dir = source.subpath ? resolve(repo, source.subpath) : repo;
  if (relative(repo, dir).startsWith('..') || !existsSync(dir)) {
    cleanup();
    throw new Error(`the repository has no folder "${source.subpath}"`);
  }
  return { dir, cleanup };
}

/** Skills in a folder: the folder itself, its sub-folders, or those of its skills/ folder */
function findSkills(dir: string): SkillLibrary {
  const library = new SkillLibrary();
  library.addDirectory(dir);
  if (library.size === 0 && library.problems.length === 0 && existsSync(join(dir, 'skills'))) {
    library.addDirectory(join(dir, 'skills'));
  }
  return library;
}

interface SkillFile {
  path: string;
  size: number;
  link: boolean;
}

function filesOf(root: string): SkillFile[] {
  const files: SkillFile[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir).sort()) {
      if (SKIPPED.has(entry)) continue;
      const full = join(dir, entry);
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) files.push({ path: relative(root, full), size: 0, link: true });
      else if (stat.isDirectory()) walk(full);
      else files.push({ path: relative(root, full), size: stat.size, link: false });
    }
  };
  walk(root);
  return files.map(f => ({ ...f, path: f.path.split(sep).join('/') }));
}

/** Web addresses in a skill's text files: where its instructions could send the model or data */
function urlsIn(root: string, files: SkillFile[]): string[] {
  const urls = new Set<string>();
  for (const file of files) {
    if (file.link || file.size > TEXT_LIMIT) continue;
    const buffer = readFileSync(join(root, file.path));
    if (buffer.includes(0)) continue;
    for (const match of buffer.toString('utf-8').matchAll(/\b(?:https?|wss?|ftp):\/\/[^\s"'`<>)\]]+/gi)) urls.add(match[0]);
  }
  return [...urls].sort();
}

function sizeText(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

/** Print everything a person needs to decide whether to install a skill */
export function describeForReview(skill: Skill): { scripts: string[]; urls: string[]; links: string[] } {
  const files = filesOf(skill.dir);
  const scripts = files.filter(f => !f.link && SCRIPT_EXTENSIONS.test(f.path)).map(f => f.path);
  const links = files.filter(f => f.link).map(f => f.path);
  const urls = urlsIn(skill.dir, files);

  console.log('');
  console.log(`  ━━ ${skill.name} ━━`);
  console.log(`  ${skill.description.replace(/\s+/g, ' ')}`);
  console.log('');
  console.log('  Files:');
  for (const file of files) {
    const mark = file.link ? '  (link: not copied)' : SCRIPT_EXTENSIONS.test(file.path) ? '  ⚠ script' : '';
    console.log(`    ${file.path}  ${file.link ? '' : sizeText(file.size)}${mark}`);
  }
  if (scripts.length) {
    warn(`${scripts.length} script${scripts.length === 1 ? '' : 's'}: they run with your app's permissions if you enable skill scripts. Read them first.`);
  }
  if (urls.length) {
    warn(`Web addresses in this skill (check the instructions don't send data to them):`);
    for (const url of urls) console.log(`      ${url}`);
  }
  for (const w of skill.warnings) warn(w);
  console.log('');
  console.log(`  ── ${SKILL_FILE} ──`);
  for (const line of readFileSync(join(skill.dir, SKILL_FILE), 'utf-8').split(/\r?\n/)) console.log(`  │ ${line}`);
  console.log('');
  return { scripts, urls, links };
}

async function confirm(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await rl.question(question)).trim());
  } finally {
    rl.close();
  }
}

export interface AddOptions {
  yes?: boolean;
  force?: boolean;
  dir?: string;
  only?: string[];
  cwd?: string;
  /** For tests: answers the review question */
  ask?: (question: string) => Promise<boolean>;
}

/** Fetch, review and install skills. Returns the folders installed. */
export async function addSkills(sourceText: string, options: AddOptions = {}): Promise<string[]> {
  const cwd = options.cwd ?? process.cwd();
  const source = parseSkillSource(sourceText, cwd);
  const { dir, cleanup } = fetchSource(source);
  try {
    const library = findSkills(dir);
    for (const problem of library.problems) warn(`Not a valid skill, skipped: ${relative(dir, problem.path) || problem.path}: ${problem.message}`);

    let skills = library.list();
    if (options.only?.length) {
      const missing = options.only.filter(name => !library.has(name));
      if (missing.length) throw new Error(`no skill named ${missing.join(', ')} there. Skills: ${skills.map(s => s.name).join(', ') || 'none'}`);
      skills = skills.filter(s => options.only!.includes(s.name));
    }
    if (skills.length === 0) throw new Error(`no skills there: a skill is a folder holding a ${SKILL_FILE}`);

    const target = resolve(cwd, options.dir ?? 'skills');
    for (const skill of skills) {
      if (existsSync(join(target, skill.name)) && !options.force) {
        throw new Error(`${relative(cwd, join(target, skill.name))} already exists (use --force to replace it)`);
      }
    }

    for (const skill of skills) describeForReview(skill);

    const names = skills.map(s => s.name).join(', ');
    if (!options.yes) {
      const ask = options.ask ?? (process.stdin.isTTY ? confirm : undefined);
      if (!ask) throw new Error('review the skill above, then run again with --yes to install it');
      if (!(await ask(`  Install ${names} into ${relative(cwd, target) || '.'}? Only skills you trust. [y/N] `))) {
        info('Nothing installed.');
        return [];
      }
    }

    const installed: string[] = [];
    for (const skill of skills) {
      const dest = join(target, skill.name);
      if (options.force) rmSync(dest, { recursive: true, force: true });
      cpSync(skill.dir, dest, {
        recursive: true,
        // Links aren't copied: one could point at files outside the skill
        filter: (src) => {
          const name = src.split(sep).pop() ?? '';
          return !SKIPPED.has(name) && !lstatSync(src).isSymbolicLink();
        },
      });
      installed.push(dest);
      success(`Installed ${skill.name} → ${relative(cwd, dest)}`);
    }
    info(`Give ${skills.length === 1 ? 'it' : 'them'} to an agent with skills: [${skills.map(s => `'${s.name}'`).join(', ')}].`);
    return installed;
  } finally {
    cleanup();
  }
}
