import { useCallback, useRef } from 'react';
import type { Edit } from '@gridlock/contracts';
import type { SimulationControls } from '../MapCanvas';
import type { EditReply } from './use-roads';

/** What the worker says a batch of edits would cost, or why it can't be built. */
export type Answer = { cost: number } | { refused: string };
export type Ask = (edits: Edit[]) => Promise<Answer>;

/**
 * Prices asked on the side: a card's fix tiles each show what they would
 * cost before one is picked. Separate from the one quote a tool holds for
 * the edit about to be built (use-roads.ts); the request ids start `fix-`.
 */
export function useAsk(controls: SimulationControls | null) {
  const waiting = useRef(new Map<string, (answer: Answer) => void>());
  const count = useRef(0);
  const ask = useCallback<Ask>(
    (edits) =>
      new Promise((resolve) => {
        if (!controls) {
          resolve({ refused: 'no_network' });
          return;
        }
        const requestId = `fix-${++count.current}`;
        waiting.current.set(requestId, resolve);
        controls.send({ type: 'quote', requestId, edits });
      }),
    [controls],
  );
  const onReply = useCallback((message: EditReply) => {
    const resolve = waiting.current.get(message.requestId);
    if (!resolve) return;
    waiting.current.delete(message.requestId);
    if (message.type === 'quoted') resolve({ cost: message.cost });
    else resolve({ refused: message.type === 'editRejected' ? message.reason : 'invalid_network' });
  }, []);
  return { ask, onReply };
}
