/**
 * Agent Skills (agentskills.io): folders of instructions, reference files and scripts that give
 * an agent expertise, loaded only when a request calls for them.
 */

export {
  parseSkillFile,
  skillNameProblem,
  SkillFileError,
  SKILL_NAME_MAX,
  SKILL_DESCRIPTION_MAX,
  SKILL_COMPATIBILITY_MAX,
  SKILL_BODY_LINES_MAX,
} from './skill-file.js';
export type { SkillFrontmatter, ParsedSkillFile } from './skill-file.js';
export { SkillLibrary, SKILL_FILE, SKILL_TOOL_NAMES } from './skill-library.js';
export type { Skill, SkillProblem, OpenedSkill, SkillFileContent } from './skill-library.js';
export { createSkillTools, skillsPlugin, SKILLS_PLUGIN_ID } from './skill-tools.js';
export type { SkillToolOptions, SkillScriptOptions } from './skill-tools.js';
