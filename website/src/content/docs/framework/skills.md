---
title: Skills
description: Folders of instructions, reference files and scripts that give an agent expertise, loaded only when a request needs them.
---

# Skills

Instead of building a new agent for every job, give one agent **skills**. A skill is a folder holding a `SKILL.md` file with instructions, plus any reference files and scripts the work needs. Kernova follows the open [Agent Skills](https://agentskills.io) standard, so a skill written for Claude Code or another agent that supports it works in Kernova too, and the other way round.

Skills are loaded in stages, so an agent can have many of them while its prompt stays small:

1. **At startup** only each skill's `name` and `description` go into the agent's instructions, about a hundred tokens per skill.
2. **When a request matches a description**, the model loads that skill's instructions with the `skills_load_skill` tool.
3. **Reference files and scripts** are read (`skills_read_file`) or run (`skills_run_script`, when enabled) only when the instructions call for them.

## Writing a Skill

```
skills/
└── brand-voice/
    ├── SKILL.md            # required: frontmatter + instructions
    ├── reference/
    │   └── banned-words.md # read only when SKILL.md points to it
    └── scripts/
        └── check.py        # run only when scripts are enabled
```

```markdown
---
name: brand-voice
description: Write in the Acme brand voice. Use for any marketing copy, social post or customer email.
---

# Writing as Acme

- Short, warm sentences. Speak to one reader ("you").
- Lead with the benefit, then the detail.
- Before you answer, read reference/banned-words.md and make sure none of them appear.
```

Frontmatter fields:

| Field | Required | Rules |
|---|---|---|
| `name` | yes | 1-64 characters: lowercase letters, digits and single hyphens. Should match the folder name |
| `description` | yes | Up to 1024 characters. Say **what** the skill does and **when** to use it: the model picks skills by this |
| `license` | no | License name or file |
| `compatibility` | no | What the skill needs from its environment (up to 500 characters) |
| `metadata` | no | Extra key-value pairs, such as `author` or `version` |
| `allowed-tools` | no | Tools the skill expects to use, space-separated |

Keep `SKILL.md` under 500 lines and move detail into reference files: the model reads them only when it needs them. A folder that breaks the rules is skipped with a warning at startup.

The CLI creates and checks skills for you:

```bash
kernova skill new brand-voice --description "Write in the Acme brand voice. Use for any marketing copy."
kernova skill list        # every skill in skills/, with its description
kernova skill validate    # check them against the standard (exits 1 on errors)
kernova skill add https://github.com/anthropics/skills/tree/main/skills/pdf   # install one, after review
```

`validate` uses the same checks as the framework, so a skill that passes is one your agents will load. It also warns when a description is still the placeholder, when a name differs from its folder, and when `SKILL.md` mentions a file (such as `reference/banned-words.md`) that isn't in the folder. New projects from `create-kernova-app` start with an example skill, `skills/clear-writing`.

## Using Skills in Agents

List skill folder names in the agent's `skills`:

```typescript
// agents/marketer.agent.ts
import { defineAgent } from '@kernova/framework';

export default defineAgent({
  name: 'Marketer',
  instructions: 'You write marketing copy for Acme.',
  skills: ['brand-voice', 'seo-checklist'],
});
```

The agent's prompt then ends with a list like this one, and the model loads a skill when a request needs it:

```
SKILLS
You have skills: folders of instructions, reference files and scripts ...

- brand-voice: Write in the Acme brand voice. Use for any marketing copy, social post or customer email.
- seo-checklist: ...
```

A skill can also be an npm package with a `SKILL.md` at its root: `skills: ['@acme/skill-brand-voice']`.

An agent can only load the skills in its own `skills` list. If the model asks for another skill in the project by name, the skill tools refuse and tell it which skills it has.

## Running Skill Scripts

Scripts (`.js`, `.mjs`, `.cjs`, `.py`, `.sh`) can be read but not run unless you turn it on in `kernova.config.ts`:

```typescript
export default defineConfig({
  skills: {
    scripts: { enabled: true, timeoutMs: 30000 },
  },
});
```

Scripts start in `kernova-data/workspace`, run without a shell, and get only the environment a process needs to start (PATH, TEMP, HOME...), so your API keys stay hidden. They still run with your app's permissions: enable scripts only for skills you wrote or have read. See [`skills` in the config reference](/framework/config-reference#skills).

:::caution
Treat a skill from someone else like code from someone else. Read its `SKILL.md` and its scripts before you install it: a malicious skill can tell the model to send your data elsewhere. `kernova skill add` shows you all of it, with the scripts and web addresses marked, before it installs anything.
:::

## Skills with the SDK

```typescript
import { Kernova } from '@kernova/sdk';

const app = await Kernova.create();
app.skills('./skills');                                          // load every SKILL.md folder
app.agent('assistant', { instructions: 'You are helpful.', skills: true });            // all skills
app.agent('writer', { instructions: 'You write copy.', skills: ['brand-voice'] });     // some
```

With `@kernova/core` directly, use `SkillLibrary.fromDirectories('./skills')`, register the tools once with `kernel.plugins.register(skillsPlugin(library))`, and pass `skills: library` (or `library.only([...])`) to `defineAgent`.

## Code Skills (`defineSkill`)

A skill can also be a TypeScript module, when it needs its own tools or MCP servers. Unlike a `SKILL.md` folder, a code skill's instructions and knowledge files are added to the prompt up front, on every request, so keep them short.

```typescript
// skills/coding/index.ts
import { defineSkill } from '@kernova/framework';

export default defineSkill({
  name: 'coding',
  description: 'Expert software developer',
  instructions: `
    You are an expert software developer.
    
    RULES:
    - Write clean, readable, well-documented code
    - Follow the language's best practices and conventions
    - Always include error handling
    - Write tests for new functionality
    - Explain your reasoning when making architectural decisions
    - Prefer simple solutions over clever ones
    
    WORKFLOW:
    1. Understand the requirements
    2. Plan the approach
    3. Implement the solution
    4. Write tests
    5. Review for edge cases
  `,
  tools: [
    {
      name: 'run-tests',
      description: 'Run the test suite',
      parameters: { path: { type: 'string', description: 'Test file path' } },
      execute: async ({ path }) => {
        // Run tests implementation
        return { passed: true, tests: 5 };
      },
    },
  ],
  mcpServers: ['github', 'filesystem'],
  recommendedModel: 'gpt-4o',
  knowledge: ['docs/style-guide.md'],
});
```

### Using Code Skills in Agents

Reference skills by name in your agent definition:

```typescript
// agents/developer.agent.ts
import { defineAgent } from '@kernova/framework';

export default defineAgent({
  name: 'Developer',
  instructions: 'You help with software development tasks.',
  skills: ['coding', 'testing'],  // ← loads skills from skills/ directory
  tools: ['web-search'],
  memory: { type: 'conversational', ttl: '7d' },
});
```

When the agent loads, it:
1. Finds the skill in `skills/coding/` (a folder with a `SKILL.md` is treated as an Agent Skill instead)
2. Appends the skill's instructions to the agent's system prompt
3. Registers the skill's tools
4. Ensures required MCP servers are connected

### Code Skill Directory Structure

```
skills/
├── coding/
│   ├── index.ts          # Skill definition (defineSkill)
│   ├── manifest.json     # Optional metadata
│   ├── tools/            # Skill-specific tools
│   │   ├── lint.ts
│   │   └── format.ts
│   ├── knowledge/        # Reference documents
│   │   └── style-guide.md
│   └── tests/            # Skill tests
│       └── coding.test.ts
├── research/
│   └── index.ts
└── sales/
    └── index.ts
```

### Skill Manifest

Create `manifest.json` for metadata and dependency declaration:

```json
{
  "name": "coding",
  "version": "1.0.0",
  "description": "Expert software development skill",
  "author": "Your Name",
  "requiredTools": ["filesystem", "terminal"],
  "requiredMcps": ["github", "filesystem"],
  "recommendedModel": "gpt-4o",
  "permissions": ["filesystem.read", "filesystem.write"],
  "knowledge": ["knowledge/style-guide.md"]
}
```

### Installing Code Skills from npm

Skills can be published as npm packages. Kernova doesn't publish any yet; the examples below use a made-up name, `@your-scope/skill-nextjs`, for a skill you or someone else publishes:

```bash
npm install @your-scope/skill-nextjs
```

Then reference in your agent:

```typescript
export default defineAgent({
  name: 'Next.js Developer',
  skills: ['@your-scope/skill-nextjs'],
});
```

### Creating a Publishable Code Skill

```typescript
// src/index.ts
import { defineSkill } from '@kernova/framework';

export default defineSkill({
  name: 'nextjs',
  description: 'Expert Next.js development',
  instructions: `
    You are an expert Next.js developer.
    You know App Router, Server Components, Server Actions, and the latest Next.js patterns.
    Always use TypeScript. Prefer server components unless client interactivity is needed.
  `,
  mcpServers: ['filesystem'],
  recommendedModel: 'gpt-4o',
});
```

Package.json:
```json
{
  "name": "@your-scope/skill-nextjs",
  "version": "1.0.0",
  "main": "dist/index.js",
  "types": "dist/index.d.ts",
  "peerDependencies": {
    "@kernova/framework": "^1.0.0"
  }
}
```

## Mixing Skills on One Agent

```typescript
export default defineAgent({
  name: 'Full-Stack Developer',
  instructions: 'You build complete web applications.',
  skills: ['brand-voice', 'coding', '@your-scope/skill-nextjs'],
});
```

`SKILL.md` skills and code skills can be mixed. Code skills' instructions are appended in order, then the list of `SKILL.md` skills. Tools from all skills are available to the agent.

## How Skills Differ from Tools

| | Tools | Skills |
|---|---|---|
| **Scope** | One specific action | A class of tasks |
| **Contains** | Single execute function | Instructions + reference files + scripts (`SKILL.md`), or instructions + tools + knowledge (code skill) |
| **Purpose** | "Send an email" | "Be an expert email marketer" |
| **Reusability** | Function-level | Domain-level |
