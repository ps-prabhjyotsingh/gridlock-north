# 10 · Real maps: OpenStreetMap import rules

Proven on Streetsville (data/streetsville.json, v2 export with land-use areas). Reference implementation of the drawing side: `gn-real.js` (design stand-in for the Pixi renderer).

## Coordinates

Game metres, +x east, +y south, origin at the north-west corner: `x = (lon + 79.7215) × 80640.1`, `y = (43.5875 − lat) × 111132` (per-map constants in the export's `notes`). "© OpenStreetMap contributors" stays on screen whenever a real map is shown (bottom-right of the map, 11 pt, on a translucent surface pill).

## Roads

1. **Class** from `gameClass` (arterial / collector / local).
2. **Lanes** from `lanes`, `lanes:forward`, `lanes:backward`. An odd total with no direction tags = one lane each way plus a centre two-way turn lane. Untagged pieces take the lanes of a **same-name neighbour**; the class default applies only when there is none. (Without this, two pieces of Queen St S drew as 4 lanes at Queen & Main.)
3. **Turn lanes** from `turn:lanes:*` (`left`, `right`, `none`/empty = through). Arrows 9 m before the stop bar.
4. **Speed** from `maxspeed`, else 40 / 50 / 60 by class. Living streets keep their tag (30 km/h).
5. **Stitch** pieces split mid-street (same name, same lane layout, no signal at the joint) into one road.
6. **Lane-count change** before a junction (e.g. Queen St S going from 2 to 3 lanes): the joined road gets a **turn bay** for the extra lane, so the sim builds its usual **20 m taper**. The renderer does not taper on its own: it draws lane edges and markings from the simulation's lane geometry, so painted lanes and cars always agree.
7. **Ends**: square at junctions, round only at dead ends. No kerb radius yet.
8. Bridges draw over water and rail. Rail crossing a road at grade draws its rails across the road (scenery only).

## Controls

Load from the data; never apply the auto-control rules to imported junctions.

- `highway=traffic_signals` at a node where streets meet → traffic lights, per-lane bars on every approach.
- `traffic_signals` where a street meets a **service road or parking aisle** (`highway=service`, any `service=`) → traffic lights at that lot's entrance, with the driveway as a junction leg (one lane each way unless tagged). Streetsville has two: the plaza entrances on Queen St S by Kerr St and on Thomas St between Hammond Rd and Joymar Dr. These are common across Mississauga.
- `traffic_signals` on a single street with a signalised crossing (`crossing=traffic_signals`) and **no other road of any kind** at the node → walk signal (later; none in Streetsville).
- **Stop signs:** most are tagged on the approach a few metres before the junction (Streetsville: 28 of 35, with `direction`). Snap each stop node to the **next junction along its street**; `direction=forward|backward` chooses the side (forward = traffic travelling in the way's direction). `stop=minor` nodes on approaches snap the same way, with the side taken from which end of the way they are nearer. `stop=all` on the junction node → all-way stop. Streetsville result: 30 snapped along the street, 5 on the node, none left unplaced.
- `highway=crossing`: `traffic_signals`, `marked`, `uncontrolled` → crosswalk; `unmarked` → nothing drawn.

## Buildings

| Tag | Kind | Roof | Forecourt | Sim |
|---|---|---|---|---|
| house, detached, semidetached_house, bungalow, terrace < 900 m², residential < 350 m² | house | gable along the long axis (min-area bounding box), house palettes | — | homes |
| garage, shed, roof, service | house (h 0.6) | gable | — | none |
| apartments, residential ≥ 350 m² | apartments | flat | — | homes |
| retail, commercial, office, civic, train_station, others | shop | flat, parapet, roof units; > 300 m² only terracotta/slate/ochre/cream | 6 m (9 m within 40 m of an arterial) | jobs |
| industrial, sports_centre | industrial | flat | 6 m | jobs |
| school | school | flat | 6 m | jobs (+ school trips) |
| church | church | gable, slate | 6 m | jobs |
| **yes** inside an OSM land-use area | residential → house (< 350 m²) or apartments; retail / commercial / railway → shop; industrial → industrial; religious → church (> 300 m²) else house | as above | as above | as above |
| **yes** outside any land-use area (or in construction / brownfield) | < 260 m² and > 30 m from an arterial → house; else shop | | | |

Streetsville counts: 785 footprints; 512 classified by their own tag, 181 `yes` by land-use area, 92 `yes` by size/position. 634 homes, 144 job sites, 7 sheds/garages.

**Land-use areas are never drawn** as ground tint. Ground is lawn (`map.lawn`); land use reads from roofs and paved forecourts. Woods, parks, pitches, cemeteries, water and parking are drawn from their own polygons.

## Lots, paths, trees

- Parking polygons fill with `rearLot`; stall lines 2.75 × 5.2 m along both sides of each `parking_aisle` where the stall falls inside a parking polygon; 52% of stalls hold parked cars (seeded).
- Driveways and service roads: 4.2 m in `rearLot`; aisles 6.6 m.
- Footways from 1.2 px/m, 1.2–1.6 m, `sidewalk` colour.
- Street trees every 12 / 16 / 20 m (arterial / collector / local), 1.15 m outside the road edge, skipped within 16 / 9 m of a junction, on driveways, inside buildings or lots, and near crossings.
- Back-garden trees: 60% of houses get 1–3 trees 5.5 m behind the house (away from the nearest road), if the spot is clear.
- Woods: tree texture on a 6.5 m jittered grid inside the polygon (scrub 9 m).

## Zoom behaviour

< 1.2 px/m: footprints flat (dark roof tone), roads at minimum widths, signals as discs, stop signs as dots, traffic as one band per direction. 1.2–1.6: sides, roofs, stalls, footways. ≥ 1.6: kerbs, ridges, roof units, arrows, back-garden trees.
