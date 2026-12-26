import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { loadPercent, veilAnnouncement, type VeilStep } from './run-view';

/** After this long the veil says it is still working and offers a reload (04-screens.md › Loading). */
const SLOW_MS = 8_000;

/**
 * The loading veil (04-screens.md › States › Loading): the town's name, a bar
 * that moves in steps (roads, then traffic) and a line saying which. No
 * spinner. `later` is a load after the first (a rewind, "Try again", "Start
 * over"): most are over at once, so the veil waits a moment before it shows.
 *
 * What a screen reader is told is kept apart from what changes on screen (see
 * `veilAnnouncement`): the town's name arriving, the bar and the step line
 * are not announced.
 */
export function LoadingVeil({
  town,
  step,
  later,
}: {
  /** The town's name, once known. */
  town: string | null;
  step: VeilStep;
  later: boolean;
}) {
  // The announcement is put into its (empty) live region just after it is on
  // the page, which is when a screen reader takes it as news.
  const [told, setTold] = useState(false);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const first = setTimeout(() => setTold(true), 0);
    const long = setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      clearTimeout(first);
      clearTimeout(long);
    };
  }, []);
  const percent = loadPercent(step);
  const announcement = veilAnnouncement({ later, told, slow });
  return (
    <div className="loading-veil" data-later={later || undefined}>
      <div className="loading-box">
        <strong>{town ? t('loading.title', { town }) : t('loading.titlePlain')}</strong>
        <div
          className="loading-bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-label={t('loading.label')}
        >
          <div style={{ width: `${percent}%` }} />
        </div>
        <span>{t(slow ? 'loading.slow' : `loading.${step}`)}</span>
        {slow && <button onClick={() => window.location.reload()}>{t('loading.reload')}</button>}
      </div>
      <span className="sr-only" role="status">
        {announcement ? t(announcement) : ''}
      </span>
    </div>
  );
}
