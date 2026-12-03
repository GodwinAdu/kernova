/**
 * Gives the hooks below a KernovaClient. Platform packages wrap this with their own setup:
 * @kernova/expo picks the dev server address and a streaming fetch for you.
 */

import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import type { KernovaClient } from '../client.js';

const KernovaClientContext = createContext<KernovaClient | null>(null);

export interface KernovaClientProviderProps {
  client: KernovaClient;
  children: ReactNode;
}

export function KernovaClientProvider({ client, children }: KernovaClientProviderProps) {
  return <KernovaClientContext.Provider value={client}>{children}</KernovaClientContext.Provider>;
}

/** The KernovaClient from the nearest provider */
export function useKernovaClient(): KernovaClient {
  const client = useContext(KernovaClientContext);
  if (!client) {
    throw new Error('Kernova hooks must be used inside <KernovaProvider> (or <KernovaClientProvider client={...}>)');
  }
  return client;
}
