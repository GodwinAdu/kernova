/**
 * The few Expo APIs this package uses, so it builds without installing Expo in the monorepo.
 * Not shipped: apps get Expo's real types. Keep these in step with Expo's own signatures.
 */

declare module 'expo/fetch' {
  export function fetch(url: string, init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  }): Promise<{
    ok: boolean;
    status: number;
    body: ReadableStream<Uint8Array> | null;
    text(): Promise<string>;
  }>;
}

declare module 'expo-constants' {
  const Constants: Record<string, unknown>;
  export default Constants;
}

declare module 'expo-secure-store' {
  export function getItemAsync(key: string): Promise<string | null>;
  export function setItemAsync(key: string, value: string): Promise<void>;
  export function deleteItemAsync(key: string): Promise<void>;
}
