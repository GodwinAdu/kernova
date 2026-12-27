---
title: Triggers & Schedules
description: Agents that act without being asked — on a timer, or when something happens.
sidebar:
  order: 11
---

Most agents answer when someone asks. Some work is better done without asking: a report every morning, a reply to every new support email, a look at every failed payment. Kernova runs agents for you in two ways.

| | Starts an agent | Example |
|---|---|---|
| **Schedule** | At set times (a cron expression) | "Summarise yesterday's sales every day at 9:00" |
| **Trigger** | When an [event](/concepts/events/) happens | "When an email arrives at support@, open a ticket" |

Both send the agent an [intent](/concepts/intents/), so a scheduled or triggered run is governed and recorded like any other: it has a budget, permissions and an event trail.

## Schedules

Give an agent a `schedule`:

```typescript
export default defineAgent({
  name: 'Reporter',
  instructions: 'Write short, factual business reports.',
  schedule: [
    { cron: '0 9 * * *', goal: 'Summarise yesterday’s sales' },
    { cron: '0 17 * * 5', goal: 'Write the weekly summary' },
  ],
});
```

`schedule: '0 9 * * *'` on its own runs the agent's described task at that time. Times are checked every minute while the app runs.

### Missed runs

Kernova notes each check in `kernova-data/trigger-schedule.json`. When the app starts again, every scheduled time that passed while it was stopped (up to a week back) is reported: a line in the log and a `scheduler.job.missed` [event](/concepts/events/) with the trigger's name, how many runs were missed and the last missed time. Missed runs aren't made up unless you ask, with `catchUp`:

```typescript
schedule: [
  { cron: '0 9 * * *', goal: 'Summarise yesterday’s sales', catchUp: true },
],
```

With `catchUp: true`, the task runs once at start, however many times were missed, so a report that was due while the server was down still arrives.

## Triggers

A trigger names an event and sends a goal to an agent when it happens. Put one in `triggers/`:

```typescript
// triggers/on-new-message.ts
export default defineTrigger({
  name: 'on-new-message',
  event: 'channel.message.received',   // patterns work too: 'channel.message.*'
  agent: 'support',
  goal: 'Read the new message and open a ticket for it',
  priority: 'high',
  cooldown: 5000,                       // at most once every 5 seconds
  when: () => process.env.SUPPORT_AUTOMATION !== 'off',
});
```

`event` can also be a time: a cron expression (`'0 9 * * *'`) or an interval (`'schedule.5m'`). A cron trigger takes `catchUp` too.

### Filters

`filter` picks which events start a run, by the event's data. Every key must match; a list means any of its values; a key can be a path:

```typescript
export default defineTrigger({
  name: 'whatsapp-support',
  event: 'channel.message.received',
  filter: { channelType: 'whatsapp' },            // only WhatsApp messages
  agent: 'support',
  goal: 'Answer the new WhatsApp message',
});

// filter: { severity: ['error', 'critical'] }     any of these
// filter: { 'sender.id': 'user_42' }              a value inside the data
```

An event that doesn't match is ignored and doesn't start the cooldown. Filters apply to event triggers only.

- **`cooldown`** stops a burst of events from starting a burst of runs. A trigger also doesn't fire again while its last run is still going, so it can't set itself off.
- **`when`** is checked each time the trigger would fire. Return `false` to skip that run (outside working hours, or while a setting is off); skipped runs cost nothing.
- **`enabled: false`** switches a trigger off.

Triggers can also be written on the agent itself (`triggers: [{ event, goal, filter }]`), next to its schedule.

## Kept in check

Work nobody is watching needs limits:

- **Give scheduled and triggered agents a [budget](/concepts/budgets/).** It caps what they can spend each month.
- **Use [free models](/concepts/free-models/) for routine runs.** A daily summary on `free:fast` costs nothing.
- **Use a [workflow](/concepts/workflows/) when a run needs a person's approval.** The run waits for them, even across restarts.

## Next

- [Scheduler, Task Queue & Triggers](/guides/scheduler-queue-triggers/): the scheduler, the task queue with retries, and the trigger engine in full.
- [Channels](/guides/channels/): email, Slack, WhatsApp and the other sources of events.
