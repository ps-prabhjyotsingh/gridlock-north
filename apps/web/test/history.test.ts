import type { Edit } from '@gridlock/contracts';
import { expect, it } from 'vitest';
import { emptyHistory, recorded, redone, undone } from '../src/editor/history';
import { noticeMessage } from '../src/editor/use-history';

const remove = (roadId: string): Edit[] => [{ op: 'removeRoad', roadId }];

it('undoes the latest edit first and redoes it with the worker’s answer', () => {
  let history = recorded(emptyHistory, remove('a'), 1000);
  history = recorded(history, remove('b'), 2000);
  expect(history.done.at(-1)?.undo).toEqual(remove('b'));
  history = undone(history, remove('redo-b'));
  expect(history.done.map((change) => change.undo)).toEqual([remove('a')]);
  expect(history.undone).toEqual([{ undo: remove('b'), redo: remove('redo-b'), cost: 2000 }]);
  history = redone(history, remove('undo-b-again'));
  expect(history.undone).toEqual([]);
  expect(history.done.at(-1)).toEqual({
    undo: remove('undo-b-again'),
    redo: remove('redo-b'),
    cost: 2000,
  });
});

it('drops what was undone once a new edit is made', () => {
  let history = recorded(emptyHistory, remove('a'), 1000);
  history = undone(history, remove('redo-a'));
  history = recorded(history, remove('c'), 500);
  expect(history.undone).toEqual([]);
  expect(history.done).toHaveLength(1);
});

it('ignores undo and redo with nothing to undo or redo', () => {
  expect(undone(emptyHistory, remove('x'))).toBe(emptyHistory);
  expect(redone(emptyHistory, remove('x'))).toBe(emptyHistory);
});

it('refunds an edit in full on undo and charges it again on redo (decision 62)', () => {
  expect(noticeMessage({ kind: 'undo', cost: 12000 })).toEqual({
    key: 'history.undoneRefund',
    params: { amount: (12000).toLocaleString('en-CA') },
  });
  expect(noticeMessage({ kind: 'redo', cost: 12000 }).key).toBe('history.redoneCost');
  // Undoing a removal, which refunded money, costs it back.
  expect(noticeMessage({ kind: 'undo', cost: -300 }).key).toBe('history.undoneCost');
  expect(noticeMessage({ kind: 'redo', cost: -300 }).key).toBe('history.redoneRefund');
  expect(noticeMessage({ kind: 'undo', cost: 0 })).toEqual({ key: 'history.undone' });
  expect(noticeMessage({ kind: 'error', error: 'edit.rejected.unknown_id' })).toEqual({
    key: 'edit.rejected.unknown_id',
  });
});
