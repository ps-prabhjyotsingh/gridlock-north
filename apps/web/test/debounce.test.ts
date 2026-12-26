import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Debounce } from '../src/editor/debounce';
import { QUOTE_DELAY_MS } from '../src/editor/use-roads';

// The Roads hook prices a proposed edit a moment after it last changed: one
// quote for where a drag or a run of presses ends, never one per step, and
// none for an edit that has gone.

describe('a quote asked a moment after the last change', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits the whole delay, and sends only the last of several changes', () => {
    const sent: string[] = [];
    const asking = new Debounce(QUOTE_DELAY_MS);
    asking.schedule(() => sent.push('A'));
    vi.advanceTimersByTime(100);
    asking.schedule(() => sent.push('B'));
    vi.advanceTimersByTime(QUOTE_DELAY_MS - 1);
    expect(sent).toEqual([]);
    expect(asking.waiting).toBe(true);
    vi.advanceTimersByTime(1);
    expect(sent).toEqual(['B']);
    expect(asking.waiting).toBe(false);
    // Nothing more comes later.
    vi.advanceTimersByTime(10 * QUOTE_DELAY_MS);
    expect(sent).toEqual(['B']);
  });

  it('sends nothing for an edit cancelled, built or dropped before the delay is up', () => {
    const sent: string[] = [];
    const asking = new Debounce(QUOTE_DELAY_MS);
    asking.schedule(() => sent.push('A'));
    vi.advanceTimersByTime(QUOTE_DELAY_MS - 1);
    // Cancel, Escape, a build, the run ending, the card closing (unmount): each cancels.
    asking.cancel();
    vi.advanceTimersByTime(10 * QUOTE_DELAY_MS);
    expect(sent).toEqual([]);
    // Cancelling with nothing waiting is harmless.
    asking.cancel();
    expect(asking.waiting).toBe(false);
  });

  it('asks the new worker, not the old one, when the controls change while a quote waits', () => {
    // "Try again" starts a new worker: the hook's effect publishes (cancels)
    // and asks again with the new controls.
    const old: string[] = [];
    const fresh: string[] = [];
    const asking = new Debounce(QUOTE_DELAY_MS);
    asking.schedule(() => old.push('quote-1'));
    vi.advanceTimersByTime(50);
    asking.cancel();
    asking.schedule(() => fresh.push('quote-1'));
    vi.advanceTimersByTime(QUOTE_DELAY_MS);
    expect(old).toEqual([]);
    expect(fresh).toEqual(['quote-1']);
  });

  it('waits 150 ms, as 05-interactions.md says', () => {
    expect(QUOTE_DELAY_MS).toBe(150);
  });
});
