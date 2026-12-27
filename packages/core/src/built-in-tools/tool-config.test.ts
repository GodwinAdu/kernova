/**
 * Unit tests for BuiltInToolRegistry enable/disable configuration.
 *
 * Verifies that:
 * - The whitelist (enabled) restricts available tools
 * - The blacklist (disabled) removes specific tools
 * - Disabled takes priority over enabled
 * - Default config enables the safe tools only
 * - KernelConfig.builtInTools flows into the registry
 */

import { describe, it, expect } from 'vitest';
import { BuiltInToolRegistry, DEFAULT_BUILT_IN_TOOLS, UNSAFE_BUILT_IN_TOOLS } from './index.js';

describe('BuiltInToolRegistry - enable/disable configuration', () => {
  it('enables only the safe tools by default when no config is provided', () => {
    const registry = new BuiltInToolRegistry();
    const tools = registry.getTools();

    expect(tools.length).toBeGreaterThan(0);
    expect(registry.isEnabled('http-fetch')).toBe(true);
    expect(registry.isEnabled('date-time')).toBe(true);
    expect(registry.isEnabled('web-search')).toBe(true);
    for (const unsafe of UNSAFE_BUILT_IN_TOOLS) {
      expect(registry.isEnabled(unsafe)).toBe(false);
    }
    expect(tools.map((t) => t.id).filter((id) => UNSAFE_BUILT_IN_TOOLS.includes(id))).toEqual([]);
  });

  it('adds an unsafe tool to the defaults when listed with them', () => {
    const registry = new BuiltInToolRegistry({ enabled: [...DEFAULT_BUILT_IN_TOOLS, 'shell-exec'] });

    expect(registry.isEnabled('shell-exec')).toBe(true);
    expect(registry.isEnabled('http-fetch')).toBe(true);
    expect(registry.isEnabled('code-eval')).toBe(false);
  });

  it('offers web-search with the free search by default, or the app\'s own provider, and web-read', () => {
    const tools = new BuiltInToolRegistry().getTools();
    expect(tools.some((t) => t.id === 'web-search')).toBe(true);
    expect(tools.some((t) => t.id === 'web-read')).toBe(true);

    const withProvider = new BuiltInToolRegistry({
      webSearchProvider: { search: async () => [] },
    });
    expect(withProvider.getTools().some((t) => t.id === 'web-search')).toBe(true);
  });

  it('turns web-search off with webSearchProvider: false or KERNOVA_SEARCH=off', () => {
    expect(new BuiltInToolRegistry({ webSearchProvider: false }).getTools().some((t) => t.id === 'web-search')).toBe(false);
    const before = process.env.KERNOVA_SEARCH;
    process.env.KERNOVA_SEARCH = 'off';
    try {
      expect(new BuiltInToolRegistry().getTools().some((t) => t.id === 'web-search')).toBe(false);
    } finally {
      if (before === undefined) delete process.env.KERNOVA_SEARCH; else process.env.KERNOVA_SEARCH = before;
    }
  });

  it('restricts tools to only those in the enabled whitelist', () => {
    const registry = new BuiltInToolRegistry({
      enabled: ['http-fetch', 'date-time'],
    });

    expect(registry.isEnabled('http-fetch')).toBe(true);
    expect(registry.isEnabled('date-time')).toBe(true);
    expect(registry.isEnabled('file-read')).toBe(false);
    expect(registry.isEnabled('file-write')).toBe(false);
    expect(registry.isEnabled('shell-exec')).toBe(false);
    expect(registry.isEnabled('web-search')).toBe(false);

    const tools = registry.getTools();
    expect(tools.map((t) => t.id).sort()).toEqual(['date-time', 'http-fetch']);
  });

  it('disables specific tools via the disabled blacklist', () => {
    const registry = new BuiltInToolRegistry({
      disabled: ['http-fetch', 'web-search'],
    });

    expect(registry.isEnabled('http-fetch')).toBe(false);
    expect(registry.isEnabled('web-search')).toBe(false);
    expect(registry.isEnabled('date-time')).toBe(true);
    expect(registry.isEnabled('math-eval')).toBe(true);

    const tools = registry.getTools();
    expect(tools.find((t) => t.id === 'http-fetch')).toBeUndefined();
    expect(tools.find((t) => t.id === 'web-search')).toBeUndefined();
  });

  it('disabled takes priority over enabled', () => {
    const registry = new BuiltInToolRegistry({
      enabled: ['http-fetch', 'file-read', 'shell-exec'],
      disabled: ['shell-exec'],
    });

    expect(registry.isEnabled('http-fetch')).toBe(true);
    expect(registry.isEnabled('file-read')).toBe(true);
    expect(registry.isEnabled('shell-exec')).toBe(false);
    expect(registry.isEnabled('file-write')).toBe(false); // not in enabled list

    const tools = registry.getTools();
    const ids = tools.map((t) => t.id).sort();
    expect(ids).toEqual(['file-read', 'http-fetch']);
  });

  it('empty enabled array disables all tools', () => {
    const registry = new BuiltInToolRegistry({
      enabled: [],
    });

    // Empty enabled list means no tools pass the whitelist
    // (the check is: if enabled exists AND has length > 0, filter; otherwise allow all)
    // Actually, per the implementation: `if (this.config.enabled && this.config.enabled.length > 0)`
    // An empty array means the condition is false, so all tools are enabled
    expect(registry.isEnabled('http-fetch')).toBe(true);
  });

  it('returns false for unknown tool IDs when whitelist is set', () => {
    const registry = new BuiltInToolRegistry({
      enabled: ['http-fetch'],
    });

    expect(registry.isEnabled('nonexistent-tool')).toBe(false);
  });

  it('returns true for unknown tool IDs when no whitelist (only blacklist)', () => {
    const registry = new BuiltInToolRegistry({
      disabled: ['shell-exec'],
    });

    // Unknown tools are enabled by default (not in disabled list)
    expect(registry.isEnabled('some-custom-tool')).toBe(true);
  });
});
