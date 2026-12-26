import { DAY_S } from '@gridlock/contracts';
import { expect, it } from 'vitest';
import { formatClock } from '../src/clock';

const at = (hours: number, minutes = 0, seconds = 0) => hours * 3600 + minutes * 60 + seconds;

it('shows the time of day on a 12-hour clock', () => {
  expect(formatClock(at(7, 42))).toBe('7:42 AM');
  expect(formatClock(at(0, 5))).toBe('12:05 AM');
  expect(formatClock(at(11, 59, 59))).toBe('11:59 AM');
  expect(formatClock(at(12))).toBe('12:00 PM');
  expect(formatClock(at(15, 30))).toBe('3:30 PM');
  expect(formatClock(at(23, 9))).toBe('11:09 PM');
});

it('ignores the weekday and rounds down to the minute', () => {
  // Tuesday 8:15:59 (clockS counts from Monday 00:00).
  expect(formatClock(DAY_S + at(8, 15, 59))).toBe('8:15 AM');
  expect(formatClock(6 * DAY_S + at(18))).toBe('6:00 PM');
});
