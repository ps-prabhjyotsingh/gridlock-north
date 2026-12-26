/**
 * Downloads an area from OpenStreetMap into `data/<id>.osm.json.gz`:
 *
 *   pnpm --filter @gridlock/osm-import download streetsville
 *
 * One request to the OpenStreetMap API for the area, and one for each large
 * outline that reaches past it, such as a river's. It runs only when someone
 * runs it: nothing in the game or its tests calls it. Behind a proxy, set
 * NODE_USE_ENV_PROXY=1.
 */
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { areaById, extractOf, isPlaceRelation, type RawElement } from '../src/index';

async function load(path: string): Promise<RawElement[]> {
  const response = await fetch(`https://api.openstreetmap.org/api/0.6/${path}`, {
    headers: { 'User-Agent': 'osm-import-tool/0.1' },
  });
  if (!response.ok) throw new Error(`OpenStreetMap answered ${response.status} for ${path}`);
  return ((await response.json()) as { elements: RawElement[] }).elements;
}

const area = areaById(process.argv[2]);
const box = [area.west, area.south, area.east, area.north].join(',');
const elements = await load(`map.json?bbox=${box}`);
const ways = new Set(elements.filter((e) => e.type === 'way').map((e) => e.id));
for (const relation of elements.filter(isPlaceRelation)) {
  if (relation.members!.every((m) => m.type !== 'way' || ways.has(m.ref))) continue;
  elements.push(...(await load(`relation/${relation.id}/full.json`)));
}
const extract = extractOf(elements, area, new Date().toISOString().slice(0, 10));
const file = new URL(`../data/${area.id}.osm.json.gz`, import.meta.url);
writeFileSync(file, gzipSync(JSON.stringify(extract), { level: 9 }));
console.log(`${area.name}: ${extract.ways.length} ways, ${extract.nodes.length} nodes`);
