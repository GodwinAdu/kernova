/**
 * SkillLibrary: the Agent Skills an app has, loaded the way the standard intends (progressive disclosure).
 *
 *   1. At startup only each skill's name and description are read. They go in the agent's
 *      instructions (`catalog()`), about a hundred tokens a skill.
 *   2. When a request matches a description, the model loads that skill's SKILL.md instructions
 *      (the skills_load_skill tool).
 *   3. Reference files and scripts in the skill's folder are read or run only when the
 *      instructions call for them (skills_read_file, and skills_run_script when enabled).
 *
 * So an agent can have many skills while its prompt stays small, and new expertise is a folder
 * of files, not new agent code.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';
import { assertRealPathInSandbox, validateSandboxPath } from '../built-in-tools/sandbox-path.js';
import { parseSkillFile, SkillFileError, type SkillFrontmatter } from './skill-file.js';

export const SKILL_FILE = 'SKILL.md';

/** Names of the skill tools as the model sees them (plugin "skills" + tool ID) */
export const SKILL_TOOL_NAMES = {
  load: 'skills_load_skill',
  readFile: 'skills_read_file',
  runScript: 'skills_run_script',
} as const;

/** Longest file text a tool returns (characters) */
const MAX_FILE_CHARS = 100_000;
/** Most files listed when a skill is loaded */
const MAX_LISTED_FILES = 200;
const SKIPPED_FOLDERS = new Set(['node_modules', '.git', '__pycache__', '.venv']);

export interface Skill {
  name: string;
  description: string;
  /** Absolute path of the skill's folder */
  dir: string;
  frontmatter: SkillFrontmatter;
  /** Problems found in its SKILL.md that didn't stop it loading */
  warnings: string[];
}

/** A skill folder that couldn't be loaded, or a name that wasn't found */
export interface SkillProblem {
  path: string;
  message: string;
}

export interface OpenedSkill {
  name: string;
  /** SKILL.md without its frontmatter */
  instructions: string;
  /** The skill's other files, relative to its folder, with forward slashes */
  files: string[];
}

export interface SkillFileContent {
  skill: string;
  path: string;
  content: string;
  /** True when the file was longer than the tool returns */
  truncated: boolean;
}

export class SkillLibrary {
  private readonly skills = new Map<string, Skill>();
  /** Folders that couldn't be loaded and names that weren't found, for startup messages */
  readonly problems: SkillProblem[] = [];

  /**
   * Load every skill in the given folders. Each skill is a sub-folder holding a SKILL.md
   * (`skills/pdf-forms/SKILL.md`); a folder that holds a SKILL.md itself is one skill.
   * Folders that don't exist are skipped. The first skill with a name wins.
   */
  static fromDirectories(...dirs: string[]): SkillLibrary {
    const library = new SkillLibrary();
    for (const dir of dirs) library.addDirectory(dir);
    return library;
  }

  /** Add every skill under `dir` (see fromDirectories). Returns the skills added. */
  addDirectory(dir: string): Skill[] {
    const root = resolve(dir);
    if (!existsSync(root)) return [];
    if (existsSync(join(root, SKILL_FILE))) {
      const skill = this.addSkillFolder(root);
      return skill ? [skill] : [];
    }
    const added: Skill[] = [];
    for (const entry of readdirSync(root).sort()) {
      const folder = join(root, entry);
      if (!isDirectory(folder) || !existsSync(join(folder, SKILL_FILE))) continue;
      const skill = this.addSkillFolder(folder);
      if (skill) added.push(skill);
    }
    return added;
  }

  /** Add the skill in `folder` (which holds its SKILL.md). Problems are recorded, not thrown. */
  addSkillFolder(folder: string): Skill | undefined {
    const dir = resolve(folder);
    const file = join(dir, SKILL_FILE);
    let parsed;
    try {
      parsed = parseSkillFile(readFileSync(file, 'utf-8'), basename(dir));
    } catch (err) {
      const message = err instanceof SkillFileError ? err.message : `couldn't read it: ${(err as Error).message}`;
      this.problems.push({ path: file, message });
      return undefined;
    }

    const { name, description } = parsed.frontmatter;
    const existing = this.skills.get(name);
    if (existing) {
      // The same folder reached twice (two agents listing one skill) is not a problem
      if (existing.dir !== dir) {
        this.problems.push({ path: file, message: `a skill named "${name}" was already loaded from ${existing.dir}` });
      }
      return existing;
    }

    const skill: Skill = { name, description, dir, frontmatter: parsed.frontmatter, warnings: parsed.warnings };
    this.skills.set(name, skill);
    return skill;
  }

