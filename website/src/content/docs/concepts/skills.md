---
title: Skills
description: Expertise an agent loads only when a request needs it — folders of instructions, reference files and scripts.
sidebar:
  order: 7
---

A **tool** lets an agent do one thing: send an email, search the web. A **skill** teaches it how to do a whole kind of work well: write in your brand's voice, review a contract, prepare release notes.

A skill is a folder with a `SKILL.md` file: instructions in plain language, plus any reference files and scripts the work needs. Kernova follows the open [Agent Skills](https://agentskills.io) standard, so a skill written for Claude Code works in Kernova, and the other way round.

```
skills/
└── brand-voice/
    ├── SKILL.md              # what the skill is for, and how to do the work
    └── reference/
        └── banned-words.md   # read only when SKILL.md says to
```

```typescript
export default defineAgent({
  name: 'Marketer',
  instructions: 'You write marketing copy for Acme.',
  skills: ['brand-voice', 'seo-checklist'],
});
```

## Loaded only when needed

An agent can have many skills and still keep a small prompt, because they load in three stages:

| When | What the model sees | Cost |
|---|---|---|
| Always | Each skill's name and one-line description | About 100 tokens a skill |
| A request matches a description | That skill's instructions | Only for that request |
| The instructions call for them | Its reference files, or its scripts' output | Only what's read |

So the model decides, from the descriptions, which skill a request needs. A good description says what the skill does and when to use it.

## Safe by default

- **An agent loads only its own skills.** It can't load a skill that isn't in its `skills` list.
- **Scripts don't run until you allow them.** A skill's scripts can be read, but they run only with `skills.scripts.enabled` in `kernova.config.ts`. They then start in a workspace folder, without your API keys in their environment.
- **Nothing is installed unseen.** `kernova skill add` shows the skill's whole `SKILL.md`, its files, its scripts and the web addresses it mentions, and asks before installing it.

A skill is instructions your model follows, so treat a skill from someone else like code from someone else: read it first.

## Skills and tools together

| | Tool | Skill |
|---|---|---|
| Gives the agent | An action | Know-how |
| Written as | A function | Plain-language instructions, with files and scripts |
| Example | `send_email` | "How we write to customers" |

They work together: a skill's instructions can tell the model which tools to use and in what order.

## Next

- [Skills guide](/framework/skills/): writing skills, the CLI, scripts and code skills.
- [Tools](/concepts/tools/): the actions skills build on.
