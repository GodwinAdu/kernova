import { describe, expect, it } from 'vitest';
import { shortToolId, toolIdFor } from './tool-names.js';

const tools = [
  { id: '_kernova_built-in-tools_web-search', name: 'Web Search' },
  { id: '_kernova_built-in-tools_math-eval', name: 'Math Eval' },
  { id: 'fw_weather_weather', name: 'weather' },
  { id: 'plugin:lookup', name: 'lookup' },
];

describe('tool names for ctx.useTool', () => {
  it('finds built-in tools by the short names agents list them by', () => {
    expect(toolIdFor(tools, 'web-search')).toBe('_kernova_built-in-tools_web-search');
    expect(toolIdFor(tools, 'math-eval')).toBe('_kernova_built-in-tools_math-eval');
  });
  it('still takes the exact ID and the name the app gave', () => {
    expect(toolIdFor(tools, '_kernova_built-in-tools_web-search')).toBe('_kernova_built-in-tools_web-search');
    expect(toolIdFor(tools, 'Web Search')).toBe('_kernova_built-in-tools_web-search');
    expect(toolIdFor(tools, 'weather')).toBe('fw_weather_weather');
    expect(toolIdFor(tools, 'lookup')).toBe('plugin:lookup');
  });
  it('leaves an unknown name for the kernel to refuse', () => {
    expect(toolIdFor(tools, 'nope')).toBe('nope');
    expect(shortToolId('fw_weather_weather')).toBe('weather');
  });
});