  /** Add skills that are already loaded (from another library) */
  addSkills(skills: Iterable<Skill>): void {
    for (const skill of skills) {
      if (!this.skills.has(skill.name)) this.skills.set(skill.name, skill);
    }
  }

  get size(): number {
    return this.skills.size;
  }

  list(): Skill[] {
    return [...this.skills.values()];
  }

  get(name: string): Skill | undefined {
    return this.skills.get(name);
  }

  has(name: string): boolean {
    return this.skills.has(name);
  }

  /** A library with only the named skills (one agent's set). Unknown names go in its `problems`. */
  only(names: string[]): SkillLibrary {
    const subset = new SkillLibrary();
    for (const name of names) {
      const skill = this.skills.get(name);
      if (skill) subset.skills.set(name, skill);
      else subset.problems.push({ path: name, message: `no skill named "${name}"` });
    }
    return subset;
  }

  /**
   * The text to add to an agent's instructions: how to use skills, and each skill's name and
   * description. Empty when there are no skills.
   */
  catalog(): string {
    if (this.skills.size === 0) return '';
    const lines = this.list().map(s => `- ${s.name}: ${oneLine(s.description)}`);
    return [
      'SKILLS',
      `You have skills: folders of instructions, reference files and scripts for particular kinds of work. ` +
        `When a request matches a skill's description, call ${SKILL_TOOL_NAMES.load} with its name before you start, ` +
        `then follow its instructions. Load only the skills the request needs. ` +
        `Read the skill's other files with ${SKILL_TOOL_NAMES.readFile} only when its instructions point you to them.`,
      '',
      ...lines,
    ].join('\n');
  }

  /** A skill's instructions (read from disk now, so edits apply without a restart) and its files */
  async open(name: string): Promise<OpenedSkill> {
    const skill = this.require(name);
    const text = await readFile(join(skill.dir, SKILL_FILE), 'utf-8');
    const { body } = parseSkillFile(text, basename(skill.dir));
    const files = (await listFiles(skill.dir)).filter(f => f !== SKILL_FILE);
    return { name: skill.name, instructions: body, files };
  }

  /** A file in a skill's folder. Paths that leave the folder, directly or through a link, are refused. */
  async readFile(name: string, path: string): Promise<SkillFileContent> {
    const skill = this.require(name);
    const full = await this.resolvePath(skill, path);
    if (!(await stat(full)).isFile()) throw new Error(`"${path}" in skill "${name}" is not a file`);
    const buffer = await readFile(full);
    if (buffer.includes(0)) {
      throw new Error(`"${path}" in skill "${name}" is a binary file; it can't be read as text`);
    }
    const text = buffer.toString('utf-8');
    return {
      skill: skill.name,
      path: toSlashes(relative(skill.dir, full)),
      content: text.slice(0, MAX_FILE_CHARS),
      truncated: text.length > MAX_FILE_CHARS,
    };
  }

  /** Absolute path of a file in a skill's folder, checked to stay inside it */
  async resolvePath(skill: Skill, path: string): Promise<string> {
    if (!path || typeof path !== 'string') throw new Error('a file path inside the skill folder is required');
    const full = validateSandboxPath(path, skill.dir);
    await assertRealPathInSandbox(full, skill.dir);
    if (!existsSync(full)) throw new Error(`skill "${skill.name}" has no file "${path}"`);
    return full;
  }

  /** The named skill, or an error that lists the skills there are */
  require(name: string): Skill {
    const skill = this.skills.get(String(name ?? '').trim());
    if (!skill) {
      const known = this.list().map(s => s.name).join(', ') || 'none';
      throw new Error(`no skill named "${name}". Skills: ${known}`);
    }
    return skill;
  }
}

async function listFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 4 || files.length >= MAX_LISTED_FILES) return;
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.length >= MAX_LISTED_FILES) return;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_FOLDERS.has(entry.name)) await walk(full, depth + 1);
      } else if (entry.isFile()) {
        files.push(toSlashes(relative(root, full)));
      }
    }
  };
  await walk(root, 0);
  return files;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function toSlashes(path: string): string {
  return sep === '\\' ? path.replace(/\\/g, '/') : path;
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
