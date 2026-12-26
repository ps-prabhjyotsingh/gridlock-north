import type { LaneGraph, Point, RealScenery } from '@gridlock/contracts';
import type { Flag } from './report';

// A plain picture of an imported map, to compare with the real one by eye. A
// tool's output, not the game's look: that is the web app's renderer.

const CONTROL_COLOURS: Record<string, string> = {
  signal: '#1a9850',
  all_way_stop: '#d73027',
  stop: '#fc8d59',
  roundabout: '#4575b4',
};
const AREA_COLOURS: Record<RealScenery['areas'][number]['kind'], string> = {
  park: '#cfe3b8',
  cemetery: '#d3dcc6',
  woods: '#a9c795',
  scrub: '#bdd3a3',
  pitch: '#b5d69a',
  playground: '#e6dcae',
  parking: '#d4d4d0',
  water: '#a5cbe0',
};
const BUILDING_COLOURS: Record<RealScenery['buildings'][number]['kind'], string> = {
  house: '#c98d6b',
  shed: '#b8a99a',
  apartments: '#a8583c',
  shop: '#d9a62e',
  industrial: '#8d7fa8',
  school: '#3f8f8b',
  church: '#5f6b7a',
};
const LINE_STYLES: Record<RealScenery['lines'][number]['kind'], [string, number]> = {
  river: ['#a5cbe0', 12],
  stream: ['#a5cbe0', 3],
  driveway: ['#c4c4bf', 4.2],
  parking_aisle: ['#c4c4bf', 6.6],
  footway: ['#f4f1e8', 1.5],
  rail: ['#4a4a4a', 1.5],
};

const path = (points: readonly Point[]): string =>
  points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');

export function previewSvg(graph: LaneGraph, scenery: RealScenery, flags: readonly Flag[]): string {
  const { minX, minY, maxX, maxY } = graph.bounds;
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${maxX - minX} ${maxY - minY}">`,
    `<rect x="${minX}" y="${minY}" width="100%" height="100%" fill="#e9efe2"/>`,
  ];
  const order = Object.keys(AREA_COLOURS);
  const areas = [...scenery.areas].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  for (const { kind, outline, holes = [] } of areas) {
    const d = [outline, ...holes].map((ring) => `${path(ring)}Z`).join('');
    parts.push(`<path d="${d}" fill="${AREA_COLOURS[kind]}" fill-rule="evenodd"/>`);
  }
  for (const { kind, points } of scenery.lines) {
    const [colour, width] = LINE_STYLES[kind];
    parts.push(
      `<path d="${path(points)}" fill="none" stroke="${colour}" stroke-width="${width}"/>`,
    );
  }
  for (const { kind, outline } of scenery.buildings) {
    parts.push(`<path d="${path(outline)}Z" fill="${BUILDING_COLOURS[kind]}"/>`);
  }
  parts.push('<g fill="none">');
  for (const lane of graph.lanes) {
    const colour =
      lane.kind === 'turn' ? '#7a5fa8' : lane.kind === 'driving' ? '#5b6470' : '#8b939c';
    const width = lane.kind === 'connector' ? 0.6 : lane.widthM * 0.9;
    parts.push(`<path d="${path(lane.points)}" stroke="${colour}" stroke-width="${width}"/>`);
  }
  parts.push('</g>');
  for (const { position, control } of graph.nodes) {
    const colour = CONTROL_COLOURS[control];
    if (!colour) continue;
    parts.push(
      `<circle cx="${position[0]}" cy="${position[1]}" r="6" fill="none" stroke="${colour}" stroke-width="2.5"/>`,
    );
  }
  const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  for (const road of graph.roads) {
    const [x, y] = road.centreline[Math.floor(road.centreline.length / 2)]!;
    parts.push(`<g><title>${escape(road.id)}</title><circle cx="${x}" cy="${y}" r="1"/></g>`);
  }
  flags
    .filter((flag) => flag.level === 'check' && flag.at)
    .forEach(({ at, message, kind }, i) => {
      parts.push(
        `<g><title>${escape(`${kind}: ${message}`)}</title><text x="${at![0] + 7}" y="${at![1] - 5}" font-size="12" font-family="sans-serif" fill="#b2182b">${i + 1}</text></g>`,
      );
    });
  parts.push(
    `<text x="${maxX - 6}" y="${maxY - 6}" text-anchor="end" font-size="14" font-family="sans-serif">© OpenStreetMap contributors</text>`,
    '</svg>',
  );
  return `${parts.join('\n')}\n`;
}
