/**
 * Keeps the signed-in user's token in the phone's secure storage (Keychain on iOS, Keystore on
 * Android) with expo-secure-store. Install it first: npx expo install expo-secure-store
 *
 *   import { secureToken } from '@kernova/expo/secure-token';
 *   const token = secureToken();
 *   await token.set(tokenFromYourLogin);
 *   <KernovaProvider getToken={token.get}>
 */

import * as SecureStore from 'expo-secure-store';

export interface SecureToken {
  get: () => Promise<string | null>;
  set: (token: string) => Promise<void>;
  clear: () => Promise<void>;
}

/** A token kept under `key` in secure storage (default "kernova.token") */
export function secureToken(key = 'kernova.token'): SecureToken {
  return {
    get: () => SecureStore.getItemAsync(key),
    set: token => SecureStore.setItemAsync(key, token),
    clear: () => SecureStore.deleteItemAsync(key),
  };
}
