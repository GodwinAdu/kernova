/**
 * Finding the Kernova server from the app: explicit address first, then the developer's
 * computer as Metro sees it, with clear errors where neither works.
 */

import { describe, it, expect } from 'vitest';
import { resolveServerUrl } from './server-url.js';

describe('resolveServerUrl', () => {
  it('uses the address it is given, then EXPO_PUBLIC_KERNOVA_URL', () => {
    expect(resolveServerUrl({ baseUrl: 'https://api.myapp.com/', envUrl: 'https://other', isDev: false })).toBe('https://api.myapp.com');
    expect(resolveServerUrl({ envUrl: ' https://api.myapp.com ', hostUri: '192.168.1.20:8081', isDev: true })).toBe('https://api.myapp.com');
  });

  it("points a phone on the same Wi-Fi at the developer's computer on port 4555", () => {
    expect(resolveServerUrl({ hostUri: '192.168.1.20:8081', isDev: true })).toBe('http://192.168.1.20:4555');
    expect(resolveServerUrl({ hostUri: 'exp://10.0.0.7:8081/--/home', isDev: true, port: 5000 })).toBe('http://10.0.0.7:5000');
    expect(resolveServerUrl({ hostUri: '[fe80::1]:8081', isDev: true })).toBe('http://[fe80::1]:4555');
  });

  it("explains that an Expo tunnel can't reach the computer's Kernova server", () => {
    expect(() => resolveServerUrl({ hostUri: 'abc-anonymous-8081.exp.direct', isDev: true })).toThrow(/tunnel/);
  });

  it('asks for a deployed address in production builds instead of guessing', () => {
    expect(() => resolveServerUrl({ hostUri: '192.168.1.20:8081', isDev: false })).toThrow(/EXPO_PUBLIC_KERNOVA_URL/);
    expect(() => resolveServerUrl({ isDev: true })).toThrow(/baseUrl/);
  });
});
