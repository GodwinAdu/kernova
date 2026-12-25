import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseSkillFile } from '@kernova/core';
import { createSkill, handleSkill, listSkills, validateSkills } from '../commands/skill.js';

describe('kernova skill', () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), 'kernova-skill-cli-'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(cwd, { recursive: true, force: true });
  });

  const write = (path: string, text: string) => {
    mkdirSync(join(cwd, path, '..'), { recursive: true });
    writeFileSync(join(cwd, path), text);
  };

  it('creates a SKILL.md that core accepts', () => {
    const file = createSkill(['brand-voice', '--description', 'Write as Acme: "short", warm.'], cwd);
    expect(file).toBe(join(cwd, 'skills', 'brand-voice', 'SKILL.md'));
    const parsed = parseSkillFile(readFileSync(file, 'utf-8'), 'brand-voice');
    expect(parsed.frontmatter).toEqual({ name: 'brand-voice', description: 'Write as Acme: "short", warm.' });
    expect(parsed.warnings).toEqual([]);

    expect(() => createSkill(['brand-voice'], cwd)).toThrow(/already exists/);
    expect(() => createSkill(['Brand_Voice'], cwd)).toThrow(/can't be a skill name/);
    expect(() => createSkill([], cwd)).toThrow(/name is required/);
    expect(createSkill(['--dir=agents/skills', 'pdf'], cwd)).toBe(join(cwd, 'agents', 'skills', 'pdf', 'SKILL.md'));
  });

  it('validates a fresh skill, warning that its description is a placeholder', () => {
    createSkill(['notes'], cwd);
    const result = validateSkills(undefined, cwd);
    expect(result.ok).toBe(true);
    expect(result.skills).toBe(1);
    expect(result.warnings.join('\n')).toMatch(/placeholder/);
  });

  it('reports broken skills, renamed folders and files a skill mentions but lacks', () => {
    write('skills/good/SKILL.md', '---\nname: good\ndescription: Good.\n---\nRead reference/rules.md, then run scripts/check.py. See https://example.com/a/b.html\n');
    write('skills/good/reference/rules.md', 'rules');
    write('skills/renamed/SKILL.md', '---\nname: other-name\ndescription: Renamed.\n---\nBody\n');
    write('skills/broken/SKILL.md', 'no frontmatter');

    const result = validateSkills(undefined, cwd);
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/broken.*frontmatter/);
    expect(result.warnings).toEqual([
      expect.stringMatching(/good.*scripts\/check\.py/),
      expect.stringMatching(/renamed.*differs from its folder/),
    ]);
    expect(listSkills(undefined, cwd).map(s => s.name)).toEqual(['good', 'other-name']);
  });

  it('validates one skill folder, and fails the command when there are errors', async () => {
    write('skills/good/SKILL.md', '---\nname: good\ndescription: Good.\n---\nBody\n');
    expect(validateSkills('skills/good', cwd).skills).toBe(1);
    expect(() => validateSkills('nowhere', cwd)).toThrow(/no nowhere folder/);

    write('empty/readme.md', 'not a skill');
    expect(validateSkills('empty', cwd).ok).toBe(false);

    const original = process.cwd();
    process.chdir(cwd);
    try {
      await expect(handleSkill(['validate', 'empty'])).rejects.toThrow(/problems/);
      await expect(handleSkill(['validate'])).resolves.toBeUndefined();
    } finally {
      process.chdir(original);
    }
  });
});
