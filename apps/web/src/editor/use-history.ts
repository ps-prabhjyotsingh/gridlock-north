import { useCallback, useRef, useState } from 'react';
import type { FirstKey } from '../i18n';
import type { SimulationControls } from '../MapCanvas';
import { emptyHistory, recorded, redone, undone, type History } from './history';
import type { EditReply } from './use-roads';

/** What the last undo or redo did, for the status line by the buttons. */
export type HistoryNotice =
  // The toast is on the first screen's side, so its words are first-screen strings.
  { kind: 'undo' | 'redo'; cost: number } | { kind: 'error'; error: FirstKey };

/**
 * The status line's words: undo refunds the original cost in full and redo
 * charges it again (decision 62), so undoing a removal, which refunded
 * money, costs that money back.
 */
export function noticeMessage(notice: HistoryNotice): {
  key: FirstKey;
  params?: { amount: string };
} {
  if (notice.kind === 'error') return { key: notice.error };
  const charged = notice.kind === 'undo' ? -notice.cost : notice.cost;
  if (charged === 0) return { key: notice.kind === 'undo' ? 'history.undone' : 'history.redone' };
  const amount = Math.abs(charged).toLocaleString('en-CA');
  const key =
    notice.kind === 'undo'
      ? charged < 0
        ? 'history.undoneRefund'
        : 'history.undoneCost'
      : charged < 0
        ? 'history.redoneRefund'
        : 'history.redoneCost';
  return { key, params: { amount } };
}

/**
 * Undo and redo (B12, decision 62): unlimited, back to the level's start;
 * they work while the sim runs and don't pause it. Edits the tools confirm
 * (request ids `edit-…`) are recorded from their `mapChanged`; undo and redo
 * send their own edits as `undo-…` and `redo-…`.
 */
export function useHistory(controls: SimulationControls | null) {
  const [history, setHistory] = useState<History>(emptyHistory);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<HistoryNotice | null>(null);
  const current = useRef(history);
  const pending = useRef<{ requestId: string; kind: 'undo' | 'redo'; cost: number } | null>(null);
  const request = useRef(0);
  const update = useCallback((next: History) => {
    current.current = next;
    setHistory(next);
  }, []);

  const send = useCallback(
    (kind: 'undo' | 'redo') => {
      const stack = kind === 'undo' ? current.current.done : current.current.undone;
      const change = stack.at(-1);
      if (!controls || !change || pending.current) return false;
      const requestId = `${kind}-${++request.current}`;
      pending.current = { requestId, kind, cost: change.cost };
      setBusy(true);
      controls.send({
        type: 'edit',
        requestId,
        edits: kind === 'undo' ? change.undo : change.redo,
      });
      return true;
    },
    [controls],
  );
  const undo = useCallback(() => send('undo'), [send]);
  const redo = useCallback(() => send('redo'), [send]);

  const onReply = useCallback(
    (message: EditReply) => {
      const waiting = pending.current;
      if (waiting && message.requestId === waiting.requestId) {
        if (message.type === 'mapChanged') {
          update(
            waiting.kind === 'undo'
              ? undone(current.current, message.inverse)
              : redone(current.current, message.inverse),
          );
          setNotice({ kind: waiting.kind, cost: waiting.cost });
        } else if (message.type === 'editRejected') {
          setNotice({ kind: 'error', error: `edit.rejected.${message.reason}` });
        }
        pending.current = null;
        setBusy(false);
        return;
      }
      if (message.type === 'mapChanged' && message.requestId.startsWith('edit-')) {
        update(recorded(current.current, message.inverse, message.cost));
      }
    },
    [update],
  );

  return {
    canUndo: history.done.length > 0 && !busy,
    canRedo: history.undone.length > 0 && !busy,
    undo,
    redo,
    onReply,
    notice,
    clearNotice: useCallback(() => setNotice(null), []),
  };
}
