---
title: Governance
description: Who decides what in Kernova, how changes get in, and how to become a maintainer.
---

Kernova is young and has one maintainer today. This page describes how the project is run and how that grows. The authoritative version is [`GOVERNANCE.md`](https://github.com/GodwinAdu/kernova/blob/main/GOVERNANCE.md).

## Roles

| Role | Who | What they do |
|---|---|---|
| Lead maintainer | Godwin Adu ([GodwinAdu](https://github.com/GodwinAdu)), who created Kernova | Sets the direction and architecture, makes the final call when maintainers disagree, appoints maintainers, cuts releases |
| Maintainers | Trusted contributors, each looking after one or more areas | Review and merge pull requests, triage issues, keep CI green |
| Contributors | Anyone with a merged pull request, or who helps with issues, reviews, docs or questions | Credited in the release notes of the release that includes their work |
| Community | Everyone who uses Kernova, reports bugs or helps others | No permission needed: open an issue |

## How changes are made

**Most changes** (bug fixes, docs, tests, small features) go through a pull request from a fork. It merges when CI passes and a maintainer for that area approves. Nobody pushes directly to `main`, maintainers included.

**Significant changes** start as an issue, before any code. A change is significant if it:

- adds a package, or a new concept to the public API,
- breaks existing users (anything that needs a major version),
- changes the Kernova protocol or the object model in `@kernova/types`,
- adds a runtime dependency to `@kernova/core`.

Once agreed, the decision is recorded in [`docs/decisions/`](https://github.com/GodwinAdu/kernova/tree/main/docs/decisions), and the pull request links to it. Maintainers of the affected area decide by consensus; if they can't agree, the lead maintainer decides and explains why on the issue.

## Becoming a maintainer

Maintainers are invited for a track record, not a number of pull requests. Over a few months, that means:

- several substantial, well-tested changes,
- helpful reviews of other people's pull requests,
- help for users in issues,
- good judgment about Kernova's design and its users.

If you'd like to become one, tell the lead maintainer. New maintainers start with triage access, and get merge rights for their area after a trial period.

## Releases

Releases follow [Semantic Versioning](https://semver.org/) and are published from GitHub Actions with npm trusted publishing, so every package carries a provenance attestation. See [Versions and Support](/versions/).
