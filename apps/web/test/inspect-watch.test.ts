import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InspectWatch } from '../src/editor/inspect-watch';

describe('asking the sim about what a panel shows', () => {
  let sent: string[];
  const watchOf = (name: string) =>
    new InspectWatch(() => {
      const id = `${name}-${sent.length}`;
      sent.push(id);
      return id;
    }, 1_000);

  beforeEach(() => {
    vi.useFakeTimers();
    sent = [];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks at once and then each second, and takes each answer once', () => {
    const watch = watchOf('a');
    expect(sent).toEqual([]);
    watch.setVisible(true);
    expect(sent).toEqual(['a-0']);
    vi.advanceTimersByTime(2_500);
    expect(sent).toEqual(['a-0', 'a-1', 'a-2']);
    expect(watch.takes('a-1')).toBe(true);
    expect(watch.takes('a-1')).toBe(false);
    // A slow answer to an earlier question is still this watch's own.
    expect(watch.takes('a-0')).toBe(true);
  });

  it('takes no answer to a question it did not ask', () => {
    const first = watchOf('a');
    const second = watchOf('b');
    first.setVisible(true);
    second.setVisible(true);
    expect(sent).toEqual(['a-0', 'b-1']);
    expect(second.takes('a-0')).toBe(false);
    expect(first.takes('b-1')).toBe(false);
    expect(first.takes('never-asked')).toBe(false);
  });

  it('asks nothing while the page is out of sight, and asks again at once when it is back', () => {
    const watch = watchOf('a');
    watch.setVisible(true);
    watch.setVisible(false);
    vi.advanceTimersByTime(10_000);
    expect(sent).toEqual(['a-0']);
    // What was asked before it went still counts when the answer comes.
    expect(watch.takes('a-0')).toBe(true);
    watch.setVisible(true);
    expect(sent).toEqual(['a-0', 'a-1']);
    // Told twice that it is in view, it does not ask at twice the pace.
    watch.setVisible(true);
    vi.advanceTimersByTime(1_000);
    expect(sent).toEqual(['a-0', 'a-1', 'a-2']);
  });

  it('once stopped, asks no more and drops the answers still on their way', () => {
    const watch = watchOf('a');
    watch.setVisible(true);
    watch.stop();
    vi.advanceTimersByTime(5_000);
    expect(sent).toEqual(['a-0']);
    expect(watch.takes('a-0')).toBe(false);
    watch.setVisible(true);
    expect(sent).toEqual(['a-0']);
  });
});
