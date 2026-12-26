import type { HintPin, InspectedNode } from '@gridlock/contracts';
import { t, type TranslationKey, type TranslationParams } from '../i18n/play';
import { mapLookup } from './lookup';
import type { EditorMap } from './selection';

// Why a junction is jammed, in the words of the design's corner card
// (03-components.md › Corner card; contract C12's junction causes). Pure, so
// it is tested without a browser.

type Line = { key: TranslationKey; params: TranslationParams };

export interface Why {
  /**
   * How bad it is, for the first tag: jammed where the sim names a cause,
   * slow where it flags the junction without one or cars wait a while there,
   * and nothing to say otherwise.
   */
  state: 'jammed' | 'slow' | null;
  /** "12 waiting", "Up to 45 seconds", "3 waiting to cross": none at a quiet junction. */
  tags: Line[];
  /** The one cause the sim can name, as a sentence; null when it can't. */
  cause: Line | null;
  /** Pinned by the sim with no single cause: a busy corner. */
  busy: boolean;
}

const CLASS_RANK = { arterial: 0, collector: 1, local: 2 } as const;

/** A road's name, or a plain stand-in for one that has none (a road the player drew). */
function roadName(map: EditorMap, roadId: string): string {
  return mapLookup(map).network?.roads.get(roadId)?.name ?? t('corner.road.unnamed');
}

/** A junction's name from its roads' names, or null where none of them has one. */
function namedJunction(map: EditorMap, nodeId: string): string | null {
  const roads = [...(mapLookup(map).network?.roads.values() ?? [])]
    .filter((road) => road.fromNodeId === nodeId || road.toNodeId === nodeId)
    .sort(
      (a, b) =>
        CLASS_RANK[a.class] - CLASS_RANK[b.class] ||
        b.forward.length + b.backward.length - (a.forward.length + a.backward.length),
    );
  const names = [...new Set(roads.flatMap((road) => (road.name ? [road.name] : [])))].slice(0, 2);
  if (names.length === 0) return null;
  return names.length === 1 ? names[0]! : t('corner.junction.two', { a: names[0]!, b: names[1]! });
}

/**
 * A junction's name: the names of its two biggest roads, "King St & Main St"
 * (09-sim-data.md), one name if only one road there has a name, or a plain
 * stand-in (`unnamed`: in a sentence, "the next junction"; a card's title
 * gives its own).
 */
export function junctionName(
  map: EditorMap,
  nodeId: string,
  unnamed: string = t('corner.junction.unnamed'),
): string {
  return namedJunction(map, nodeId) ?? unnamed;
}

const PIN_WORDS = {
  leftTurnStarved: 'pin.cause.left_turn_starved',
  spillback: 'pin.cause.spillback',
  longRed: 'pin.cause.long_red',
} as const;

/**
 * A hint pin in words, for players who can't see or tap the map's own pin:
 * what it says and where, "Long wait for a green light at King St & Main St".
 */
export function pinLabel(map: EditorMap, pin: HintPin): string {
  const what = t(pin.cause ? PIN_WORDS[pin.cause.kind] : 'pin.busy');
  const place = namedJunction(map, pin.nodeId);
  return place ? t('pin.at', { what, place }) : what;
}

const seconds = (value: number): string => t('corner.time', { seconds: Math.round(value) });

/** What the panel says about an inspected junction; `pinned` is whether the sim flags it now. */
export function junctionWhy(map: EditorMap, node: InspectedNode, pinned: boolean): Why {
  const queued = node.approaches.reduce((sum, approach) => sum + approach.queued, 0);
  const longest = Math.max(0, ...node.approaches.map((approach) => approach.averageWaitS ?? 0));
  const tags: Line[] = [];
  if (queued > 0) tags.push({ key: 'corner.tag.waiting', params: { count: queued } });
  if (longest >= 1) tags.push({ key: 'corner.tag.upTo', params: { time: seconds(longest) } });
  const walkers = node.approaches.reduce((sum, approach) => sum + approach.pedestriansWaiting, 0);
  if (walkers > 0) tags.push({ key: 'corner.tag.crossing', params: { count: walkers } });
  const { cause } = node;
  const line = ((): Line | null => {
    switch (cause?.kind) {
      case 'leftTurnStarved':
        return {
          key: 'corner.cause.left_turn_starved',
          params: { road: roadName(map, cause.roadId) },
        };
      case 'spillback':
        return {
          key: 'corner.cause.spillback',
          params: { nextJunction: junctionName(map, cause.fromNodeId) },
        };
      case 'longRed':
        return {
          key: 'corner.cause.long_red',
          params: { road: roadName(map, cause.roadId), time: seconds(cause.waitS) },
        };
      default:
        return null;
    }
  })();
  const state = line ? 'jammed' : pinned || longest >= SLOW_WAIT_S ? 'slow' : null;
  return { state, tags, cause: line, busy: line === null && pinned };
}

/** A wait at the line this long, on any road in, makes a junction "slow". */
const SLOW_WAIT_S = 20;

/** A wait as minutes and seconds, "0:58", for the queue table's narrow column. */
export function waitClock(waitS: number): string {
  const whole = Math.round(waitS);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** One road's traffic arriving at a junction, for the card's queue table. */
export interface ApproachRow {
  roadId: string;
  /** "King St from the west"; a road with no name is "Main road from the west", by its kind. */
  name: string;
  queued: number;
  /** The queue as a share of the longest one here, 0 to 1, for the row's bar. */
  share: number;
  /** "0:58", or null when nobody has passed the line lately. */
  wait: string | null;
  walkers: number;
}

/**
 * The queue table's rows (03-components.md › Queue table): each road traffic
 * arrives on, the longest queue first. A road the map no longer has (an edit
 * since the sim answered) is left out.
 */
export function approachRows(map: EditorMap, node: InspectedNode): ApproachRow[] {
  const lookup = mapLookup(map);
  const here = lookup.nodes.get(node.nodeId);
  const most = Math.max(1, ...node.approaches.map((approach) => approach.queued));
  return node.approaches
    .flatMap((approach) => {
      const road = lookup.network?.roads.get(approach.roadId);
      const far =
        road && lookup.nodes.get(road.fromNodeId === node.nodeId ? road.toNodeId : road.fromNodeId);
      if (!road || !here || !far) return [];
      const dx = far.position[0] - here.position[0];
      const dy = far.position[1] - here.position[1];
      // +y is south (the map's axes).
      const from =
        Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'east' : 'west') : dy >= 0 ? 'south' : 'north';
      return [
        {
          roadId: approach.roadId,
          name: t('corner.approach', {
            road: road.name ?? t(`editor.class.${road.class}`),
            direction: t(`intersections.direction.${from}`),
          }),
          queued: approach.queued,
          share: approach.queued / most,
          wait: approach.averageWaitS === undefined ? null : waitClock(approach.averageWaitS),
          walkers: approach.pedestriansWaiting,
        },
      ];
    })
    .sort((a, b) => b.queued - a.queued || a.name.localeCompare(b.name));
}
