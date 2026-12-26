import type { IncidentEvent } from '@gridlock/contracts';
import { formatClock } from '../clock';
import { t, type TranslationKey } from '../i18n/play';
import { goingOn, type Incident, type LoggedEvent } from './incident-log';
import { mapLookup } from './lookup';
import type { EditorMap } from './selection';
import { junctionName, waitClock } from './why';

// What happened on the roads this run, in words: the incident list and its
// "Why did that happen?" (B19, B20, built in B29; 03-components.md › Incident
// list + explainer). The log of the sim's events is incident-log.ts; here
// each incident is named by where it happened and put into plain sentences.

/** A row of the list: one event. */
export interface IncidentRow {
  id: number;
  time: string;
  /** "Crash", "Call", "On scene": the event's kind, as the row's label. */
  kind: string;
  text: string;
}

/** An incident, in words. */
export interface IncidentView {
  id: number;
  /** What began it: a crash, a near-miss, a breakdown, or a call from a building. */
  kind: IncidentEvent['kind'];
  /** Where on the map, in metres: the list's "Show on map" goes there. */
  at: [number, number];
  /** "King St & Main St", "Oak St", "Elmvale General". */
  place: string;
  /** "Crash · King St & Main St · 7:39 AM". */
  title: string;
  /** "A driver ran a red light at King St & Main St." */
  why: string;
  /** "2 lanes blocked", "1 hurt", "1.2 s to spare". */
  facts: string[];
  rows: IncidentRow[];
  /** It is over: its all-clear came, or (a near-miss, a breakdown taken away) it ended by itself. */
  cleared: boolean;
}

/** Where an event happened, by name: its junction, else its road, else its building. */
function placeOf(event: IncidentEvent, map: EditorMap | null): string {
  if (event.nodeId !== undefined) {
    return map
      ? junctionName(map, event.nodeId, t('incident.place.junction'))
      : t('incident.place.junction');
  }
  if (map && event.zoneId !== undefined && event.roadId === undefined) {
    const zone = map.graph.zones.find((item) => item.id === event.zoneId);
    if (zone?.name) return zone.name;
  }
  if (map && event.roadId !== undefined) {
    const name = mapLookup(map).network?.roads.get(event.roadId)?.name;
    if (name) return name;
  }
  return t(event.zoneId !== undefined ? 'incident.place.building' : 'incident.place.road');
}

const roadOf = (event: IncidentEvent, map: EditorMap | null): string =>
  (map && event.roadId !== undefined
    ? mapLookup(map).network?.roads.get(event.roadId)?.name
    : undefined) ?? t('incident.place.road');

const lanesBlocked = (count: number): string =>
  t(count === 1 ? 'incident.fact.lanesBlocked.one' : 'incident.fact.lanesBlocked.many', { count });

/** Causes that happen at a junction: with no junction named, the sentence says "a junction", never a road. */
const AT_JUNCTION: ReadonlySet<IncidentEvent['cause']> = new Set([
  'ran_red_light',
  'ran_stop_sign',
  'blocked_junction',
]);

/** "A driver ran a red light at King St & Main St.": the cause, in the plain wording. */
export function incidentWhy(event: IncidentEvent, map: EditorMap | null): string {
  const place =
    AT_JUNCTION.has(event.cause) && event.nodeId === undefined
      ? t('incident.place.junction')
      : placeOf(event, map);
  // Speeding names the speed and the limit only where the event has both.
  const key =
    event.cause === 'speeding' && (event.speedKmh === undefined || event.limitKmh === undefined)
      ? 'incident.cause.speeding.plain'
      : (`incident.cause.${event.cause}` as TranslationKey);
  return t(key, {
    place,
    road: roadOf(event, map),
    building: place,
    speed: Math.round(event.speedKmh ?? 0),
    limit: Math.round(event.limitKmh ?? 0),
  });
}

/** One event as a row: when, what kind, and what there is to say of it. */
function rowOf(logged: LoggedEvent, place: string): IncidentRow {
  const { event } = logged;
  const responder = event.responder ? t(`incident.responder.${event.responder}`) : '';
  let text: string;
  switch (event.kind) {
    case 'near_miss':
      text = t('incident.fact.spare', { seconds: (event.spareS ?? 0).toFixed(1) });
      break;
    case 'crash':
    case 'breakdown':
      text = [
        ...(event.laneIds?.length ? [lanesBlocked(event.laneIds.length)] : []),
        ...(event.injury ? [t('incident.fact.hurt')] : []),
      ].join(t('editor.subSeparator'));
      break;
    case 'call':
      text = t('incident.row.call', { responder });
      break;
    case 'on_scene':
      text =
        event.responseS === undefined
          ? responder
          : t('incident.row.onScene', { responder, time: waitClock(event.responseS) });
      break;
    case 'cleared':
      text = t('incident.row.cleared', { place });
      break;
  }
  return {
    id: event.id,
    time: formatClock(logged.clockS),
    kind: t(`incident.kind.${event.kind}`),
    text,
  };
}

/** An incident in words, from its events so far. */
export function incidentView(incident: Incident, map: EditorMap | null): IncidentView | null {
  const first = incident.events[0];
  if (!first) return null;
  const { event } = first;
  const place = placeOf(event, map);
  const kind = t(`incident.kind.${event.kind}`);
  const facts: string[] = [];
  // The lanes blocked now: what the latest event that says so lists.
  const blocked = [...incident.events].reverse().find((item) => item.event.laneIds !== undefined);
  const cleared = !goingOn(incident);
  if (!cleared && blocked?.event.laneIds?.length) {
    facts.push(lanesBlocked(blocked.event.laneIds.length));
  }
  if (incident.events.some((item) => item.event.injury)) facts.push(t('incident.fact.hurt'));
  if (event.spareS !== undefined) {
    facts.push(t('incident.fact.spare', { seconds: event.spareS.toFixed(1) }));
  }
  if (event.speedKmh !== undefined && event.limitKmh !== undefined) {
    facts.push(
      t('incident.fact.speed', {
        speed: Math.round(event.speedKmh),
        limit: Math.round(event.limitKmh),
      }),
    );
  }
  return {
    id: incident.id,
    kind: event.kind,
    at: [event.x, event.y],
    place,
    title: t('incident.title', { kind, place, time: formatClock(first.clockS) }),
    why: incidentWhy(event, map),
    facts,
    rows: incident.events.map((item) => rowOf(item, place)),
    cleared,
  };
}

/** The run's incidents in words, the newest first. */
export function incidentViews(log: readonly Incident[], map: EditorMap | null): IncidentView[] {
  return log
    .flatMap((incident) => {
      const view = incidentView(incident, map);
      return view ? [view] : [];
    })
    .reverse();
}
