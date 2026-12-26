import { incidentView } from '../editor/incidents';
import { mapLookup } from '../editor/lookup';
import type { EditorMap } from '../editor/selection';
import { junctionName } from '../editor/why';
import { t } from '../i18n/play';
import { HudIcon } from './icons';
import type { GusLine } from './gus-says';

/** What a bubble shows: a tag in capitals with a dot in its tone, a sentence, what is known, and where to look. */
export interface GusWords {
  tone: 'danger' | 'warn' | 'info';
  tag: string;
  text: string;
  facts: string[];
  /** Where on the map "Show me" goes, in metres; null if there is nowhere to show. */
  at: readonly [number, number] | null;
}

/**
 * The junction whose fixes "What helps?" opens (04-screens.md › Incident;
 * 07-flows.md: pick a fix, preview, build): where the incident happened, or
 * for one on a road, the junction at the end of it nearer the incident.
 * Null where there is none (a road with no junction at either end, a
 * medical call at a building).
 */
export function helpsAt(line: GusLine, map: EditorMap | null): string | null {
  if (!map) return null;
  const network = mapLookup(map).network;
  if (!network) return null;
  if (line.kind === 'empty') return null;
  if (line.kind === 'firstMinute') return network.nodes.has(line.nodeId) ? line.nodeId : null;
  const isJunction = (id: string) => (network.roadsAt.get(id)?.length ?? 0) >= 3;
  for (const { event } of line.incident.events) {
    if (event.nodeId && isJunction(event.nodeId)) return event.nodeId;
  }
  for (const { event } of line.incident.events) {
    const road = event.roadId ? network.roads.get(event.roadId) : undefined;
    if (!road) continue;
    const ends = [road.fromNodeId, road.toNodeId]
      .filter(isJunction)
      .map((id) => {
        const [x, y] = network.nodes.get(id)!.position;
        return { id, d: (x - event.x) ** 2 + (y - event.y) ** 2 };
      })
      .sort((a, b) => a.d - b.d);
    if (ends[0]) return ends[0].id;
  }
  return null;
}

/**
 * Gus's words for a line (06-copy.json `gus.*`, the plain wording): for an
 * incident, an opener for its kind and then why it happened, with what is
 * known of it; for his first-minute pointer, where traffic is backing up;
 * on an empty lot, how to start (with a mouse: the B key).
 */
export function gusWords(
  line: GusLine,
  map: EditorMap | null,
  mouse = typeof matchMedia === 'function' && matchMedia('(hover: hover)').matches,
): GusWords | null {
  if (line.kind === 'empty') {
    return {
      tone: 'info',
      tag: t('empty.title'),
      text: t(mouse ? 'empty.body.mouse' : 'empty.body.touch'),
      facts: [],
      at: null,
    };
  }
  if (line.kind === 'firstMinute') {
    const node = map ? mapLookup(map).network?.nodes.get(line.nodeId) : undefined;
    const place = map
      ? junctionName(map, line.nodeId, t('incident.place.junction'))
      : t('incident.place.junction');
    return {
      tone: 'info',
      tag: place,
      text: t('gus.firstMinute', { place }),
      facts: [],
      at: node ? node.position : null,
    };
  }
  const view = incidentView(line.incident, map);
  if (!view) return null;
  const opener = view.kind === 'near_miss' ? `${t('gus.opener.near_miss')} ` : '';
  return {
    tone: view.kind === 'crash' ? 'danger' : view.kind === 'call' ? 'info' : 'warn',
    tag: view.title,
    text: `${opener}${view.why}`,
    facts: view.facts,
    at: view.at,
  };
}

/**
 * Gus's bubble, beside his button (03-components.md › Gus bubble): what he
 * has to say, "Show me" for the place, and a way to close it. It stays until
 * it is closed, acted on, or he says something else: each has somewhere to
 * go. A screen reader hears the line once from the status beside his button
 * (GusButton), which is always there; the bubble, which steps aside with him
 * and returns, is not a live region, so it never says a line twice.
 */
export function GusBubble({
  line,
  map,
  onShow,
  onHelps,
  onDismiss,
}: {
  line: GusLine;
  map: EditorMap | null;
  /** "Show me": go to the place on the map. */
  onShow: (at: readonly [number, number]) => void;
  /** "What helps?": open that junction's card, with its fixes. Absent: not offered (a run that has ended). */
  onHelps?: (nodeId: string) => void;
  onDismiss: () => void;
}) {
  const words = gusWords(line, map);
  if (!words) return null;
  const { at } = words;
  const helps = onHelps ? helpsAt(line, map) : null;
  return (
    <section
      className="gus-bubble"
      aria-label={t('gus.bubble')}
      data-tone={words.tone}
      data-line={line.kind}
    >
      <p className="gus-tag">
        <i aria-hidden="true" />
        {words.tag}
      </p>
      <p className="gus-text">{words.text}</p>
      {words.facts.length > 0 && (
        <p className="why-tags">
          {words.facts.map((fact) => (
            <span key={fact}>{fact}</span>
          ))}
        </p>
      )}
      {(helps || at) && (
        <p className="gus-actions">
          {helps && (
            <button className="chip" onClick={() => onHelps!(helps)}>
              {t('gus.actions.whatHelps')}
            </button>
          )}
          {at && (
            <button className="chip" onClick={() => onShow(at)}>
              {t('gus.actions.show')}
            </button>
          )}
        </p>
      )}
      <button className="card-close gus-close" aria-label={t('editor.close')} onClick={onDismiss}>
        <HudIcon name="close" />
      </button>
    </section>
  );
}
