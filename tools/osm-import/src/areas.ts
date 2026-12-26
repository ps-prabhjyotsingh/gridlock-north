/** A real neighbourhood to import: its id names the files in `data/` and `maps/`. */
export interface Area {
  id: string;
  name: string;
  /** Degrees. */
  south: number;
  west: number;
  north: number;
  east: number;
  /** Signs that are there but missing from OpenStreetMap, checked by someone who knows the place. */
  stopSigns?: readonly StopSign[];
}

/** A stop sign for the traffic arriving at a junction on one of its streets. */
export interface StopSign {
  /** The junction's OpenStreetMap node. */
  node: number;
  street: string;
}

export const AREAS: readonly Area[] = [
  // The first real neighbourhood (chosen November 9-11, 2026).
  {
    id: 'streetsville',
    name: 'Streetsville, Mississauga',
    south: 43.5748,
    west: -79.7215,
    north: 43.5875,
    east: -79.7041,
    // Side streets that stop at Queen St S (confirmed December 23, 2026).
    stopSigns: [
      { node: 319069552, street: 'James Street' },
      { node: 1348213426, street: 'Caroline Street' },
      { node: 319203862, street: 'Princess Street' },
      { node: 319071459, street: 'Church Street' },
    ],
  },
];

export function areaById(id: string | undefined): Area {
  const area = AREAS.find((a) => a.id === id);
  if (!area) {
    throw new Error(
      `Unknown area "${id ?? ''}". Known areas: ${AREAS.map((a) => a.id).join(', ')}`,
    );
  }
  return area;
}
