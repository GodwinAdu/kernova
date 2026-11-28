/**
 * @kernova/expo — Kernova for Expo and React Native.
 *
 *   import { KernovaProvider, useChat } from '@kernova/expo';
 *
 * Your agents run on your Kernova server; the app never holds a model API key.
 */

export { KernovaProvider } from './provider.js';
export type { KernovaProviderProps } from './provider.js';
export { resolveServerUrl, KERNOVA_DEV_PORT } from './server-url.js';
export type { ServerUrlInputs } from './server-url.js';

// The hooks and client, so apps need only this package
export {
  useChat,
  useThreads,
  useConnectionStatus,
  useKernovaClient,
  KernovaClientProvider,
} from '@kernova/client/react';
export type {
  ChatMessage,
  UseChatOptions,
  UseChatReturn,
  UseThreadsReturn,
  ConnectionStatus,
  UseConnectionStatusReturn,
} from '@kernova/client/react';
export { KernovaClient, KernovaError, isAbort } from '@kernova/client';
export type { Thread, ThreadMessage, AgentReply, HealthStatus, SendOptions } from '@kernova/client';
