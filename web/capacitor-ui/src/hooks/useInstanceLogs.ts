import { useCallback, useRef, useSyncExternalStore } from "react";
import { EMPTY_LOGS, GLOBAL_LOG_KEY, instanceLogs, type LogLine } from "../lib/log-store";

const inactiveSubscribe = () => () => {};
const inactiveSnapshot = () => EMPTY_LOGS;

export function useInstanceLogs(key: string | null | undefined, active: boolean, updatesEnabled = true) {
  const logKey = key || GLOBAL_LOG_KEY;
  const snapshot = useRef<{ key: string; lines: readonly LogLine[] }>({ key: logKey, lines: EMPTY_LOGS });
  // Keep the subscription while offscreen so active instance buffers retain
  // their existing protection from the store's unused-bucket eviction.
  const subscribe = useCallback((listener: () => void) => instanceLogs.subscribe(logKey, () => {
    if (updatesEnabled) listener();
  }), [logKey, updatesEnabled]);
  const getSnapshot = useCallback(() => {
    if (snapshot.current.key !== logKey) snapshot.current = { key: logKey, lines: EMPTY_LOGS };
    if (updatesEnabled) snapshot.current.lines = instanceLogs.getSnapshot(logKey);
    return snapshot.current.lines;
  }, [logKey, updatesEnabled]);
  return useSyncExternalStore(
    active ? subscribe : inactiveSubscribe,
    active ? getSnapshot : inactiveSnapshot,
    inactiveSnapshot,
  );
}
