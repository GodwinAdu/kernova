'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** Loads now and every `everyMs`, never two at once; `key` changes start over */
export function usePoll<T>(load: () => Promise<T>, everyMs: number, key = '') {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(load);
  const run = useRef(0);
  useEffect(() => { latest.current = load; });

  const refresh = useCallback(async () => {
    const mine = run.current;
    try {
      const next = await latest.current();
      if (mine !== run.current) return;
      setData(next);
      setError(null);
    } catch (err) {
      if (mine === run.current) setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const loop = async () => {
      if (!document.hidden) await refresh();
      if (!stopped) timer = setTimeout(loop, everyMs);
    };
    void loop();
    return () => { stopped = true; run.current++; clearTimeout(timer); };
  }, [everyMs, key, refresh]);

  return { data, error, refresh };
}
