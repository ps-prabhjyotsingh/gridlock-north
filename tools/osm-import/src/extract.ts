import type { Area } from './areas';

// The part of an OpenStreetMap download the importer reads. Kept in `data/` so
// an import can be repeated and tested without the network. Mappers' names,
// ids and edit times are left out: the game has no use for them.

export type Tags = Readonly<Record<string, string>>;

export interface OsmNode {
  id: number;
  lat: number;
  lon: number;
  tags?: Tags;
}

export interface OsmWay {
  id: number;
  nodes: number[];
  tags: Tags;
}

export interface OsmMember {
  type: 'node' | 'way' | 'relation';
  ref: number;
  role: string;
}

export interface OsmRelation {
  id: number;
  members: OsmMember[];
  tags: Tags;
}

export interface OsmExtract {
  attribution: '© OpenStreetMap contributors';
  licence: 'ODbL-1.0';
  areaId: string;
  /** The day it was downloaded, YYYY-MM-DD. */
  downloaded: string;
  nodes: OsmNode[];
  ways: OsmWay[];
  relations: OsmRelation[];
}

/** An element as the OpenStreetMap API's JSON gives it. */
export interface RawElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  members?: OsmMember[];
  tags?: Tags;
}

/** Streets, by OpenStreetMap's `highway` value, links (ramps and slip lanes) included. */
export const STREET =
  /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|road)(_link)?$/;
/** Driveways, lot aisles and paths. */
const PATH = /^(service|footway|path|cycleway|pedestrian|steps|track)$/;

const WAY_TAGS =
  /^(highway|name|lanes(:.*)?|turn:lanes(:.*)?|oneway|junction|maxspeed|access|motor_vehicle|vehicle|bridge|tunnel|layer|hgv|service|footway|parking:(both|left|right))$/;
const NODE_TAGS =
  /^(highway|stop|direction|crossing|crossing:markings|traffic_signals(:direction)?)$/;
/** What stands and lies between the streets. */
const PLACE_TAGS =
  /^(type|building|building:levels|natural|leisure|landuse|waterway|railway|tunnel|amenity|parking|capacity)$/;
/** Places whose names the game shows; nobody else's name is kept. */
const NAMED = /^(school|hospital|fire_station)$/;

const pick = (tags: Tags | undefined, wanted: RegExp): Tags =>
  Object.fromEntries(
    Object.entries(tags ?? {})
      .filter(([key]) => wanted.test(key))
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

const isPlace = (tags: Tags | undefined): boolean =>
  tags !== undefined &&
  (tags['building'] !== undefined ||
    /^(wood|scrub|water)$/.test(tags['natural'] ?? '') ||
    /^(park|pitch|playground)$/.test(tags['leisure'] ?? '') ||
    tags['landuse'] !== undefined ||
    /^(river|stream)$/.test(tags['waterway'] ?? '') ||
    tags['railway'] === 'rail' ||
    /^(parking|school|hospital|fire_station)$/.test(tags['amenity'] ?? ''));

const placeTags = (tags: Tags): Tags => {
  const kept = pick(tags, PLACE_TAGS);
  const name = tags['name'];
  return name && NAMED.test(tags['amenity'] ?? '') ? { ...kept, name } : kept;
};

/** The multipolygons an extract keeps, whose outlines may need ways the download left out. */
export const isPlaceRelation = (element: RawElement): boolean =>
  element.type === 'relation' && element.tags?.['type'] === 'multipolygon' && isPlace(element.tags);

/** Streets, driveways, paths, buildings and grounds, and turn restrictions, sorted by id. */
export function extractOf(
  elements: readonly RawElement[],
  area: Area,
  downloaded: string,
): OsmExtract {
  const byId = (a: { id: number }, b: { id: number }): number => a.id - b.id;
  const kept = new Map(elements.map((e) => [`${e.type}/${e.id}`, e]));
  const unique = [...kept.values()];
  const relations = unique
    .filter(
      (e) => (e.type === 'relation' && e.tags?.['type'] === 'restriction') || isPlaceRelation(e),
    )
    .map((e): OsmRelation => ({
      id: e.id,
      members: (e.members ?? []).map(({ type, ref, role }) => ({ type, ref, role })),
      tags: isPlaceRelation(e) ? placeTags(e.tags!) : pick(e.tags, /^(type|restriction(:.*)?)$/),
    }))
    .sort(byId);
  const inPlace = new Set(
    relations
      .filter((r) => r.tags['type'] === 'multipolygon')
      .flatMap((r) => r.members.filter((m) => m.type === 'way').map((m) => m.ref)),
  );
  const ways = unique
    .filter((e) => {
      const highway = e.tags?.['highway'] ?? '';
      return (
        e.type === 'way' &&
        (STREET.test(highway) || PATH.test(highway) || isPlace(e.tags) || inPlace.has(e.id))
      );
    })
    .map((e): OsmWay => ({
      id: e.id,
      nodes: e.nodes ?? [],
      tags: e.tags?.['highway'] ? pick(e.tags, WAY_TAGS) : placeTags(e.tags ?? {}),
    }))
    .sort(byId);
  const used = new Set(ways.flatMap((way) => way.nodes));
  const nodes = unique
    .filter((e) => e.type === 'node' && used.has(e.id))
    .map((e): OsmNode => {
      const tags = pick(e.tags, NODE_TAGS);
      const node: OsmNode = { id: e.id, lat: e.lat!, lon: e.lon! };
      if (Object.keys(tags).length > 0) node.tags = tags;
      return node;
    })
    .sort(byId);
  return {
    attribution: '© OpenStreetMap contributors',
    licence: 'ODbL-1.0',
    areaId: area.id,
    downloaded,
    nodes,
    ways,
    relations,
  };
}
