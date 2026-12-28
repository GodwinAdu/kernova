---
title: What's New in 2.7
description: Kernova Studio works with every running app, shows real data only, and has a page for your users' conversations.
sidebar:
  badge:
    text: New
    variant: tip
---

Kernova 2.7 (released 2026-12-28) repairs Studio, the dashboard for the app running on your computer. It used to stay empty with apps run by `kernova dev`, and some of its pages showed made-up figures. Now it finds your app by itself, and everything on it comes from that app.

To upgrade, see [Upgrading](/versions/upgrading/#from-26-to-27). Every change is in the [Changelog](/versions/changelog/).

## Open Studio with one key

Press `s` in `kernova dev`. Or run it next to your app, in the same folder:

```bash
kernova studio
```

There is nothing to set up. Studio finds the app and its key, opens your browser, and connects again after a restart. If it can't connect, it says why and shows the command that fixes it.

## Try it

1. Open **Agents**, choose an agent, and type a question. The answer appears below it.
2. Open **Events** to see that question: which model answered, how long it took, and the tools it used.
3. Chat with your app, then open **Conversations** to read what was said.

## What people asked, and what they got

The new **Conversations** page lists your app's chats, message by message. Use it to see where an agent misunderstood someone, and improve its instructions.

## Real figures

- **Monitoring** covers the last 24 hours, restarts included: calls, failures, tokens, answer times and estimated cost, for each model.
- **Agents** shows how many requests each one answered or failed.
- **Memory** shows what the agents remember, and about whom.
- The Context and Deploy pages are gone, because nothing real was behind them.

Studio shows what your users wrote, so it's open only to your own computer. See [who can see it](/guides/studio/#who-can-see-it), or read the [full guide](/guides/studio/).

## Also in this release

- **Events for every agent request:** `agent.request.completed` and `agent.request.failed`, with the agent, the time and the tokens.
- **`GET /logs` on your app's agent server** returns the app's activity. It always answered with an empty list.
- **An old Kernova Cloud login keeps working:** if it was saved with the old address, the CLI moves it to the new one.
