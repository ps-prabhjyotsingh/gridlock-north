import { t } from '../i18n/play';
import type { IncidentView } from './incidents';

/**
 * The run's incidents, newest first (03-components.md › Incident list +
 * explainer): for each, where and when, why it happened in a plain sentence,
 * what is known of it, a row for each thing that followed (the calls, who
 * came, the all-clear), and a way to see the place on the map.
 */
export function IncidentList({
  views,
  onShow,
}: {
  views: readonly IncidentView[];
  /** "Show on map": bring the incident's place into view. */
  onShow: (view: IncidentView) => void;
}) {
  if (views.length === 0) return <p className="card-note">{t('incident.feed.empty')}</p>;
  return (
    <ol className="incidents">
      {views.map((view) => (
        <li key={view.id} className="incident" data-kind={view.kind}>
          <h3>{view.title}</h3>
          <div className="why-box" data-kind="cause">
            <div>
              <h4>{t('incident.why')}</h4>
              <p>{view.why}</p>
            </div>
          </div>
          {(view.facts.length > 0 || !view.cleared) && (
            <p className="why-tags">
              {!view.cleared && (
                <span className="why-state" data-state="jammed">
                  {t('incident.feed.going')}
                </span>
              )}
              {view.facts.map((fact) => (
                <span key={fact}>{fact}</span>
              ))}
            </p>
          )}
          <ol className="incident-rows">
            {view.rows.map((row) => (
              <li key={row.id}>
                <time>{row.time}</time>
                <strong>{row.kind}</strong>
                <span>{row.text}</span>
              </li>
            ))}
          </ol>
          <button className="card-link" onClick={() => onShow(view)}>
            {t('incident.feed.flyTo')}
          </button>
        </li>
      ))}
    </ol>
  );
}
