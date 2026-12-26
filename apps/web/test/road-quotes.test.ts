import { expect, it } from 'vitest';
import { acceptReply, QUOTE_DELAY_MS, refusalTag, type QuoteState } from '../src/editor/use-roads';
import { t } from '../src/i18n/play';
const current: QuoteState = {
  requestId: 'new',
  status: 'quoting',
  edits: [{ op: 'removeRoad', roadId: 'road' }],
};
it('ignores stale quotes', () => {
  expect(acceptReply(current, { type: 'quoted', requestId: 'old', cost: 100 })).toEqual(current);
});
it('matches the quote to its complete batch', () => {
  expect(acceptReply(current, { type: 'quoted', requestId: 'new', cost: -123 })).toEqual({
    ...current,
    status: 'quoted',
    cost: -123,
  });
});
it('retains the batch and translates worker rejections', () => {
  expect(
    acceptReply(current, {
      type: 'editRejected',
      requestId: 'new',
      reason: 'road_too_short',
      editIndex: 1,
    }),
  ).toEqual({ ...current, status: 'rejected', error: 'edit.rejected.road_too_short' });
});
it('ignores stale rejections after a new quote', () => {
  expect(
    acceptReply(current, {
      type: 'editRejected',
      requestId: 'old',
      reason: 'duplicate_id',
      editIndex: 0,
    }),
  ).toEqual(current);
});
it('ignores answers after cancelling', () => {
  expect(acceptReply(null, { type: 'quoted', requestId: 'new', cost: 123 })).toEqual(null);
});
it('keeps where a refused edit breaks the rule, for its tag on the map', () => {
  expect(
    acceptReply(current, {
      type: 'editRejected',
      requestId: 'new',
      reason: 'road_too_short',
      editIndex: 0,
      conflictPoint: [120, 45],
    }),
  ).toEqual({
    ...current,
    status: 'rejected',
    error: 'edit.rejected.road_too_short',
    at: [120, 45],
  });
});
it('a refusal with no place has none, rather than one left from before', () => {
  const placed = acceptReply(current, {
    type: 'editRejected',
    requestId: 'new',
    reason: 'invalid_network',
    editIndex: 0,
    conflictPoint: [1, 2],
  })!;
  // A new proposal starts from a fresh state, so nothing carries over; and a reply without a point adds none.
  const next = acceptReply(
    { requestId: 'next', status: 'quoting', edits: placed.edits },
    { type: 'editRejected', requestId: 'next', reason: 'invalid_lanes', editIndex: 0 },
  )!;
  expect(placed.at).toEqual([1, 2]);
  expect('at' in next).toBe(false);
});
it("names a refusal in a word or two where it has words of its own, else the plain can't build here", () => {
  expect(refusalTag('edit.rejected.road_too_short')).toBe('refused.tag.road_too_short');
  expect(refusalTag('edit.rejected.invalid_network')).toBe('refused.tag.invalid_network');
  expect(refusalTag('edit.rejected.invalid_control')).toBe('refused.tag.invalid_control');
  expect(refusalTag('edit.rejected.invalid_lanes')).toBe('refused.tag');
  expect(refusalTag('roads.error.overlap')).toBe('refused.tag');
  // Every tag is short enough for a pill on a phone's map.
  for (const key of [
    'refused.tag',
    'refused.tag.road_too_short',
    'refused.tag.invalid_network',
    'refused.tag.invalid_control',
  ] as const) {
    expect(t(key).length).toBeLessThanOrEqual(20);
  }
});
it('prices a proposed edit a moment after its last change', () => {
  expect(QUOTE_DELAY_MS).toBe(150);
});
it('ignores the refusal of an edit dropped when the run ended while it was on its way', () => {
  expect(
    acceptReply(null, {
      type: 'editRejected',
      requestId: 'edit-7',
      reason: 'run_ended',
      editIndex: 0,
    }),
  ).toEqual(null);
});
