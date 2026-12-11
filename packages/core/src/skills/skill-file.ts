/**
 * SKILL.md files, as the Agent Skills open standard (agentskills.io) defines them:
 * YAML frontmatter with a `name` and a `description`, then Markdown instructions.
 *
 *   ---
 *   name: pdf-forms
 *   description: Fill in PDF forms. Use when the user asks to complete or read a PDF form.
 *   ---
 *   # Filling PDF forms
 *   1. Run scripts/fields.py on the form to list its fields ...
 */

import { parse as parseYaml } from 'yaml';

/** What a SKILL.md frontmatter may hold */
export interface SkillFrontmatter {
  /** 1-64 characters: lowercase letters, digits and single hyphens; the same as the skill's folder name */
  name: string;
  /** What the skill does and when to use it (1-1024 characters). The model picks skills by this. */
  description: string;
  license?: string;
  /** What the skill needs from its environment (at most 500 characters) */
  compatibility?: string;
  /** Extra string values, such as an author or a version */
  metadata?: Record<string, string>;
  /** Tools the skill expects to use, space-separated in the file (experimental in the standard) */
  allowedTools?: string[];
}

export interface ParsedSkillFile {
  frontmatter: SkillFrontmatter;
  /** The Markdown instructions after the frontmatter */
  body: string;
  /** Problems that stop nothing but should be fixed, such as a name that differs from the folder */
  warnings: string[];
}

export const SKILL_NAME_MAX = 64;
export const SKILL_DESCRIPTION_MAX = 1024;
export const SKILL_COMPATIBILITY_MAX = 500;
/** The standard asks for SKILL.md under 500 lines; longer text belongs in reference files */
export const SKILL_BODY_LINES_MAX = 500;

const NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Thrown when a SKILL.md can't be used at all */
export class SkillFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SkillFileError';
  }
}

/** Why a skill name breaks the standard's rules, or undefined when it is fine */
export function skillNameProblem(name: string): string | undefined {
  if (!name) return 'the name is empty';
  if (name.length > SKILL_NAME_MAX) return `the name is longer than ${SKILL_NAME_MAX} characters`;
  if (!NAME_PATTERN.test(name)) {
    return 'the name may only hold lowercase letters, digits and single hyphens, and may not start or end with a hyphen';
  }
  return undefined;
}

/**
 * Read a SKILL.md file's text. Throws SkillFileError when it has no frontmatter, or its name or
 * description is missing or invalid. `folderName` is the skill's folder, which the name should match.
 */
export function parseSkillFile(text: string, folderName?: string): ParsedSkillFile {
  const normalized = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  if (!match) throw new SkillFileError('SKILL.md must start with YAML frontmatter between "---" lines');

  let data: unknown;
  try {
    data = parseYaml(match[1]);
  } catch (err) {
    throw new SkillFileError(`the frontmatter is not valid YAML: ${(err as Error).message}`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new SkillFileError('the frontmatter must be a set of "key: value" lines');
  }
  const raw = data as Record<string, unknown>;
  const warnings: string[] = [];

  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const nameProblem = skillNameProblem(name);
  if (nameProblem) throw new SkillFileError(`invalid "name": ${nameProblem}`);

  const description = typeof raw.description === 'string' ? raw.description.trim() : '';
  if (!description) throw new SkillFileError('"description" is required: say what the skill does and when to use it');
  if (description.length > SKILL_DESCRIPTION_MAX) {
    throw new SkillFileError(`"description" is longer than ${SKILL_DESCRIPTION_MAX} characters`);
  }

  if (folderName !== undefined && folderName !== name) {
    warnings.push(`the name "${name}" differs from its folder "${folderName}"; the standard asks for them to match`);
  }

  const frontmatter: SkillFrontmatter = { name, description };

  if (raw.license !== undefined) frontmatter.license = String(raw.license);

  if (raw.compatibility !== undefined) {
    const compatibility = String(raw.compatibility);
    if (compatibility.length > SKILL_COMPATIBILITY_MAX) {
      warnings.push(`"compatibility" is longer than ${SKILL_COMPATIBILITY_MAX} characters`);
    }
    frontmatter.compatibility = compatibility;
  }

  if (raw.metadata !== undefined) {
    if (raw.metadata && typeof raw.metadata === 'object' && !Array.isArray(raw.metadata)) {
      frontmatter.metadata = Object.fromEntries(
        Object.entries(raw.metadata as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
      );
    } else {
      warnings.push('"metadata" should be a map of keys to values; it was ignored');
    }
  }

  const allowed = raw['allowed-tools'];
  if (allowed !== undefined) {
    frontmatter.allowedTools = (Array.isArray(allowed) ? allowed.map(String) : String(allowed).split(/\s+/))
      .filter(Boolean);
  }

  const body = normalized.slice(match[0].length).trim();
  const lines = normalized.split('\n').length;
  if (lines > SKILL_BODY_LINES_MAX) {
    warnings.push(`SKILL.md has ${lines} lines; keep it under ${SKILL_BODY_LINES_MAX} and move detail into reference files`);
  }

  return { frontmatter, body, warnings };
}
