import { useCallback, useSyncExternalStore } from "react";
import { api } from "../lib/api";
import { isFinal } from "../lib/format";
import type { Order } from "../lib/types";

const orders = new Map<string, Order>();
const listeners = new Map<string, Set<() => void>>();
const timers = new Map<string, number>();
const POLL_MS = 3000;

export function putOrder(order: Order) {
  const known = orders.get(order.id);
  if (known && known.history.length > order.history.length) return;
  orders.set(order.id, order);
  if (isFinal(order.status)) stop(order.id);
  listeners.get(order.id)?.forEach((notify) => notify());
}

export function forgetOrders() {
  [...timers.keys()].forEach(stop);
  orders.clear();
}

function stop(id: string) {
  window.clearInterval(timers.get(id));
  timers.delete(id);
}

function poll(id: string) {
  if (!listeners.has(id) || timers.has(id)) return;
  const known = orders.get(id);
  if (known && isFinal(known.status)) return;
  timers.set(
    id,
    window.setInterval(() => {
      api.order(id).then(putOrder, () => undefined);
    }, POLL_MS),
  );
}

export function useLiveOrder(id: string | null): Order | null {
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!id) return () => undefined;
      const set = listeners.get(id) ?? new Set();
      listeners.set(id, set.add(notify));
      poll(id);
      return () => {
        set.delete(notify);
        if (set.size === 0) {
          listeners.delete(id);
          stop(id);
        }
      };
    },
    [id],
  );
  return useSyncExternalStore(subscribe, () => (id ? (orders.get(id) ?? null) : null));
}
