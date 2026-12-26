# OpenStreetMap import

Turns a real neighbourhood into a map the sim runs (the rules are in `docs/design/handoff/10-real-maps.md`). It is a tool we run by hand: the game never calls OpenStreetMap.

```sh
pnpm --filter @gridlock/osm-import download streetsville    # OpenStreetMap → data/streetsville.osm.json.gz
pnpm --filter @gridlock/osm-import import-map streetsville  # data/ → maps/streetsville.json, .report.md, .svg
```

Add a neighbourhood in `src/areas.ts`. After an import, read the report's "To check by hand" list next to the picture (`maps/<id>.svg`, numbered the same way), then run a weekday morning on it:

```sh
pnpm --filter @gridlock/sim probe --network ../../tools/osm-import/maps/streetsville.json
```

The map file is a `RealMap` (contract C16): the road network with its zones and parking lots, which the sim runs, and the scenery, which is only drawn.

## How it works

1. `streets.ts` cuts the ways at the map's edge and at junctions, and joins them end to end between junctions.
2. `links.ts` places lights and stop signs, and merges junctions under 10 m apart.
3. `roads.ts` turns lanes that appear before a junction into turn bays, and splits a street where it changes for good.
4. `network.ts` sets arrows and controls, and builds the result with the sim's own lane-graph builder until everything fits. Junctions with under 10 m of lane between them are merged, because cars collide there.
5. `review.ts` looks for roads that cross without a junction and places cars can't reach or leave.
6. `places.ts` sorts the buildings into kinds, groups them into zones by road and use, counts parking spaces, and cuts the ground and water at the map's edge. Buildings beside a street that was left out are left out too.
7. `outside.ts` puts a zone for the rest of the city where each two-way street leaves the map.

## Estimates to tune

OpenStreetMap has no people, jobs or traffic, so these are round estimates, not data:

- **Homes and jobs** (top of `places.ts`): 3 people a house, 2 a flat, and jobs by floor space and kind of building. Few buildings have a number of floors in the data: without one, an apartment building gets 3 and everything else 1.
- **Traffic from outside** (`CARS_A_DAY` in `outside.ts`): cars a weekday where a street leaves the map, both ways, by class. The size of each outside zone is worked out from it for the default weekday demand at busyness 1.
- **Parking spaces**: the `capacity` tag, else stalls along the lot's aisles, else 28 m² a car.

Nothing is made up without a line in the report. A junction with no sign or lights in the data gets none, unless someone who knows the place adds its stop signs to `stopSigns` in `src/areas.ts`.

## Licence

`data/` and `maps/` hold data © OpenStreetMap contributors, under the [Open Database Licence](https://opendatacommons.org/licenses/odbl/1-0/). Mappers' names and edit times are not kept, nor are addresses, contacts or the names of businesses.
