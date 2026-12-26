/**
 * Turns `data/<id>.osm.json.gz` into a map the sim runs, with a report of what
 * needs a look:
 *
 *   pnpm --filter @gridlock/osm-import import-map streetsville
 *
 * Writes `maps/<id>.json` (the map), `maps/<id>.report.md` and `maps/<id>.svg`
 * (a picture of it, with a number at each thing to check).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { RealMapSchema } from '@gridlock/contracts';
import { buildLaneGraph } from '@gridlock/sim';
import { areaById, importArea, reportMarkdown, type OsmExtract } from '../src/index';
import { previewSvg } from '../src/preview';

const area = areaById(process.argv[2]);
const read = new URL(`../data/${area.id}.osm.json.gz`, import.meta.url);
const extract = JSON.parse(gunzipSync(readFileSync(read)).toString()) as OsmExtract;
const { map, gateways, flags } = importArea(extract, area);
RealMapSchema.parse(map);
const { nodes, roads, zones, parkingLots = [] } = map.network;
const sum = (list: readonly number[]): number => list.reduce((a, b) => a + b, 0);
const inside = zones.filter((zone) => !zone.outside);
const places = map.scenery.buildings;
const count = (n: number): string => n.toLocaleString('en-CA');
const controls = (kind: string): number => nodes.filter((node) => node.control === kind).length;
const summary = [
  `${map.credit.attribution} (${map.credit.licence}), downloaded ${map.credit.downloaded}`,
  `${roads.length} roads, ${nodes.length} nodes, ${gateways.length} streets that leave the map`,
  `${controls('signal')} lights, ${controls('all_way_stop')} all-way stops, ${controls('stop')} two-way stops, ${controls('roundabout')} roundabouts`,
  `${roads.flatMap((r) => [...r.forward, ...r.backward]).filter((lane) => lane.bayLengthM !== undefined).length} turn bays`,
  `${count(places.length)} buildings: ${[...new Set(places.map((b) => b.kind))]
    .sort()
    .map((kind) => `${count(places.filter((b) => b.kind === kind).length)} ${kind}`)
    .join(', ')}`,
  `${inside.length} zones: about ${count(sum(inside.map((z) => z.population)))} residents and ${count(sum(inside.map((z) => z.jobs)))} jobs`,
  `${parkingLots.length} parking lots, about ${count(sum(parkingLots.map((lot) => lot.capacity)))} spaces`,
];
const out = (suffix: string): URL => new URL(`../maps/${area.id}${suffix}`, import.meta.url);
writeFileSync(out('.json'), `${JSON.stringify(map)}\n`);
writeFileSync(out('.report.md'), reportMarkdown(`${area.name}: import report`, summary, flags));
writeFileSync(out('.svg'), previewSvg(buildLaneGraph(map.network), map.scenery, flags));
console.log(summary.join('\n'));
const checks = flags.filter((flag) => flag.level === 'check').length;
console.log(`${checks} things to check, ${flags.length - checks} notes: maps/${area.id}.report.md`);
