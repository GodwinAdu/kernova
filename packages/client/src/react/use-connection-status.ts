/**
 * useConnectionStatus: whether the Kernova server can be reached, checked now and every so often.
 *
 *   const { status } = useConnectionStatus(); // 'checking' | 'online' | 'offline'
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useKernovaClient } from './provider.js';

export type ConnectionStatus = 'checking' | 'online' | 'offline';

export interface UseConnectionStatusReturn {
  status: ConnectionStatus;
  /** Why the last check failed */
  error: Error | null;
  lastChecked: Date | null;
  /** Checks again now */
  check: () => Promise<void>;
}

export function useConnectionStatus(options: { intervalMs?: number } = {}): UseConnectionStatusReturn {
  const client = useKernovaClient();
  const intervalMs = options.intervalMs ?? 30_000;
  const [status, setStatus] = useState<ConnectionStatus>('checking');
  const [error, setError] = useState<Error | null>(null);
  const [lastChecked, setLastChecked] = useState<Date | null>(null);
  const mounted = useRef(true);

  const check = useCallback(async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5_000);
    try {
      await client.health({ signal: controller.signal });
      if (!mounted.current) return;
      setStatus('online');
      setError(null);
    } catch (err) {
      if (!mounted.current) return;
      setStatus('offline');
      setError(err as Error);
    } finally {
      clearTimeout(timeout);
      if (mounted.current) setLastChecked(new Date());
    }
  }, [client]);

  useEffect(() => {
    mounted.current = true;
    void check();
    const timer = intervalMs > 0 ? setInterval(() => void check(), intervalMs) : undefined;
    return () => {
      mounted.current = false;
      if (timer) clearInterval(timer);
    };
  }, [check, intervalMs]);

  return { status, error, lastChecked, check };
}
