import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseSkillFile, SkillFileError } from './skill-file.js';
import { SkillLibrary, SKILL_TOOL_NAMES } from './skill-library.js';
import { createSkillTools } from './skill-tools.js';
import { defineAgent } from '../define-agent.js';

const skillMd = (name: string, description: string, body = 'Do the thing.') =>
  `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`;

describe('parseSkillFile', () => {
  it('reads the frontmatter and the instructions', () => {
    const parsed = parseSkillFile(
      '---\r\nname: pdf-forms\r\ndescription: Fill PDF forms.\r\nlicense: MIT\r\nallowed-tools: Bash(git:*) Read\r\nmetadata:\r\n  version: 2\r\n---\r\n# Steps\r\n1. Go\r\n',
      'pdf-forms',
    );
    expect(parsed.frontmatter).toEqual({
      name: 'pdf-forms',
      description: 'Fill PDF forms.',
      license: 'MIT',
      allowedTools: ['Bash(git:*)', 'Read'],
      metadata: { version: '2' },
    });
    expect(parsed.body).toBe('# Steps\n1. Go');
    expect(parsed.warnings).toEqual([]);
  });

  it('refuses files without frontmatter, name or description', () => {
    expect(() => parseSkillFile('# no frontmatter')).toThrow(SkillFileError);
    expect(() => parseSkillFile('---\ndescription: x\n---\n')).toThrow(/name/);
    expect(() => parseSkillFile('---\nname: ok\n---\n')).toThrow(/description/);
  });

  it('refuses names that break the standard', () => {
    for (const name of ['PDF', '-pdf', 'pdf-', 'pdf--forms', 'pdf_forms', 'a'.repeat(65)]) {
      expect(() => parseSkillFile(skillMd(name, 'x')), name).toThrow(/name/);
    }
  });

  it('warns when the name differs from the folder', () => {
    expect(parseSkillFile(skillMd('pdf', 'x'), 'pdf-forms').warnings[0]).toMatch(/differs from its folder/);
  });
});

describe('SkillLibrary', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'kernova-skills-'));
    const skill = (name: string, content: string, files: Record<string, string> = {}) => {
      mkdirSync(join(root, name), { recursive: true });
      writeFileSync(join(root, name, 'SKILL.md'), content);
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(join(root, name, path, '..'), { recursive: true });
        writeFileSync(join(root, name, path), text);
      }
    };
    skill('pdf-forms', skillMd('pdf-forms', 'Fill PDF forms. Use for any PDF form.', 'Read reference/fields.md first.'), {
      'reference/fields.md': 'Field rules',
      'scripts/echo.mjs': 'console.log(JSON.stringify(process.argv.slice(2)));',
    });
    skill('brand-voice', skillMd('brand-voice', 'Write in the brand voice.'));
    skill('broken', '# no frontmatter');
    mkdirSync(join(root, 'not-a-skill'));
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('loads skill folders and records the broken ones', () => {
    const library = SkillLibrary.fromDirectories(root, join(root, 'missing'));
    expect(library.list().map(s => s.name)).toEqual(['brand-voice', 'pdf-forms']);
    expect(library.problems).toHaveLength(1);
    expect(library.problems[0].path).toContain('broken');
  });

  it('lists only names and descriptions in the catalog', () => {
    const catalog = SkillLibrary.fromDirectories(root).catalog();
    expect(catalog).toContain('- pdf-forms: Fill PDF forms. Use for any PDF form.');
    expect(catalog).toContain(SKILL_TOOL_NAMES.load);
    expect(catalog).not.toContain('Read reference/fields.md first.');
    expect(new SkillLibrary().catalog()).toBe('');
  });

  it('narrows to named skills', () => {
    const only = SkillLibrary.fromDirectories(root).only(['brand-voice', 'nope']);
    expect(only.list().map(s => s.name)).toEqual(['brand-voice']);
    expect(only.problems[0].message).toContain('nope');
  });

  it('opens a skill and reads its files, never outside its folder', async () => {
    const library = SkillLibrary.fromDirectories(root);
    const opened = await library.open('pdf-forms');
    expect(opened.instructions).toBe('Read reference/fields.md first.');
    expect(opened.files).toEqual(['reference/fields.md', 'scripts/echo.mjs']);

    expect((await library.readFile('pdf-forms', 'reference/fields.md')).content).toBe('Field rules');
    await expect(library.readFile('pdf-forms', '../brand-voice/SKILL.md')).rejects.toThrow(/outside/);
    await expect(library.readFile('pdf-forms', '..\\brand-voice\\SKILL.md')).rejects.toThrow(/outside/);
    await expect(library.readFile('pdf-forms', 'missing.md')).rejects.toThrow(/no file/);
    await expect(library.open('nope')).rejects.toThrow(/Skills: brand-voice, pdf-forms/);
  });

  it('offers the script tool only when scripts are enabled', async () => {
    const library = SkillLibrary.fromDirectories(root);
    expect(createSkillTools(library).map(t => t.id)).toEqual(['load_skill', 'read_file']);

    const tools = createSkillTools(library, { scripts: { enabled: true, workDir: root } });
    expect(tools.map(t => t.id)).toEqual(['load_skill', 'read_file', 'run_script']);

    const loaded = await tools[0].execute({ name: 'pdf-forms' });
    expect(loaded).toContain(SKILL_TOOL_NAMES.runScript);

    const run = await tools[2].execute({ skill: 'pdf-forms', script: 'scripts/echo.mjs', args: ['a b', '$HOME'] }) as {
      exitCode: number; stdout: string;
    };
    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual(['a b', '$HOME']);
    await expect(tools[2].execute({ skill: 'pdf-forms', script: 'reference/fields.md' })).rejects.toThrow(/can be run/);
  });

  it("lets an agent load only its own skills", async () => {
    const [load, read] = createSkillTools(SkillLibrary.fromDirectories(root));
    const caller = { agentId: 'a1', agentName: 'Writer', skills: ['brand-voice'] };

    expect(await load.execute({ name: 'brand-voice' }, caller)).toContain('# Skill: brand-voice');
    await expect(load.execute({ name: 'pdf-forms' }, caller)).rejects.toThrow(/isn't one of Writer's skills\. Its skills: brand-voice/);
    await expect(read.execute({ skill: 'pdf-forms', path: 'reference/fields.md' }, caller)).rejects.toThrow(/isn't one of/);
    await expect(load.execute({ name: 'pdf-forms' }, { ...caller, skills: [] })).rejects.toThrow(/Its skills: none/);
    // Called directly (not by an agent), every skill is allowed
    expect(await load.execute({ name: 'pdf-forms' })).toContain('# Skill: pdf-forms');
  });

  it('adds the catalog to an agent defined with skills', () => {
    const library = SkillLibrary.fromDirectories(root);
    const { definition } = defineAgent({
      name: 'a', description: 'a', capabilities: [], tools: [],
      instructions: 'Be kind.',
      skills: library.only(['brand-voice']),
    });
    expect(definition.instructions).toMatch(/^Be kind\.\n\nSKILLS\n/);
    expect(definition.instructions).toContain('- brand-voice: Write in the brand voice.');
    expect(definition.instructions).not.toContain('pdf-forms');
    expect(definition.metadata.skills).toEqual(['brand-voice']);
  });
});
