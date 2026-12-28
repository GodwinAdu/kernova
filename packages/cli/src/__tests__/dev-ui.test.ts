/**
 * `kernova dev` reads the agent server's and Next.js's startup lines into one status line each,
 * and shows the rest of their output as log lines.
 */
import { describe, expect, it } from 'vitest';
import { LineSplitter, agentSummary, appSummary, box, readAgentLine, readAppLine, seconds, stripAnsi, type AgentFacts, type AppFacts } from '../dev-ui.js';

describe('kernova dev output', () => {
  it('splits chunks into whole lines, a partial line waiting for the next chunk', () => {
    const lines = new LineSplitter();
    expect(lines.push('🧠 Kernova Framework Server\r\n  ├─ Agents:  1 disc')).toEqual(['🧠 Kernova Framework Server']);
    expect(lines.push('overed\n')).toEqual(['  ├─ Agents:  1 discovered']);
    expect(lines.push('last')).toEqual([]);
    expect(lines.flush()).toEqual(['last']);
  });

  it("reads the agent server's startup into a summary and hides what the summary says", () => {
    const facts: AgentFacts = {};
    const startup = [
      '[Kernova] Kernel started (kernel_4fc460d1)',
      "[Kernova] No AI keys set: using keyless free models (LLM7, AI Horde) while developing.",
      '[MemoryEngine] Initialized with adapter: sqlite',
      '✓ Memory Engine v2: initialized (adapter: sqlite)',
      '✓ Skills: clear-writing',
      '✓ Rate limiter: 100 requests per 1m',
      '  🧠 Kernova Framework Server',
      '  ├─ Agents:  1 discovered',
      '  ├─ Tools:   1 registered',
      '  ├─ Teams:   0 configured',
      '  └─ Config:  kernova-nextjs v0.1.0',
      '  ✓ Conversation store: sqlite connected',
      '  📡 Routes:',
      '     POST /agents/assistant',
      '     GET  /health',
      '',
    ];
    expect(startup.map(line => readAgentLine(line, facts).kind)).toEqual(startup.map(() => 'hide'));
    expect(readAgentLine('  ⚡ Agent API ready at http://127.0.0.1:4555', facts).kind).toBe('ready');
    expect(facts).toEqual({ keyless: true, memory: 'sqlite', skills: ['clear-writing'], agents: 1, tools: 1, teams: 0, store: 'sqlite' });
    expect(agentSummary(facts)).toBe('1 agent · 1 tool · sqlite memory · skill clear-writing');
  });

  it('leaves out each trigger\'s schedule, but not what a trigger says when it runs', () => {
    const kind = (line: string) => readAgentLine(line, {}).kind;
    expect(kind('  ⏰ Trigger: "digest" → cron: 0 8 * * *')).toBe('hide');
    expect(kind('  ⏰ Trigger: "digest" missed 2 runs while the app was stopped (last at 2026-12-28T08:00:00.000Z)')).toBe('hide');
    expect(kind('  ⏰ Trigger: "digest" missed 1 run while the app was stopped (last at 2026-12-28T08:00:00.000Z): running it now')).toBe('show');
    expect(kind('  ⏰ Trigger "digest" failed: no model')).toBe('show');
  });

  it('shows everything else, and knows a reload and a failed start', () => {
    const facts: AgentFacts = {};
    expect(readAgentLine('[assistant] calling tool search', facts)).toEqual({ kind: 'show' });
    expect(readAgentLine('\x1b[90m12:04:31\x1b[39m \x1b[36m[tsx]\x1b[39m change in ./agents/assistant.ts \x1b[90mRestarting...\x1b[39m', facts))
      .toEqual({ kind: 'reload', text: 'agents/assistant.ts' });
    expect(readAgentLine('Failed to start agent server: port in use', facts).kind).toBe('failed');
  });

  it("reads Next.js's startup lines and shows the rest", () => {
    const facts: AppFacts = {};
    expect(readAppLine('   ▲ Next.js 16.5.3 (Turbopack)', facts).kind).toBe('hide');
    expect(readAppLine('   - Local:         http://localhost:3000', facts).kind).toBe('hide');
    expect(readAppLine('   - Network:       http://192.168.100.10:3000', facts).kind).toBe('hide');
    expect(readAppLine('- Environments: .env.local', facts).kind).toBe('hide');
    expect(readAppLine('   - Experiments (use with caution):', facts).kind).toBe('hide');
    expect(readAppLine('   · proxyTimeout: 120000', facts).kind).toBe('hide');
    expect(readAppLine(' \x1b[32m✓\x1b[39m Ready in 1189ms', facts).kind).toBe('ready');
    expect(readAppLine(' GET /chat 200 in 1.2s', facts).kind).toBe('show');
    expect(facts).toEqual({ next: '16.5.3', bundler: 'Turbopack', network: 'http://192.168.100.10:3000', readyIn: '1189ms' });
    expect(appSummary(facts)).toBe('Next.js 16.5.3 · Turbopack');
    expect(seconds(facts.readyIn!)).toBe('1.2s');
    expect(seconds(2400)).toBe('2.4s');
  });

  it('draws a box as wide as its longest row', () => {
    const lines = box([['App', 'http://localhost:3000'], ['Network', 'http://192.168.100.10:3000']]).map(stripAnsi);
    expect(new Set(lines.map(line => [...line].length)).size).toBe(1);
    expect(lines[1]).toContain('App       http://localhost:3000');
  });
});
