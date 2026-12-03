/**
 * useThreads: the conversations saved on the server, for a history list.
 *
 *   const { threads, refresh, remove } = useThreads();
 */

import { useCallback, useEffect, useState } from 'react';
import type { Thread } from '../client.js';
import { useKernovaClient } from './provider.js';

export interface UseThreadsReturn {
  threads: Thread[];
  isLoading: boolean;
  error: Error | null;
  /** Loads the list again */
  refresh: () => Promise<void>;
  /** Deletes a conversation and removes it from the list */
  remove: (threadId: string) => Promise<void>;
}

export function useThreads(): UseThreadsReturn {
  const client = useKernovaClient();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const refresh = useCallback(async () => {
    setIsLoading(true);
    try {
      setThreads(await client.threads.list());
      setError(null);
    } catch (err) {
      setError(err as Error);
    } finally {
      setIsLoading(false);
    }
  }, [client]);

  const remove = useCallback(async (threadId: string) => {
    await client.threads.delete(threadId);
    setThreads(current => current.filter(t => t.id !== threadId));
  }, [client]);

  useEffect(() => { void refresh(); }, [refresh]);

  return { threads, isLoading, error, refresh, remove };
}
