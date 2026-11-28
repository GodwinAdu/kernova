/**
 * @kernova/client — talk to Kernova agents from any JavaScript app: web, React Native, Expo, Node.
 *
 *   import { KernovaClient } from '@kernova/client';
 *   import { useChat } from '@kernova/client/react';
 */

export { KernovaClient, KernovaError, isAbort } from './client.js';
export type {
  KernovaClientOptions,
  SendOptions,
  AgentReply,
  Thread,
  ThreadMessage,
  HealthStatus,
  FetchLike,
  FetchInit,
  ResponseLike,
} from './client.js';
export { readEventData, parseEventData, createUtf8Decoder } from './sse.js';
export type { ByteStream } from './sse.js';
