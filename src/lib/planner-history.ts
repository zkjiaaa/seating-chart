export const MAX_HISTORY_STEPS = 30;

export interface HistoryState<T> {
  past: T[];
  future: T[];
  lastCoalesceKey: string | null;
  lastCoalesceAt: number;
  version: number;
}

export function createHistoryState<T>(): HistoryState<T> {
  return { past: [], future: [], lastCoalesceKey: null, lastCoalesceAt: 0, version: 0 };
}

export function recordHistory<T>(
  history: HistoryState<T>,
  prevSnapshot: T,
  { coalesceKey, now = Date.now(), windowMs = 1200 }:
    { coalesceKey?: string; now?: number; windowMs?: number } = {}
): HistoryState<T> {
  const merge = coalesceKey && coalesceKey === history.lastCoalesceKey &&
    now - history.lastCoalesceAt <= windowMs;
  return {
    past: merge ? history.past : [...history.past, prevSnapshot].slice(-MAX_HISTORY_STEPS),
    future: [],
    lastCoalesceKey: coalesceKey ?? null,
    lastCoalesceAt: now,
    version: history.version + 1,
  };
}

function step<T>(history: HistoryState<T>, current: T, from: "past" | "future") {
  const stack = history[from];
  if (!stack.length) return null;
  const to = from === "past" ? "future" : "past";
  return {
    next: stack[stack.length - 1],
    history: {
      ...createHistoryState<T>(),
      [from]: stack.slice(0, -1),
      [to]: [...history[to], current],
      version: history.version + 1,
    },
  };
}

export function stepUndo<T>(history: HistoryState<T>, current: T) {
  return step(history, current, "past");
}

export function stepRedo<T>(history: HistoryState<T>, current: T) {
  return step(history, current, "future");
}
