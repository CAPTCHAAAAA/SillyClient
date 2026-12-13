import type { TavernInstance } from "../types";

type Target = { id: string; url: string; username: string };

export function createRemoteStatusPoll(
  targets: Target[],
  ping: (options: { url: string; instanceId: string }) => Promise<{ online: boolean }>,
  update: (apply: (instances: TavernInstance[]) => TavernInstance[]) => void,
) {
  let pending: Promise<void> | undefined;

  function check() {
    if (pending) return pending;
    if (!targets.length) return Promise.resolve();
    const request = Promise.all(targets.map(async target => {
      try {
        const { online } = await ping({ url: target.url, instanceId: target.id });
        return { target, status: online ? "online" as const : "offline" as const };
      } catch {
        return { target, status: "offline" as const };
      }
    })).then(results => {
      if (pending !== request) return;
      const byId = new Map(results.map(result => [result.target.id, result]));
      update(prev => {
        let changed = false;
        const next = prev.map(instance => {
          if (instance.type !== "remote") return instance;
          const result = byId.get(instance.id);
          if (!result || instance.status === result.status || instance.url !== result.target.url
            || (instance.basicAuth?.username || "") !== result.target.username) return instance;
          changed = true;
          return { ...instance, status: result.status };
        });
        return changed ? next : prev;
      });
    }).finally(() => {
      if (pending === request) pending = undefined;
    });
    pending = request;
    return request;
  }

  // Native pings cannot be aborted; ignore their results after the targets change.
  return { check, invalidate: () => { pending = undefined; } };
}
