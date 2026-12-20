/**
 * kernova skill: Agent Skills (SKILL.md folders, agentskills.io)
 *
 *   kernova skill new <name> [--description "..."] [--dir skills]
 *   kernova skill list [folder]
 *   kernova skill validate [folder]
 *   kernova skill add <folder | git URL | GitHub link> (shows everything for review first)
 *
 * The checks are @kernova/core's own (parseSkillFile, SkillLibrary), so `validate` passes
 * exactly the skills the framework will load.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { SkillLibrary, SKILL_FILE, skillNameProblem, type Skill } from '@kernova/core';
import { error, info, success, warn } from '../ui.js';
import { addSkills } from './skill-add.js';

const DEFAULT_DIR = 'skills';
const TODO_DESCRIPTION = 'TODO: say what this skill does and when to use it.';

const USAGE = `Usage:
  kernova skill new <name> [--description "..."] [--dir skills]
  kernova skill list [folder]
  kernova skill validate [folder]
  kernova skill add <folder | git URL | GitHub link> [--only a,b] [--yes] [--force] [--dir skills]`;

export async function handleSkill(args: string[]): Promise<void> {
  const [subcommand, ...rest] = args;
  switch (subcommand) {
    case 'new':
    case 'create':
      createSkill(rest);
      return;
    case 'list':
    case 'ls':
      listSkills(rest[0]);
      return;
    case 'validate':
    case 'check':
      if (!validateSkills(rest[0]).ok) throw new Error('some skills have problems (see above)');
      return;
    case 'add':
    case 'install': {
      const source = rest.find(a => !a.startsWith('-') && a !== option(rest, '--dir') && a !== option(rest, '--only'));
      if (!source) throw new Error(`a folder, git URL or GitHub link is required.\n${USAGE}`);
      await addSkills(source, {
        yes: rest.includes('--yes') || rest.includes('-y'),
        force: rest.includes('--force'),
        dir: option(rest, '--dir'),
        only: option(rest, '--only')?.split(',').map(s => s.trim()).filter(Boolean),
      });
      return;
    }
    default:
      console.log(USAGE);
  }
}

/** Value of `--flag value` or `--flag=value` */
function option(args: string[], flag: string): string | undefined {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag) return args[i + 1];
    if (args[i].startsWith(`${flag}=`)) return args[i].slice(flag.length + 1);
  }
  return undefined;
}

function skillTemplate(name: string, description: string): string {
  const title = name.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  return `---
name: ${name}
description: ${JSON.stringify(description)}
---

# ${title}

What to do when this skill applies, step by step:

1. ...
2. ...

Keep this file short (under 500 lines). Put long detail in files next to it, such as
reference/checklist.md, and say here when to read them ("Before you answer, read
reference/checklist.md"): the agent reads them only when it needs them.
`;
}

/** Create skills/<name>/SKILL.md. Returns the file's path. */
export function createSkill(args: string[], cwd = process.cwd()): string {
  const name = args.find(a => !a.startsWith('--') && a !== option(args, '--description') && a !== option(args, '--dir'));
  if (!name) throw new Error(`a skill name is required.\n${USAGE}`);
  const problem = skillNameProblem(name);
  if (problem) throw new Error(`"${name}" can't be a skill name: ${problem} (e.g. "brand-voice")`);

  const folder = resolve(cwd, option(args, '--dir') ?? DEFAULT_DIR, name);
  const file = join(folder, SKILL_FILE);
  if (existsSync(file)) throw new Error(`${relative(cwd, file)} already exists`);

  const description = option(args, '--description')?.trim() || TODO_DESCRIPTION;
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, skillTemplate(name, description));

  success(`Created ${relative(cwd, file)}`);
  if (description === TODO_DESCRIPTION) {
    info('Write its description: the agent picks skills by it, so say what the skill does and when to use it.');
  }
  info(`Give it to an agent with skills: ['${name}'], then check it with "kernova skill validate".`);
  return file;
}

/** The library for a skills folder, or for one skill folder */
function loadLibrary(folder: string | undefined, cwd: string): { root: string; library: SkillLibrary } {
  const root = resolve(cwd, folder ?? DEFAULT_DIR);
  if (!existsSync(root)) throw new Error(`no ${relative(cwd, root) || root} folder here. Create a skill with "kernova skill new <name>".`);
  const library = new SkillLibrary();
  library.addDirectory(root);
  return { root, library };
}

export function listSkills(folder?: string, cwd = process.cwd()): Skill[] {
  const { root, library } = loadLibrary(folder, cwd);
  const skills = library.list();
  console.log('');
  if (skills.length === 0) {
    info(`No skills in ${relative(cwd, root) || '.'}`);
  }
  for (const skill of skills) {
    console.log(`  ◆ ${skill.name}`);
    console.log(`    ${skill.description.replace(/\s+/g, ' ')}`);
  }
  for (const problem of library.problems) {
    warn(`Skipped ${relative(cwd, problem.path)}: ${problem.message}`);
  }
  console.log('');
  return skills;
}

export interface ValidationResult {
  ok: boolean;
  skills: number;
  errors: string[];
  warnings: string[];
}

/** Files a SKILL.md mentions (reference/forms.md, scripts/fill.py) that aren't in its folder */
export function missingMentionedFiles(skill: Skill): string[] {
  const body = readFileSync(join(skill.dir, SKILL_FILE), 'utf-8');
  const mentioned = new Set<string>();
  for (const match of body.matchAll(/(?<![\w/.:-])((?:\.\/)?(?:[\w.-]+\/)+[\w.-]+\.[A-Za-z0-9]{1,8})(?![\w/])/g)) {
    mentioned.add(match[1].replace(/^\.\//, ''));
  }
  return [...mentioned].filter(path => !path.startsWith('..') && !existsSync(join(skill.dir, path)));
}

/** Check every skill in a folder against the Agent Skills standard; prints what it finds */
export function validateSkills(folder?: string, cwd = process.cwd()): ValidationResult {
  const { root, library } = loadLibrary(folder, cwd);
  const errors = library.problems.map(p => `${relative(cwd, p.path)}: ${p.message}`);
  const warnings: string[] = [];

  for (const skill of library.list()) {
    const where = relative(cwd, join(skill.dir, SKILL_FILE));
    for (const w of skill.warnings) warnings.push(`${where}: ${w}`);
    if (skill.description.startsWith('TODO')) {
      warnings.push(`${where}: the description is still the placeholder; the agent picks skills by it`);
    }
    for (const path of missingMentionedFiles(skill)) {
      warnings.push(`${where}: mentions ${path}, which isn't in the skill folder`);
    }
  }

  const count = library.size;
  if (count === 0 && errors.length === 0) {
    errors.push(`no skills in ${relative(cwd, root) || '.'}: a skill is a folder holding a ${SKILL_FILE}`);
  }

  for (const e of errors) error(e);
  for (const w of warnings) warn(w);
  if (errors.length === 0) {
    success(`${count} skill${count === 1 ? '' : 's'} valid${warnings.length ? `, ${warnings.length} warning${warnings.length === 1 ? '' : 's'}` : ''}`);
  }
  return { ok: errors.length === 0, skills: count, errors, warnings };
}
