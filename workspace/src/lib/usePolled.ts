import { useCallback, useEffect, useState } from "react";

// results refresh at most every 5 minutes upstream, so polling faster than this only repaints the same numbers
const POLL_MS = 30_000;

/** Loads on mount and every 30 s. Keeps the last good data when a poll fails. */
export function usePolled<T>(load: () => Promise<T>, key: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);

  const reload = useCallback(async () => {
    try {
      setData(await load());
      setError(null);
    } catch (e) {
      setError(e as Error);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    setData(null);
    reload();
    const t = setInterval(reload, POLL_MS);
    return () => clearInterval(t);
  }, [reload]);

  return { data, error, reload };
}
