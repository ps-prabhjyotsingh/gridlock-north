import type { Edit } from '@gridlock/contracts';

/**
 * One edit in the undo history (B12, decision 62). The worker answers every
 * edit with the edits that undo it (`mapChanged.inverse`), so undoing sends
 * `undo`, and the answer to that is what redoing sends, and so on.
 */
export interface Change {
  /** Edits that undo it, while it is done. */
  undo: Edit[];
  /** Edits that redo it, once undone. */
  redo: Edit[];
  /** What it cost when made: undo refunds it in full and redo charges it again. */
  cost: number;
}

/** Changes done, oldest first, and changes undone, most recently undone last. */
export interface History {
  done: Change[];
  undone: Change[];
}

export const emptyHistory: History = { done: [], undone: [] };

/** A new edit applied: it can be undone, and nothing undone can be redone any more. */
export function recorded(history: History, inverse: Edit[], cost: number): History {
  return { done: [...history.done, { undo: inverse, redo: [], cost }], undone: [] };
}

/** The last change was undone; `inverse` (the worker's answer) redoes it. */
export function undone(history: History, inverse: Edit[]): History {
  const change = history.done.at(-1);
  if (!change) return history;
  return {
    done: history.done.slice(0, -1),
    undone: [...history.undone, { ...change, redo: inverse }],
  };
}

/** The last undone change was redone; `inverse` undoes it again. */
export function redone(history: History, inverse: Edit[]): History {
  const change = history.undone.at(-1);
  if (!change) return history;
  return {
    done: [...history.done, { ...change, undo: inverse }],
    undone: history.undone.slice(0, -1),
  };
}
