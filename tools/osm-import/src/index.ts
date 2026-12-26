import type { Point, RealMap } from '@gridlock/contracts';
import type { Area } from './areas';
import type { OsmExtract } from './extract';
import { linkLength, linksAt, linksOf, tidyLinks, type Links } from './links';
import { dropEmptyJunctions, networkOf } from './network';
import { outsideZones, type Gateway } from './outside';
import { placesOf } from './places';
import { Report, type Flag } from './report';
import { flagCrossings, flagTraps } from './review';
import { draftRoads } from './roads';
import { spanPoints, streetsOf } from './streets';

export { AREAS, areaById, type Area } from './areas';
export { extractOf, isPlaceRelation, type OsmExtract, type RawElement } from './extract';
export type { Gateway } from './outside';
export { reportMarkdown, type Flag } from './report';

export interface ImportResult {
  /** The neighbourhood, as `maps/<id>.json` keeps it. */
  map: RealMap;
  /** Where its streets leave the map. */
  gateways: Gateway[];
  flags: Flag[];
}

/** A side street the map's edge cuts off after less than this isn't worth a road; busier ones bring traffic. */
const MIN_EDGE_STUB_M = 25;
/** More streets than this cut off from the rest are a neighbourhood: a wider area may join them. */
const MANY_CUT_OFF_M = 500;

export function importArea(extract: OsmExtract, area: Area): ImportResult {
  const report = new Report();
  const { streets, widthM, heightM } = streetsOf(extract, area, report);
  // Controls are placed with every street still there; then the map is tidied.
  const links = linksOf(streets, area.stopSigns ?? [], report);
  dropEdgeStubs(links, report);
  tidyLinks(links, report);
  const leftOut = keepMainNetwork(links, report);
  const drafts = draftRoads(links, report);
  dropEmptyJunctions(drafts);
  const edges = new Set([...drafts.junctions.values()].filter((j) => j.edge).map((j) => j.id));
  const network = networkOf(drafts, extract.relations, { widthM, heightM }, report);
  flagCrossings(network, report);
  flagTraps(network, report);
  const gateways = network.roads.flatMap((road): Gateway[] =>
    [road.fromNodeId, road.toNodeId]
      .filter((id) => edges.has(id))
      .map((nodeId) => ({
        nodeId,
        road,
      })),
  );
  const { zones, parkingLots, scenery } = placesOf(extract, area, network, leftOut, report);
  network.zones = [...zones, ...outsideZones(gateways, zones, network, report)];
  if (parkingLots.length > 0) network.parkingLots = parkingLots;
  return {
    map: {
      version: 1,
      id: area.id,
      name: area.name,
      credit: {
        attribution: extract.attribution,
        licence: extract.licence,
        downloaded: extract.downloaded,
      },
      network,
      scenery,
    },
    gateways,
    flags: report.flags,
  };
}

function dropEdgeStubs(map: Links, report: Report): void {
  map.links = map.links.filter((link) => {
    const edge = [link.from, link.to].find((id) => map.junctions.get(id)!.edge);
    const local = link.spans.every((span) => span.class === 'local');
    if (edge === undefined || !local || linkLength(link) >= MIN_EDGE_STUB_M) return true;
    report.add(
      'note',
      'Stubs left out',
      `${link.spans[0]!.name ?? 'Unnamed road'} leaves the map after ${Math.round(linkLength(link))} m.`,
      { at: map.junctions.get(edge)!.at },
    );
    return false;
  });
}

/** Streets that only join the rest outside the map can't be driven to: they go. Returns their lines. */
function keepMainNetwork(map: Links, report: Report): Point[][] {
  const groupOf = new Map<string, number>();
  const lengths: number[] = [];
  for (const start of map.junctions.keys()) {
    if (groupOf.has(start) || linksAt(map, start) === 0) continue;
    const group = lengths.length;
    lengths.push(0);
    const queue = new Set([start]);
    for (const id of queue) {
      groupOf.set(id, group);
      for (const { from, to } of map.links) {
        if (from === id) queue.add(to);
        if (to === id) queue.add(from);
      }
    }
  }
  for (const link of map.links) lengths[groupOf.get(link.from)!]! += linkLength(link);
  const main = lengths.indexOf(Math.max(...lengths));
  const cutOff = lengths.reduce((sum, length, i) => (i === main ? sum : sum + length), 0);
  if (cutOff > MANY_CUT_OFF_M) {
    report.add(
      'check',
      'Neighbourhoods cut off',
      `${(cutOff / 1000).toFixed(1)} km of streets only join the rest outside the map, so they were left out. A wider area may keep them.`,
    );
  }
  const gone: Point[][] = [];
  map.links = map.links.filter((link) => {
    if (groupOf.get(link.from) === main) return true;
    gone.push(...link.spans.map(spanPoints));
    report.add(
      'note',
      'Streets cut off from the rest',
      `${link.spans[0]!.name ?? 'Unnamed road'}: ${Math.round(linkLength(link))} m.`,
      { at: map.junctions.get(link.from)!.at },
    );
    return false;
  });
  return gone;
}
