/**
 * <KernovaProvider>: connects an Expo app to its Kernova server.
 *
 *   <KernovaProvider getToken={tokens.get}>
 *     <App />
 *   </KernovaProvider>
 *
 * - Address: `baseUrl`, else EXPO_PUBLIC_KERNOVA_URL, else (in development) your computer's
 *   address as Metro sees it, on port 4555
 * - Streaming: uses `fetch` from 'expo/fetch', which can read a reply as it arrives
 * - Sign-in: `getToken` runs before each request; its token is sent as a Bearer token
 */

import { useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import Constants from 'expo-constants';
import { fetch as expoFetch } from 'expo/fetch';
import { KernovaClient, type FetchLike, type KernovaClientOptions } from '@kernova/client';
import { KernovaClientProvider } from '@kernova/client/react';
import { resolveServerUrl } from './server-url.js';

declare const __DEV__: boolean | undefined;
declare const process: { env: Record<string, string | undefined> } | undefined;

export interface KernovaProviderProps {
  children: ReactNode;
  /** Kernova server address (default: EXPO_PUBLIC_KERNOVA_URL, or your computer in development) */
  baseUrl?: string;
  /** Returns the signed-in user's token; called before every request */
  getToken?: KernovaClientOptions['getToken'];
  /** Extra headers sent with every request */
  headers?: Record<string, string>;
  /** Port of `kernova dev` on your computer (default 4555) */
  devPort?: number;
}

export function KernovaProvider({ children, baseUrl, getToken, headers, devPort }: KernovaProviderProps) {
  // The newest getToken, without making a new client each time the app passes a new function
  const tokenRef = useRef(getToken);
  tokenRef.current = getToken;

  const url = resolveServerUrl({
    baseUrl,
    envUrl: typeof process !== 'undefined' ? process.env.EXPO_PUBLIC_KERNOVA_URL : undefined,
    hostUri: metroHostUri(),
    isDev: typeof __DEV__ !== 'undefined' && __DEV__ === true,
    port: devPort,
  });
  const headersKey = JSON.stringify(headers ?? {});

  const client = useMemo(() => new KernovaClient({
    baseUrl: url,
    fetch: expoFetch as unknown as FetchLike,
    getToken: () => tokenRef.current?.(),
    headers: JSON.parse(headersKey) as Record<string, string>,
  }), [url, headersKey]);

  return <KernovaClientProvider client={client}>{children}</KernovaClientProvider>;
}

/** Metro's host:port, from whichever field this Expo version fills in */
function metroHostUri(): string | undefined {
  const c = Constants as unknown as {
    expoConfig?: { hostUri?: string } | null;
    expoGoConfig?: { debuggerHost?: string } | null;
    manifest2?: { extra?: { expoGo?: { debuggerHost?: string } } } | null;
    manifest?: { debuggerHost?: string; hostUri?: string } | null;
  };
  return c.expoConfig?.hostUri
    ?? c.expoGoConfig?.debuggerHost
    ?? c.manifest2?.extra?.expoGo?.debuggerHost
    ?? c.manifest?.hostUri
    ?? c.manifest?.debuggerHost
    ?? undefined;
}
