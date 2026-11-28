/**
 * @kernova/client/react — React hooks for Kernova agents. No DOM APIs, so they work in React
 * Native and Expo too (@kernova/expo sets them up for you).
 */

export { KernovaClientProvider, useKernovaClient } from './provider.js';
export type { KernovaClientProviderProps } from './provider.js';
export { useChat } from './use-chat.js';
export type { ChatMessage, UseChatOptions, UseChatReturn } from './use-chat.js';
export { useThreads } from './use-threads.js';
export type { UseThreadsReturn } from './use-threads.js';
export { useConnectionStatus } from './use-connection-status.js';
export type { ConnectionStatus, UseConnectionStatusReturn } from './use-connection-status.js';
