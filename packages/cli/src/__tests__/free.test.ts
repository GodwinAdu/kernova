import { describe, expect, it } from 'vitest';
import { apiPath, parseFreeArgs, tokenOf } from '../commands/free.js';

describe('kernova free', () => {
  it('listens on this computer by default, port 4141, profile smart', () => {
    expect(parseFreeArgs([], {})).toEqual({ port: 4141, host: '127.0.0.1', profile: 'smart', token: undefined });
    expect(parseFreeArgs(['--port', '8080', '--profile', 'fast'], {})).toMatchObject({ port: 8080, profile: 'fast' });
    expect(parseFreeArgs([], { KERNOVA_FREE_PORT: '5000', KERNOVA_FREE_TOKEN: 's3cret' })).toMatchObject({ port: 5000, token: 's3cret' });
  });

  it('needs a token to listen beyond this computer', () => {
    expect(() => parseFreeArgs(['--host', '0.0.0.0'], {})).toThrow(/--token/);
    expect(parseFreeArgs(['--host', '0.0.0.0', '--token', 't'], {})).toMatchObject({ host: '0.0.0.0', token: 't' });
    expect(() => parseFreeArgs(['--profile', 'huge'], {})).toThrow(/--profile/);
    expect(() => parseFreeArgs(['--port', '99999'], {})).toThrow(/--port/);
  });

  it('reads the token the way each API sends a key', () => {
    expect(tokenOf({ headers: { authorization: 'Bearer abc' }, url: '/' })).toBe('abc');
    expect(tokenOf({ headers: { 'x-api-key': 'abc' }, url: '/' })).toBe('abc');
    expect(tokenOf({ headers: { 'x-goog-api-key': 'abc' }, url: '/' })).toBe('abc');
    expect(tokenOf({ headers: {}, url: '/v1beta/models?key=abc' })).toBe('abc');
    expect(tokenOf({ headers: {}, url: '/' })).toBeUndefined();
  });

  it('serves the model API at the root and under /models', () => {
    expect(apiPath('/v1/messages')).toBe('/v1/messages');
    expect(apiPath('/models/v1/messages')).toBe('/v1/messages');
    expect(apiPath('/api/chat')).toBe('/api/chat');
    expect(apiPath('/models')).toBe('/');
  });
});
