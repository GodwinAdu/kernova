---
title: Versions and Support
description: How Kernova is versioned, which versions get fixes, and where to find the docs for an earlier version.
---

These docs describe the latest release. The version menu at the top of every page shows which one that is, and links to the docs of earlier versions.

## How versions work

Every package follows [Semantic Versioning](https://semver.org/): `MAJOR.MINOR.PATCH`.

| Change | Example | What it means for you |
|---|---|---|
| Patch | 2.4.0 → 2.4.1 | Bug and security fixes. Upgrade right away. |
| Minor | 2.4.1 → 2.5.0 | New features. Existing code keeps working, though a default may change; the release's "What's new" page says so. |
| Major | 1.x → 2.0.0 | Breaking changes. The [Upgrading](/versions/upgrading/) guide lists each one and what to change. |

The packages are versioned separately, because not all of them change in every release. A Kernova release is named after `@kernova/core`'s version, and its notes list every package it publishes. The current versions are at the top of the [Changelog](/versions/changelog/).

Use a caret range (`^2.8.1`) so you get fixes and features without breaking changes, and upgrade the `@kernova` packages together, so each has the versions of the others it was released with.

## Supported versions

| Version | Status | Fixes |
|---|---|---|
| Latest minor (2.8) | Active | Features, bug fixes and security fixes |
| Earlier 2.x | Not supported | Upgrade to the latest minor, following [Upgrading](/versions/upgrading/) |
| 1.x | End of life | None. See [Upgrading from 1.x](/versions/upgrading/#from-1x-to-2x) |

Security fixes go to the latest minor version, as [the security policy](https://github.com/GodwinAdu/kernova/blob/main/SECURITY.md) says. If you're on an older version, upgrade before reporting a problem.

## Check your versions

```bash
npm ls @kernova/core @kernova/framework @kernova/sdk @kernova/cli
```

## Docs for earlier versions

Pick a version from the menu at the top of the page. Each earlier version's docs are kept at its last release tag on GitHub, as the Markdown this site is built from:

| Version | Released | Docs |
|---|---|---|
| 2.7 | 2026-12-28 | [v2.7.0](https://github.com/GodwinAdu/kernova/tree/v2.7.0/website/src/content/docs) |
| 2.6 | 2026-12-28 | [v2.6.0](https://github.com/GodwinAdu/kernova/tree/v2.6.0/website/src/content/docs) |
| 2.5 | 2026-12-27 | [v2.5.1](https://github.com/GodwinAdu/kernova/tree/v2.5.1/website/src/content/docs) |
| 2.3 | 2026-12-11 | [v2.3.1](https://github.com/GodwinAdu/kernova/tree/v2.3.1/website/src/content/docs) |
| 2.2 | 2026-12-07 | [v2.2.0](https://github.com/GodwinAdu/kernova/tree/v2.2.0/website/src/content/docs) |
| 2.0 | 2026-11-04 | [v2.0.1](https://github.com/GodwinAdu/kernova/tree/v2.0.1/website/src/content/docs) |

2.1 and 2.4 have no tag of their own; their changes are in the [Changelog](/versions/changelog/).

## Release notes

- [What's new in 2.8](/versions/whats-new-2-8/): the latest release, explained.
- [What's new in 2.7](/versions/whats-new-2-7/): Studio, with real figures and your users' conversations.
- [What's new in 2.6](/versions/whats-new-2-6/): free models in your coding tools, free web search and safety checks.
- [What's new in 2.5](/versions/whats-new-2-5/): free models built in, the model API and fusion.
- [Changelog](/versions/changelog/): every release, what it added, changed and fixed.
- [GitHub releases](https://github.com/GodwinAdu/kernova/releases): the same notes, for each tag.
