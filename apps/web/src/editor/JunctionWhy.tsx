import type { InspectedNode } from '@gridlock/contracts';
import { t } from '../i18n/play';
import { PIN_PATHS, pinKind } from '../rendering/pins';
import type { EditorMap } from './selection';
import { approachRows, junctionWhy } from './why';

/** The pictogram a hint pin has on the map, so the card's box matches the pin that led to it. */
function CauseGlyph({ node }: { node: InspectedNode }) {
  return (
    <svg className="why-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {PIN_PATHS[pinKind(node)].map((line, index) => (
        <polyline key={index} points={line.join(' ')} />
      ))}
    </svg>
  );
}

/**
 * What is happening at a junction now (03-components.md › Corner card,
 * Busy corner, Queue table), from the sim's own answer (an `inspect`, asked
 * again each second while the card is open): how bad it is, how many are
 * waiting (in cars and on foot) and for how long; why, when the sim can name
 * one cause; and, where there is room for it, each road's queue. The fixes
 * are the card's next part.
 */
export function JunctionWhy({
  map,
  node,
  pinned,
}: {
  map: EditorMap;
  node: InspectedNode;
  pinned: boolean;
}) {
  const why = junctionWhy(map, node, pinned);
  const rows = approachRows(map, node);
  const busy = rows.some((row) => row.queued > 0 || row.walkers > 0);
  if (!why.state && why.tags.length === 0 && !why.cause && !why.busy && !busy) return null;
  return (
    <section className="why" aria-label={t('corner.now')}>
      {(why.state || why.tags.length > 0) && (
        <p className="why-tags">
          {why.state && (
            <span className="why-state" data-state={why.state}>
              {t(`corner.tag.${why.state}`)}
            </span>
          )}
          {why.tags.map((tag) => (
            <span key={tag.key}>{t(tag.key, tag.params)}</span>
          ))}
        </p>
      )}
      {why.cause && (
        <div className="why-box" data-kind="cause">
          <CauseGlyph node={node} />
          <div>
            <h3>{t('corner.why')}</h3>
            <p>{t(why.cause.key, why.cause.params)}</p>
          </div>
        </div>
      )}
      {why.busy && (
        <div className="why-box" data-kind="busy">
          <CauseGlyph node={node} />
          <div>
            <h3>{t('corner.busy.title')}</h3>
            <p>{t('corner.busy.body')}</p>
          </div>
        </div>
      )}
      {busy && (
        <table className="queues">
          <caption className="sr-only">{t('corner.queues')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('corner.queues.from')}</th>
              <th scope="col">{t('corner.queues.queued')}</th>
              <th scope="col">{t('corner.queues.wait')}</th>
              <th scope="col">{t('corner.queues.walk')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.roadId}>
                <th scope="row">{row.name}</th>
                <td>
                  <span
                    className="queue-bar"
                    aria-hidden="true"
                    style={{ inlineSize: `${Math.round(row.share * 100)}%` }}
                  />
                  {row.queued}
                </td>
                <td>{row.wait ?? t('corner.queues.none')}</td>
                <td>{row.walkers}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {(why.cause || why.busy) && <p className="run-tip">{t('corner.tip')}</p>}
    </section>
  );
}
