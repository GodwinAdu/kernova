/**
 * The tools that let a model use a SkillLibrary: load a skill's instructions, read its files,
 * and (only when the app turns it on) run its scripts.
 *
 * Registered as the plugin "skills", the model sees them as skills_load_skill, skills_read_file
 * and skills_run_script.
 */

import { execFile } from 'node:child_process';
import { extname } from 'node:path';
import type { KernovaPlugin, ToolCaller, ToolDefinition } from '../plugins/plugin-registry.js';
import { buildShellEnv } from '../built-in-tools/shell-exec.js';
import { SKILL_TOOL_NAMES, type SkillLibrary } from './skill-library.js';

export const SKILLS_PLUGIN_ID = 'skills';

const DEFAULT_SCRIPT_TIMEOUT_MS = 30_000;
const MAX_SCRIPT_OUTPUT_BYTES = 1024 * 1024;

export interface SkillScriptOptions {
  /**
   * Let the model run the scripts in skill folders. Off by default: a script runs with the
   * permissions of the app's user, so only turn this on for skills you wrote or have read.
   */
  enabled: boolean;
  /** Working directory scripts start in (default: the process's working directory) */
  workDir?: string;
  /** Timeout per run in milliseconds; also the most the model can ask for (default 30000) */
  timeoutMs?: number;
  /**
   * Extra environment variables for scripts. The host's environment is not passed through,
   * only what a process needs to start (PATH, TEMP, HOME...), so API keys stay hidden.
   */
  env?: Record<string, string>;
  /** Python to run .py scripts with (default: "python" on Windows, else "python3") */
  python?: string;
}

export interface SkillToolOptions {
  scripts?: SkillScriptOptions;
}

/**
 * The skill an agent asked for, if it is one of that agent's skills. Without a caller (a tool
 * called directly, not by an agent) every skill in the library is allowed.
 */
export function skillNameFor(name: unknown, caller?: ToolCaller): string {
  const wanted = String(name ?? '').trim();
  if (caller && !caller.skills.includes(wanted)) {
    const own = caller.skills.length ? caller.skills.join(', ') : 'none';
    throw new Error(`"${wanted}" isn't one of ${caller.agentName}'s skills. Its skills: ${own}`);
  }
  return wanted;
}

/** skills_load_skill and skills_read_file, plus skills_run_script when scripts are enabled */
export function createSkillTools(library: SkillLibrary, options: SkillToolOptions = {}): ToolDefinition[] {
  const scripts = options.scripts?.enabled ? options.scripts : undefined;

  const tools: ToolDefinition[] = [
    {
      id: 'load_skill',
      name: SKILL_TOOL_NAMES.load,
      description:
        'Load a skill: its instructions and the list of its files. Call it before doing work a skill in your SKILLS list covers.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'The skill name, exactly as SKILLS lists it' },
        },
        required: ['name'],
      },
      execute: async (params, caller) => {
        const opened = await library.open(skillNameFor(params.name, caller));
        const how = [`read them with ${SKILL_TOOL_NAMES.readFile}`];
        if (scripts) how.push(`run scripts with ${SKILL_TOOL_NAMES.runScript}`);
        const files = opened.files.length
          ? `\n\nFiles in this skill (${how.join('; ')}):\n${opened.files.map(f => `- ${f}`).join('\n')}`
          : '';
        return `# Skill: ${opened.name}\n\n${opened.instructions}${files}`;
      },
    },
    {
      id: 'read_file',
      name: SKILL_TOOL_NAMES.readFile,
      description: "Read a file from a skill's folder, such as a reference document or a script, when the skill's instructions point to it.",
      parameters: {
        type: 'object',
        properties: {
          skill: { type: 'string', description: 'The skill name' },
          path: { type: 'string', description: 'The file path inside the skill folder, e.g. "reference/forms.md"' },
        },
        required: ['skill', 'path'],
      },
      execute: async (params, caller) => library.readFile(skillNameFor(params.skill, caller), String(params.path ?? '')),
    },
  ];

  if (scripts) tools.push(createRunScriptTool(library, scripts));
  return tools;
}

/** The skill tools as a plugin, to register with `kernel.plugins.register(...)` */
export function skillsPlugin(library: SkillLibrary, options: SkillToolOptions = {}): KernovaPlugin {
  return {
    id: SKILLS_PLUGIN_ID,
    name: 'Agent Skills',
    version: '1.0.0',
    type: 'tool',
    tools: createSkillTools(library, options),
  };
}

function createRunScriptTool(library: SkillLibrary, options: SkillScriptOptions): ToolDefinition {
  const maxTimeout = options.timeoutMs ?? DEFAULT_SCRIPT_TIMEOUT_MS;
  const python = options.python ?? (process.platform === 'win32' ? 'python' : 'python3');

  const interpreterFor = (path: string): string | undefined => {
    switch (extname(path).toLowerCase()) {
      case '.js':
      case '.mjs':
      case '.cjs':
        return process.execPath;
      case '.py':
        return python;
      case '.sh':
        return 'bash';
      default:
        return undefined;
    }
  };

  return {
    id: 'run_script',
    name: SKILL_TOOL_NAMES.runScript,
    description:
      "Run a script from a skill's folder (.js, .mjs, .cjs, .py or .sh) when the skill's instructions say to. " +
      'Returns its exit code, stdout and stderr.',
    parameters: {
      type: 'object',
      properties: {
        skill: { type: 'string', description: 'The skill name' },
        script: { type: 'string', description: 'The script path inside the skill folder, e.g. "scripts/fields.py"' },
        args: { type: 'array', items: { type: 'string' }, description: 'Arguments for the script' },
        timeout: { type: 'number', description: `Timeout in milliseconds (at most ${maxTimeout})` },
      },
      required: ['skill', 'script'],
    },
    execute: async (params, caller) => {
      const skill = library.require(skillNameFor(params.skill, caller));
      const script = await library.resolvePath(skill, String(params.script ?? ''));
      const interpreter = interpreterFor(script);
      if (!interpreter) {
        throw new Error('only .js, .mjs, .cjs, .py and .sh scripts can be run');
      }
      const args = Array.isArray(params.args) ? params.args.map(String) : [];
      const requested = Number(params.timeout);
      const timeout = requested > 0 ? Math.min(requested, maxTimeout) : maxTimeout;

      return new Promise((resolvePromise) => {
        // No shell: the script path and arguments are passed as they are, never parsed as a command line
        execFile(
          interpreter,
          [script, ...args],
          {
            cwd: options.workDir ?? process.cwd(),
            env: buildShellEnv(options.env),
            timeout,
            killSignal: 'SIGKILL',
            maxBuffer: MAX_SCRIPT_OUTPUT_BYTES,
            windowsHide: true,
          },
          (error, stdout, stderr) => {
            const err = error as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
            const timedOut = Boolean(err?.killed);
            resolvePromise({
              exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
              stdout: String(stdout),
              stderr: String(stderr),
              timedOut,
              ...(err && { error: timedOut ? `the script timed out after ${timeout}ms` : err.message }),
            });
          },
        );
      });
    },
  };
}
