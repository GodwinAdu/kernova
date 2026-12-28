/**
 * Chat requests: what the model gets (real turns, not a transcript pasted into the message) and
 * what the person waiting sees (the text as it's written, and what the agent is doing).
 */

import type { ToolStep } from '@kernova/core';
import type { DiscoveredTool } from './discover-tools.js';

export type Turn = { role: 'user' | 'assistant'; content: string };

/** Stored messages as turns. Models expect a conversation to start with the user */
export function toTurns(messages: Array<{ role: string; content: unknown }>): Turn[] {
  const turns = messages
    .filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map(m => ({ role: m.role as Turn['role'], content: m.content as string }));
  const first = turns.findIndex(t => t.role === 'user');
  return first === -1 ? [] : turns.slice(first);
}

/** The part of the instructions about what's remembered */
export function memoryNote(lines: string[]): string {
  if (lines.length === 0) return '';
  return `\n\nTHINGS I REMEMBER ABOUT YOU (facts from past conversations — ALWAYS reference these!):\n${lines.map(m => `• ${m}`).join('\n')}\n`;
}

/** What people see while a tool runs: its own `status`, or its name */
export function toolStatus(step: ToolStep, tools: DiscoveredTool[]): string {
  const status = tools.find(t => t.name.replace(/[^a-zA-Z0-9_-]/g, '_') === step.name)?.definition.status;
  try {
    const text = typeof status === 'function' ? status(step.arguments ?? {}) : status;
    if (text) return text;
  } catch { /* the default below */ }
  if (/^skills_(load_skill|read_file)$/.test(step.name)) return 'Reading a guide…';
  if (/web-search$/.test(step.name)) return 'Searching the web…';
  if (/web-read$/.test(step.name)) return 'Reading a page…';
  return `Using ${step.name.replace(/[_-]+/g, ' ')}…`;
}

/** The stream event for a tool step. The arguments and result stay on the server */
export function toolEvent(step: ToolStep, tools: DiscoveredTool[]): Record<string, unknown> {
  return {
    ...(step.state === 'running' && { status: toolStatus(step, tools) }),
    tool: { id: step.id, name: step.name, state: step.state, ...(step.durationMs !== undefined && { durationMs: step.durationMs }) },
  };
}

/** Passes text on without the blank lines some models put before their reply */
export function replyWriter(write: (text: string) => void): { push: (text: string) => void; text: () => string } {
  let sent = '';
  return {
    push: piece => {
      const text = sent ? piece : piece.replace(/^\s+/, '');
      if (!text) return;
      sent += text;
      write(text);
    },
    text: () => sent,
  };
}
