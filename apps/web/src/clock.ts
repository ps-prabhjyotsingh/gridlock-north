import { DAY_S } from '@gridlock/contracts';
import { t } from './i18n';

/** The game clock's time of day (C3's `clockS`) on a 12-hour clock: "7:42 AM" (decision 59). */
export function formatClock(clockS: number): string {
  const minutes = Math.floor((((clockS % DAY_S) + DAY_S) % DAY_S) / 60);
  const hour24 = Math.floor(minutes / 60);
  return t('hud.clock.value', {
    hour: hour24 % 12 === 0 ? 12 : hour24 % 12,
    minute: String(minutes % 60).padStart(2, '0'),
    period: t(hour24 < 12 ? 'clock.am' : 'clock.pm'),
  });
}
