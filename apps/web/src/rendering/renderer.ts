import {
  AgentFlag,
  LaneCongestion,
  LaneSignal,
  type Bounds,
  type FrameEvent,
  type HintPin,
  type LaneGraph,
  type Point,
  type SimSpeed,
} from '@gridlock/contracts';
import { Application, Container, Graphics, Sprite, type Texture } from 'pixi.js';
import { agentKind, agentState, agentTint, EmoteSelection, SpottedAgents } from './agent-style';
import { emoteTextures } from './agent-textures';
import {
  DETAIL_STATES,
  LAMPS,
  lampFor,
  vehicleArt,
  vehicleGrow,
  type VehicleArt,
} from './vehicle-art';
import type { Agent } from './frames';
import { mapTokens } from '../theme/map-tokens';
import { tokens } from '../theme/tokens';
import {
  bindCamera,
  clampCamera,
  clampScale,
  fitCamera,
  startingCamera,
  boundsChanged,
  resizeCamera,
  revealCamera,
  zoomAt,
  type Viewport,
  type Camera,
} from './camera';
import {
  decodeFrame,
  interpolateHeading,
  interpolationAlpha,
  lerp,
  pickBeforeMap,
  type TimedFrame,
} from './frames';
import { arrowPaths, centreMarking, laneMovements, signalApproaches } from './map';
import { clearOfRoads, offPaving, streetTrees, zoneScenery, type Scenery } from './scenery';
import {
  barCorners,
  octagon,
  roundaboutIslands,
  signalBars,
  signalHeads,
  signalMarks,
  stopSigns,
  type Island,
  type SignalBar,
  type SignalHead,
  type SignalMark,
  type StopSign,
} from './controls';
import {
  coreOutline,
  dashes,
  junctionShapes,
  offsetLine,
  roadShape,
  stopBars,
  crosswalks,
  type JunctionShape,
  type RoadShape,
} from './roads';
import {
  bandWidth,
  CONGESTION_STEPS,
  congestionStep,
  directionBands,
  farBand,
  STOPPED_STEP,
  worstStep,
  type DirectionBand,
} from './congestion';
import { flowMarks, flowPattern, NEUTRAL_STEP } from './flow';
import {
  PIN_GLYPH_SHARE,
  PIN_LIFT_POINTS,
  PIN_PATHS,
  pinColor,
  pinKind,
  pinMarkColor,
} from './pins';
import { size } from '../theme/design-tokens';
import { hitTest, selectionPoints, type EditorMap, type Selection } from '../editor/selection';
import { mapLookup } from '../editor/lookup';
import type { RoadPreview, Stroke } from '../editor/roads';

/** A vehicle sprite, centred on its car, in `layer`. */
function newSprite(layer: Container, texture: Texture | null | undefined): Sprite {
  const sprite = new Sprite(texture ?? undefined);
  sprite.anchor.set(0.5);
  layer.addChild(sprite);
  return sprite;
}

/** Put one of a car's sprites where the car is. */
function pose(sprite: Sprite, x: number, y: number, rotation: number, grow: number, fade: number) {
  sprite.position.set(x, y);
  sprite.rotation = rotation;
  sprite.scale.set(grow);
  sprite.alpha = fade;
}

export class MapRenderer {
  private readonly world = new Container();
  private readonly map = new Graphics();
  /** Lane paint, over the paving. */
  private readonly paint = new Graphics();
  /** The roads' shapes, from the lanes the sim built (roads.ts), worked out when a map arrives. */
  private shapes: {
    roads: RoadShape[];
    junctions: JunctionShape[];
    bars: [Point, Point][];
    /** Zebra crossings' stripes, each a quadrilateral. */
    crosswalks: Point[][];
    /** The lines between lanes, already cut into dashes. */
    dividers: Point[][];
    arrows: Point[][];
  } | null = null;
  /** The zoom the paving and the paint were last drawn for (0: not yet). */
  private pavedScale = 0;
  private paintedScale = 0;
  private readonly congestion = new Graphics();
  /** Each lane's congestion step as last seen (-1: no traffic), and whether the drawing lags it. */
  private congestionSteps = new Int8Array(0);
  private congestionStale = true;
  private congestionDrawnAt = Number.NEGATIVE_INFINITY;
  private congestionScale = 1;
  /** Traffic colours on (the "Traffic" switch): off, the flow arrows are plain. */
  private coloured = true;
  /** Lanes (by index) with their own arrows painted at their end, which flow arrows keep clear of. */
  private arrowed = new Uint8Array(0);
  /** How far back from a lane's end its painted arrows reach, and a little more. */
  private readonly arrowGap =
    mapTokens.map.arrowStopGap + mapTokens.map.arrowLength + mapTokens.map.flow.endGap;
  /** Each road's directions, for the bands far out (congestion.ts). */
  private directions: DirectionBand[] = [];
  private readonly vehicles = new Container();
  /** The town between the streets, and the trees along them: over the roads' edges, under the cars. */
  private readonly sceneryLayer = new Graphics();
  private scenery: Scenery | null = null;
  /** The town as laid out for the map's zones, before roads clear their way through it. */
  private townBase: { zones: string; scenery: Scenery } | null = null;
  /** The zoom the scenery was last drawn for (0: not yet). */
  private sceneryScale = 0;
  /** The lights' bars across the lanes: on the road, under the cars. */
  private readonly bars = new Graphics();
  /** Stop signs and, far out, one mark for each junction: over the cars. */
  private readonly marks = new Graphics();
  /** Where the junctions' controls go (controls.ts), worked out when a map arrives. */
  /** Roundabouts' islands, drawn with the paint. */
  private islands: Island[] = [];
  private controls: {
    bars: SignalBar[];
    heads: SignalHead[];
    signs: StopSign[];
    marks: SignalMark[];
    /** The turning paths whose signal state is on show: a change in any of them is a redraw. */
    watched: number[];
  } | null = null;
  /** Each lane's signal state as last seen (a frame's `laneSignals`). */
  private signalStates = new Uint8Array(0);
  /** The zoom the controls were last drawn for (0: not yet). */
  private controlsScale = 0;
  private readonly highlight = new Graphics();
  private readonly ghost = new Graphics();
  /** Hint pins (C12): the junctions the sim flags, drawn over everything else on the map. */
  private readonly pins = new Graphics();
  private hintPins: readonly HintPin[] = [];
  private roadPreview: RoadPreview | null = null;
  roadDrawing = false;
  private editorMap: EditorMap | null = null;
  private selection: Selection | null = null;
  laneSelection = false;
  /**
   * A tap on a car or a walker picks it, before the junction or road under
   * it (05-interactions.md): off while a tool is in hand, when taps are for
   * the tool.
   */
  agentSelection = false;
  onAgent?: (agent: { id: number; kind: number }) => void;
  /** The car or walker a card is open for: a ring follows it. */
  followed: number | null = null;
  private readonly followRing = new Graphics();
  /** Each vehicle's tinted body; its details and its lamps go in layers above, in step with it. */
  private readonly sprites = new Map<number, Sprite>();
  private readonly vehicleDetails = new Container();
  private readonly vehicleLamps = new Container();
  private readonly detailSprites = new Map<number, Sprite>();
  private readonly lampSprites = new Map<number, Sprite>();
  private readonly art: VehicleArt;
  /** The player prefers reduced motion: indicators and hazards stay on rather than blink. */
  private readonly steady =
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly bubbleTextures: Texture[];
  private readonly bubbles: Sprite[] = [];
  private readonly spotted = new SpottedAgents();
  private readonly emotes = new EmoteSelection();
  private agents: Agent[] = [];
  private frameTime = 0;
  private readonly unbind: () => void;
  private bounds: Bounds | null = null;
  private camera: Camera = { x: 0, y: 0, scale: 1 };
  private previous: TimedFrame | null = null;
  private latest: TimedFrame | null = null;
  private speed: SimSpeed = 1;
  private viewport: Viewport;

  constructor(
    private readonly app: Application,
    private readonly bench = false,
    private readonly onDraw?: (now: number) => void,
    private readonly onSelect?: (selection: Selection | null) => void,
    private readonly onStroke?: (stroke: Stroke | null, finished: boolean) => void,
    private readonly onMore?: (item: Selection | null, at: { x: number; y: number }) => void,
    private readonly onHover?: (
      item: Selection | null,
      at: { x: number; y: number } | null,
    ) => void,
  ) {
    this.viewport = { width: app.screen.width, height: app.screen.height };
    app.stage.addChild(this.world);
    this.world.addChild(
      this.map,
      this.paint,
      this.sceneryLayer,
      this.bars,
      this.congestion,
      this.vehicles,
      this.vehicleDetails,
      this.vehicleLamps,
      this.marks,
      this.highlight,
      this.followRing,
      this.ghost,
      this.pins,
    );
    this.art = vehicleArt(app);
    this.bubbleTextures = emoteTextures(app);
    for (let i = 0; i < mapTokens.agents.emoteCap; i++) {
      const bubble = new Sprite(this.bubbleTextures[1]);
      bubble.anchor.set(0.5, 1);
      bubble.visible = false;
      app.stage.addChild(bubble);
      this.bubbles.push(bubble);
    }
    this.unbind = bindCamera(
      app.canvas,
      () => this.camera,
      (camera) => {
        if (!this.bench) this.setCamera(camera);
      },
      (scale) => (this.bounds ? clampScale(scale, this.bounds, app.screen) : scale),
      (point) => {
        if (this.bench || !this.editorMap) return;
        this.app.canvas.focus();
        const tap: [number, number] = [
          (point.x - this.camera.x) / this.camera.scale,
          (point.y - this.camera.y) / this.camera.scale,
        ];
        const selected = hitTest(this.editorMap, tap, this.camera.scale, this.laneSelection);
        if (this.agentSelection) {
          // One screen point, in the map's metres; half a touch target is 22 points at any zoom.
          const point = 1 / this.camera.scale;
          const nodes = mapLookup(this.editorMap).nodes;
          const picked = pickBeforeMap(tap, {
            agents: this.agents,
            reach: (tokens.editor.touchTargetPoints / 2) * point,
            pins: this.hintPins.flatMap((pin) => {
              const node = nodes.get(pin.nodeId);
              const at = node && [node.position[0], node.position[1] - PIN_LIFT_POINTS * point];
              return at ? [{ nodeId: pin.nodeId, at: at as [number, number] }] : [];
            }),
            pinRadius: (size.pin / 2) * point,
            junction: selected?.kind === 'node' ? (nodes.get(selected.id)?.position ?? null) : null,
          });
          if (picked && 'pin' in picked) {
            this.onSelect?.({ kind: 'node', id: picked.pin, tap });
            return;
          }
          if (picked) {
            this.onAgent?.({ id: picked.agent.id, kind: agentKind(picked.agent.kind) });
            return;
          }
        }
        this.onSelect?.(selected ? { ...selected, tap } : null);
      },
      {
        enabled: () => this.roadDrawing && !this.bench && !!this.editorMap?.network,
        draw: (start, end, finished) => {
          this.app.canvas.focus();
          this.onStroke?.(
            {
              start: [
                (start.x - this.camera.x) / this.camera.scale,
                (start.y - this.camera.y) / this.camera.scale,
              ],
              end: [
                (end.x - this.camera.x) / this.camera.scale,
                (end.y - this.camera.y) / this.camera.scale,
              ],
              tolerance: tokens.editor.touchTargetPoints / 2 / this.camera.scale,
            },
            finished,
          );
        },
        cancel: () => this.onStroke?.(null, false),
      },
      {
        more: (point) => {
          if (this.bench || !this.editorMap) return;
          this.onMore?.(this.itemAt(point), point);
        },
        hover: (point) => {
          if (this.bench || !this.editorMap) return;
          this.onHover?.(point ? this.itemAt(point) : null, point);
        },
      },
    );
    app.ticker.add(this.draw);
  }

  /** The road or junction under a screen point, for more options and tooltips (B15). */
  private itemAt(point: { x: number; y: number }): Selection | null {
    const tap: [number, number] = [
      (point.x - this.camera.x) / this.camera.scale,
      (point.y - this.camera.y) / this.camera.scale,
    ];
    const item = this.editorMap && hitTest(this.editorMap, tap, this.camera.scale, false);
    return item ? { ...item, tap } : null;
  }

  /** Pan by `dx`, `dy` screen points (the arrow keys, B15). */
  pan(dx: number, dy: number): void {
    if (this.bench) return;
    this.setCamera({ ...this.camera, x: this.camera.x + dx, y: this.camera.y + dy });
  }

  /** Move the map, if it must be moved, so a map point shows in the part of the view `clear` leaves. */
  reveal(point: readonly [number, number], clear: { top: number; bottom: number }): void {
    if (this.bench) return;
    const moved = revealCamera(this.camera, point, this.app.screen, clear);
    if (moved !== this.camera) this.setCamera(moved);
  }

  /** Zoom by `factor` about the middle of the view (the + and − keys), within the map's limits. */
  zoom(factor: number): void {
    if (this.bench) return;
    const view = this.app.screen;
    const wanted = this.camera.scale * factor;
    const scale = this.bounds ? clampScale(wanted, this.bounds, view) : wanted;
    this.setCamera(zoomAt(this.camera, { x: view.width / 2, y: view.height / 2 }, scale));
  }

  ready(graph: LaneGraph, network?: EditorMap['network'], newRun = true): void {
    if (newRun) this.spotted.reset();
    this.agents = [];
    for (const bubble of this.bubbles) bubble.visible = false;
    this.editorMap = { graph, network };
    mapLookup(this.editorMap);
    // After a `ready` nothing is pinned until the worker says so (C12); an
    // edit keeps the pins, on the map as it now is.
    if (newRun) this.hintPins = [];
    this.drawPins();
    this.previous = this.latest = null;
    // No ring stays from the run before: the draw loop redraws it only once a frame is in.
    this.followRing.clear();
    for (const layer of [this.sprites, this.detailSprites, this.lampSprites]) {
      for (const sprite of layer.values()) sprite.destroy();
      layer.clear();
    }
    this.congestion.clear();
    this.congestionSteps = new Int8Array(graph.lanes.length).fill(-1);
    this.congestionStale = true;
    const resetCamera = boundsChanged(this.bounds, graph.bounds);
    this.bounds = graph.bounds;
    // The roads' shapes, from the lanes the sim built: worked out once here,
    // drawn below and again whenever the zoom calls for another drawing.
    const lanes = new Map(graph.lanes.map((lane) => [lane.id, lane]));
    const roads = graph.roads.flatMap((road) => {
      const spine = centreMarking(road, lanes);
      const shape = roadShape(road, lanes, spine.length >= 2 ? spine : road.centreline);
      return shape ? [shape] : [];
    });
    const [dash, gap] = mapTokens.map.laneDash;
    const editable = mapLookup(this.editorMap).network?.roads;
    // The lanes whose own arrows are painted where they end (drawPaint): road lanes on roads that can be edited.
    this.arrowed = Uint8Array.from(graph.lanes, (lane) =>
      lane.kind !== 'connector' && lane.roadId !== undefined && editable?.has(lane.roadId) ? 1 : 0,
    );
    this.shapes = {
      roads,
      junctions: junctionShapes(graph),
      bars: stopBars(graph),
      // Placed for the zoom when the paint is drawn (drawPaint).
      crosswalks: [],
      dividers: roads.flatMap((road) => road.dividers.flatMap((line) => dashes(line, dash, gap))),
      arrows: graph.roads.flatMap((road) =>
        editable?.has(road.id)
          ? road.laneIds.flatMap((id) => {
              const lane = lanes.get(id);
              return lane ? arrowPaths(lane.points, laneMovements(lane, lanes)) : [];
            })
          : [],
      ),
    };
    this.pavedScale = this.paintedScale = 0;
    this.directions = directionBands(graph, (road) => {
      const spine = centreMarking(road, lanes);
      return spine.length >= 2 ? spine : road.centreline;
    });
    // What stands between the streets, and the trees along them: less whatever
    // a road would run over, so a road built through a block has a way through it.
    const strips = roads.flatMap((road) => road.lanes);
    const middles = this.shapes.junctions.map((junction) => junction.outline);
    // The town is laid out once for a map's zones, facing the streets it
    // opened with: an edit only clears what a road now runs over, so the
    // buildings that stay don't move (a new road can't turn a block round).
    const zonesKey = JSON.stringify(graph.zones);
    if (this.townBase?.zones !== zonesKey) {
      this.townBase = {
        zones: zonesKey,
        scenery: zoneScenery(
          graph.zones,
          roads.map((road) => road.spine),
        ),
      };
    }
    const town = clearOfRoads(this.townBase.scenery, strips, middles, mapTokens.map.sidewalk);
    town.trees.push(...offPaving(streetTrees(roads), strips, middles));
    this.scenery = town;
    this.sceneryScale = 0;
    // The junctions' controls: where they go, and which lanes' signal states they show.
    const signalled = signalBars(graph, mapTokens.map.signalBarGap);
    const farMarks = signalMarks(graph, signalApproaches(graph));
    const heads = signalHeads(graph);
    this.islands = roundaboutIslands(graph, mapTokens.map.islandClearance);
    this.controls = {
      bars: signalled,
      heads,
      signs: stopSigns(graph),
      marks: farMarks,
      watched: [
        ...new Set([
          ...signalled.map((bar) => bar.connector),
          ...heads.map((head) => head.connector),
          ...farMarks.flatMap((mark) => mark.arms.map((arm) => arm.connector)),
        ]),
      ],
    };
    // The lanes are numbered anew: nothing is known of their lights until the next frame.
    this.signalStates = new Uint8Array(0);
    this.controlsScale = 0;
    if (resetCamera) {
      this.viewport = { width: this.app.screen.width, height: this.app.screen.height };
      this.setCamera(
        this.bench
          ? fitCamera(graph.bounds, this.viewport)
          : startingCamera(graph.bounds, this.viewport),
      );
    }
    this.drawPaving();
    this.drawPaint();
    this.drawScenery();
    this.drawControls();
    this.drawSelection();
  }

  /**
   * The town between the streets (scenery.ts): lawns, lots and driveways,
   * then every building from the far side of the map to the near, then the
   * trees. More of it shows the closer the map is: far out, roofs as flat
   * shapes; from `farBelow`, walls, awnings and trees; from `detailFrom`,
   * ridges, parapets, roof units, stall lines, fences and parked cars. Drawn
   * again only when the zoom crosses one of those lines.
   */
  private drawScenery(): void {
    const scenery = this.scenery;
    if (!scenery) return;
    const scale = this.camera.scale;
    const m = mapTokens.map;
    const tier = (at: number) => (at < m.farBelow ? 0 : at < m.detailFrom ? 1 : 2);
    const level = tier(scale);
    if (this.sceneryScale > 0 && tier(this.sceneryScale) === level) return;
    this.sceneryScale = scale;
    const g = this.sceneryLayer;
    g.clear();
    const path = (points: readonly Point[]) => {
      g.moveTo(...points[0]!);
      for (const point of points.slice(1)) g.lineTo(...point);
    };
    // (The ground between the streets, lawns and lots, is under the roads: drawPaving.)
    if (level === 2) {
      for (const car of scenery.cars) {
        g.poly(car.outline.flat()).fill({ color: car.color, alpha: mapTokens.agents.parkedAlpha });
      }
    }
    for (const building of scenery.buildings) {
      if (level > 0) g.poly(building.wall.flat()).fill(building.wallColor);
      g.poly(building.roof.flat()).fill(building.roofColor);
      if (level === 0) continue;
      if (building.slope && building.slopeColor) {
        g.poly(building.slope.flat()).fill(building.slopeColor);
      }
      if (building.awning && building.awningColor) {
        g.poly(building.awning.flat()).fill(building.awningColor);
      }
      if (level < 2) continue;
      if (building.ridge) {
        path(building.ridge);
        g.stroke({ color: mapTokens.color.roofRidge, width: m.ridgeWidth, alpha: m.ridgeAlpha });
      }
      if (building.parapet && building.parapetColor) {
        g.poly(building.parapet.flat()).stroke({
          color: building.parapetColor,
          width: m.parapetWidth,
          join: 'miter',
        });
      }
      if (building.seams?.length && building.seamColor) {
        for (const seam of building.seams) path(seam);
        g.stroke({ color: building.seamColor, width: m.parapetWidth, cap: 'butt' });
      }
      for (const unit of building.units ?? []) g.poly(unit.flat()).fill(mapTokens.color.roofUnit);
      if (building.cross && building.crossColor) {
        for (const bar of building.cross) g.poly(bar.flat()).fill(building.crossColor);
      }
    }
    if (level === 0) return;
    // A tree: its shaded side showing past the crown, and a lighter patch where the sun is.
    for (const tree of scenery.trees) {
      g.circle(tree.at[0] + tree.radius * 0.18, tree.at[1] + tree.radius * 0.22, tree.radius).fill(
        mapTokens.color.treeDark,
      );
    }
    for (const tree of scenery.trees) {
      g.circle(...tree.at, tree.radius).fill(mapTokens.color.tree);
    }
    if (level === 2) {
      for (const tree of scenery.trees) {
        g.circle(
          tree.at[0] - tree.radius * 0.28,
          tree.at[1] - tree.radius * 0.3,
          tree.radius * 0.45,
        ).fill(mapTokens.color.treeLight);
      }
    }
  }

  /**
   * The junctions' controls (B28; 06-three-zooms). From `farBelow` points to
   * a metre up: at lights, a bar of colour across each lane just past its
   * stop line, a piece for each move the lane allows; beside each road that
   * has to stop, a red octagon on the driver's right. Further out, one mark a
   * junction: a dark disc with a dot for each road arriving at lights, in
   * that road's colour; an octagon for an all-way stop, and a smaller one on
   * each road that stops at a two-way stop. Sizes have least widths on
   * screen, so this is drawn again after a real zoom, and whenever a light
   * changes (`force`).
   */
  private drawControls(force = false): void {
    const graph = this.editorMap?.graph;
    const controls = this.controls;
    if (!graph || !controls) return;
    const scale = this.camera.scale;
    const m = mapTokens.map;
    const far = scale < m.farBelow;
    const drawn = this.controlsScale;
    if (!force && drawn > 0) {
      const zoomed = scale / drawn;
      if (drawn < m.farBelow === far && zoomed < 1.25 && zoomed > 0.8) return;
    }
    this.controlsScale = scale;
    this.bars.clear();
    this.marks.clear();
    const lit = (connector: number): string | null => {
      const state = this.signalStates[connector] ?? LaneSignal.none;
      return state === LaneSignal.green
        ? mapTokens.color.signalGreen
        : state === LaneSignal.amber
          ? mapTokens.color.signalAmber
          : state === LaneSignal.red
            ? mapTokens.color.signalRed
            : null;
    };
    const white = mapTokens.color.laneMarking;
    const ink = mapTokens.color.stopSignRing;
    const ring = m.stopSignRingPoints / scale;
    // A red octagon with a white border inside an ink ring, so it shows on a
    // pale sidewalk; at an all-way stop, a white tab under it.
    const sign = (at: Point, radius: number, allWay = false) => {
      if (allWay) {
        const width = radius * m.allWayTab.width;
        const height = radius * m.allWayTab.height;
        this.marks
          .rect(at[0] - width / 2, at[1] + radius * 0.85, width, height + radius * 0.15)
          .fill(white)
          .stroke({ color: ink, width: ring });
      }
      this.marks.poly(octagon(at, radius + ring).flat()).fill(ink);
      this.marks
        .poly(octagon(at, radius).flat())
        .fill(mapTokens.color.stopSign)
        .stroke({ color: white, width: radius * m.stopSignBorder, join: 'miter' });
    };
    if (!far) {
      const depth = Math.max(m.signalBar, m.signalBarMinPoints / scale);
      // Just past the stop bar, so the white line and the colour both show.
      const start = Math.max(m.stopBarWidth, m.stopBarMinPoints / scale) / 2;
      for (const bar of controls.bars) {
        const color = lit(bar.connector);
        if (color) this.bars.poly(barCorners(bar, start, depth).flat()).fill(color);
      }
      const radius = Math.max(m.stopSign, m.stopSignMinPoints / scale);
      for (const stop of controls.signs) {
        const out = m.stopSignOffset + radius;
        sign(
          [stop.kerb[0] + stop.across[0] * out, stop.kerb[1] + stop.across[1] * out],
          radius,
          stop.allWay,
        );
      }
      // Signal heads: a dark housing along the road, three lamps in a row,
      // red furthest from the junction and green nearest, the lit one in colour.
      const across = Math.max(m.signalHead.across, m.signalHead.minAcrossPoints / scale);
      const along = Math.max(m.signalHead.along, m.signalHead.minAlongPoints / scale);
      const lamp = Math.min(across, along / 3) * 0.36;
      for (const head of controls.heads) {
        const out = m.stopSignOffset + across / 2;
        const centre: Point = [
          head.kerb[0] + head.across[0] * out,
          head.kerb[1] + head.across[1] * out,
        ];
        const at = (forward: number, side: number): Point => [
          centre[0] + head.along[0] * forward + head.across[0] * side,
          centre[1] + head.along[1] * forward + head.across[1] * side,
        ];
        this.marks
          .poly(
            [
              at(-along / 2, -across / 2),
              at(along / 2, -across / 2),
              at(along / 2, across / 2),
              at(-along / 2, across / 2),
            ].flat(),
          )
          .fill(mapTokens.color.signalDisc);
        const state = this.signalStates[head.connector] ?? LaneSignal.none;
        const lamps = [
          [LaneSignal.red, mapTokens.color.signalRed],
          [LaneSignal.amber, mapTokens.color.signalAmber],
          [LaneSignal.green, mapTokens.color.signalGreen],
        ] as const;
        lamps.forEach(([which, color], i) => {
          this.marks
            .circle(...at(((i - 1) * along) / 3, 0), lamp)
            .fill(state === which ? color : mapTokens.color.signalLampOff);
        });
      }
      return;
    }
    const disc = m.farSignalPoints / 2 / scale;
    for (const mark of controls.marks) {
      this.marks.circle(...mark.at, disc).fill(mapTokens.color.signalDisc);
      for (const arm of mark.arms) {
        const color = lit(arm.connector);
        if (!color) continue;
        this.marks
          .circle(
            mark.at[0] + arm.toward[0] * disc * m.farSignalDotReach,
            mark.at[1] + arm.toward[1] * disc * m.farSignalDotReach,
            disc * m.farSignalDot,
          )
          .fill(color);
      }
    }
    const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
    const allWay = new Set<string>();
    for (const stop of controls.signs) {
      if (!stop.allWay) {
        sign(stop.kerb, m.farStopPoints / 2 / scale);
        continue;
      }
      // One octagon for the whole junction.
      const node = nodes.get(stop.nodeId);
      if (!node || allWay.has(stop.nodeId)) continue;
      allWay.add(stop.nodeId);
      sign(node.position, m.farAllWayPoints / 2 / scale);
    }
  }

  /**
   * The ground, and the roads' paving on it (B28). From `farBelow` points to
   * a metre up: a sidewalk beside every road, a kerb line from `kerbFrom`,
   * and each class of road in its own grey, the lanes' own strips over a core
   * (roads.ts), ending square against each junction's paved middle. Further
   * out, a road is one line, never thinner than its class's least width on
   * screen. Drawn again only when the zoom changes what there is to draw.
   */
  private drawPaving(): void {
    const graph = this.editorMap?.graph;
    const shapes = this.shapes;
    if (!graph || !shapes) return;
    const scale = this.camera.scale;
    const { farBelow, kerbFrom, minRoadPoints, sidewalk, kerb, kerbMinPoints } = mapTokens.map;
    const tier = (at: number) => (at < farBelow ? 0 : at < kerbFrom ? 1 : 2);
    const far = tier(scale) === 0;
    const drawn = this.pavedScale;
    // Far out the least widths are in points, so they follow the zoom; nearer in, everything is in metres.
    const same = far ? scale / drawn < 1.25 && scale / drawn > 0.8 : true;
    if (drawn > 0 && tier(drawn) === tier(scale) && same) return;
    this.pavedScale = scale;
    const g = this.map;
    g.clear();
    const { minX, minY, maxX, maxY } = graph.bounds;
    // The ground is one colour: what a block is for shows in what stands on it
    // (drawScenery), and as a tint only in the Zones tool (01-tokens.md).
    g.rect(minX, minY, maxX - minX, maxY - minY).fill(mapTokens.color.ground);
    const path = (points: readonly Point[]) => {
      g.moveTo(...points[0]!);
      for (const point of points.slice(1)) g.lineTo(...point);
    };
    // The town's ground (lawns, lots, forecourts, and from `kerbFrom` the
    // lines on them) goes under the roads: a road through a block cuts
    // through its lawn or its lot, as it would.
    for (const patch of this.scenery?.patches ?? []) g.poly(patch.outline.flat()).fill(patch.color);
    if (tier(scale) === 2) {
      for (const line of this.scenery?.lines ?? []) {
        path(line.points);
        g.stroke({ color: line.color, width: line.width, cap: 'butt', join: 'miter' });
      }
    }
    // Small roads first, so a bigger road's grey is on top where they meet.
    const classes = ['local', 'collector', 'arterial'] as const;
    const grey = {
      local: mapTokens.color.roadLocal,
      collector: mapTokens.color.roadCollector,
      arterial: mapTokens.color.roadArterial,
    };
    if (far) {
      for (const klass of classes) {
        const color = grey[klass];
        for (const road of shapes.roads) {
          if (road.class !== klass) continue;
          path(road.spine);
          g.stroke({
            color,
            width: Math.max(road.left + road.right, minRoadPoints[klass] / scale),
            cap: 'round',
            join: 'round',
          });
        }
        for (const junction of shapes.junctions) {
          if (junction.class !== klass) continue;
          if (junction.outline.length >= 3) g.poly(junction.outline.flat()).fill(color);
        }
      }
      return;
    }
    /** Everything paved, `grow` metres wider all round: the sidewalk and the kerb are the paving, grown. */
    const pave = (grow: number, colorOf: (klass: (typeof classes)[number]) => string) => {
      for (const klass of classes) {
        const color = colorOf(klass);
        for (const road of shapes.roads) {
          if (road.class !== klass) continue;
          g.poly(coreOutline(road, grow).flat()).fill(color);
          for (const lane of road.lanes) {
            path(lane.points);
            g.stroke({ color, width: lane.width + 2 * grow, cap: 'butt', join: 'round' });
          }
        }
        for (const junction of shapes.junctions) {
          if (junction.class !== klass) continue;
          if (junction.outline.length >= 3) {
            g.poly(junction.outline.flat()).fill(color);
            if (grow > 0) {
              // Round joins: a dead end's outline is a sliver, and a mitre there spikes out past the cap.
              g.poly(junction.outline.flat()).stroke({ color, width: 2 * grow, join: 'round' });
            }
          }
          if (junction.cap) {
            g.circle(...junction.cap.at, junction.cap.radius + grow).fill(color);
          }
        }
      }
    };
    pave(sidewalk, () => mapTokens.color.sidewalk);
    if (tier(scale) === 2) pave(Math.max(kerb, kerbMinPoints / scale), () => mapTokens.color.kerb);
    pave(0, (klass) => grey[klass]);
  }

  /**
   * Lane paint, over the paving: two lines between a road's directions,
   * dashes between lanes going the same way (a turn bay's edge runs as long
   * as the bay), a bar where cars stop, and the lanes' arrows. Paint has a
   * least width on screen, so it is drawn again after a real zoom; far out
   * there is none.
   */
  private drawPaint(): void {
    const graph = this.editorMap?.graph;
    const shapes = this.shapes;
    if (!graph || !shapes) return;
    const scale = this.camera.scale;
    const tokensMap = mapTokens.map;
    const far = scale < tokensMap.farBelow;
    const drawn = this.paintedScale;
    if (drawn > 0) {
      const wasFar = drawn < tokensMap.farBelow;
      const arrows = (at: number) => at >= tokensMap.arrowFrom;
      const zoomed = scale / drawn;
      const same = far || (zoomed < 1.25 && zoomed > 0.8 && arrows(drawn) === arrows(scale));
      if (wasFar === far && same) return;
    }
    this.paintedScale = scale;
    const g = this.paint;
    g.clear();
    const color = mapTokens.color.laneMarking;
    const path = (points: readonly Point[]) => {
      g.moveTo(...points[0]!);
      for (const point of points.slice(1)) g.lineTo(...point);
    };
    // Roundabouts' planted islands, inside a kerb, at every zoom.
    for (const island of this.islands) {
      g.circle(...island.at, island.radius)
        .fill(mapTokens.color.island)
        .stroke({
          color: mapTokens.color.islandKerb,
          width: Math.max(tokensMap.islandKerb, tokensMap.islandKerbMinPoints / scale),
        });
    }
    if (!far) {
      const width = Math.max(tokensMap.markingWidth, tokensMap.markingMinPoints / scale);
      // The two centre lines: the gap between them stays, however wide the paint.
      const aside = (tokensMap.centreGap + width) / 2;
      for (const road of shapes.roads) {
        if (!road.centre) continue;
        path(offsetLine(road.centre, -aside));
        path(offsetLine(road.centre, aside));
      }
      g.stroke({ color: mapTokens.color.centreLine, width, cap: 'butt', join: 'round' });
      for (const dash of shapes.dividers) path(dash);
      g.stroke({ color, width, cap: 'butt', join: 'round' });
      // Zebra crossings past the stop bars, in the lane paint; at lights, past
      // the signal's coloured bar too, which is deeper the further out the zoom
      // (Codex, !128: it covered the stripes). Placed again with each drawing.
      const signalStart = Math.max(tokensMap.stopBarWidth, tokensMap.stopBarMinPoints / scale) / 2;
      const signalDepth = Math.max(tokensMap.signalBar, tokensMap.signalBarMinPoints / scale);
      shapes.crosswalks = crosswalks(
        graph,
        {
          depth: tokensMap.crosswalkDepth,
          stripe: tokensMap.crosswalkStripe,
          gap: tokensMap.crosswalkGap,
          setback: tokensMap.crosswalkSetback,
        },
        signalStart + signalDepth + tokensMap.crosswalkGap,
      );
      for (const stripe of shapes.crosswalks) g.poly(stripe.flat()).fill(color);
      for (const [from, to] of shapes.bars) path([from, to]);
      g.stroke({
        color,
        width: Math.max(tokensMap.stopBarWidth, tokensMap.stopBarMinPoints / scale),
        cap: 'butt',
      });
      if (scale >= tokensMap.arrowFrom) {
        for (const arrow of shapes.arrows) path(arrow);
        g.stroke({
          color,
          width: Math.max(tokensMap.arrowStroke, tokensMap.arrowMinPoints / scale),
          cap: 'round',
          join: 'round',
        });
      }
    }
  }

  select(selection: Selection | null): void {
    this.selection = selection;
    this.drawSelection();
  }

  getMap(): EditorMap | null {
    return this.editorMap;
  }

  /**
   * Show the whole map (smoke tests aim at map points, so they need them on
   * screen), within the part of the canvas that `clear` leaves: below the
   * chips and above the play bar and tray, which float over it.
   */
  fit(clear = { top: 0, bottom: 0 }): void {
    if (!this.bounds) return;
    const camera = fitCamera(this.bounds, {
      width: this.app.screen.width,
      height: Math.max(1, this.app.screen.height - clear.top - clear.bottom),
    });
    this.setCamera({ ...camera, y: camera.y + clear.top });
  }

  /**
   * Put map point (x, y) in the middle of the part of the canvas `clear`
   * leaves, at the zoom the map has (for smoke tests that draw at a place a
   * card would otherwise cover).
   */
  show(x: number, y: number, clear = { top: 0, bottom: 0 }): void {
    const { width, height } = this.app.screen;
    this.setCamera({
      ...this.camera,
      x: width / 2 - x * this.camera.scale,
      y: (clear.top + height - clear.bottom) / 2 - y * this.camera.scale,
    });
  }

  /** A car or walker on the map now: its kind and where it is, in map metres; null once it has gone. */
  agent(id: number): { kind: number; x: number; y: number } | null {
    const found = this.latest?.agents.get(id);
    return found ? { kind: agentKind(found.kind), x: found.x, y: found.y } : null;
  }

  /** How much stands between the streets now: buildings, parked cars and trees (for smoke tests). */
  sceneryCounts(): { buildings: number; cars: number; trees: number } {
    return {
      buildings: this.scenery?.buildings.length ?? 0,
      cars: this.scenery?.cars.length ?? 0,
      trees: this.scenery?.trees.length ?? 0,
    };
  }

  /** Every car and walker on the map, where each is on the canvas (for smoke tests). */
  agentPoints(): { id: number; kind: number; speed: number; x: number; y: number }[] {
    return this.agents.map((agent) => ({
      id: agent.id,
      kind: agentKind(agent.kind),
      speed: agent.speed,
      ...this.screenPoint(agent.x, agent.y),
    }));
  }

  /** Where map point (x, y) appears, in CSS pixels from the canvas's top-left corner. */
  screenPoint(x: number, y: number): { x: number; y: number } {
    return { x: x * this.camera.scale + this.camera.x, y: y * this.camera.scale + this.camera.y };
  }

  /** Where each pinned junction is on screen, and what its pin says (for smoke tests). */
  pinPoints(): { nodeId: string; kind: string; x: number; y: number }[] {
    const nodes = this.editorMap ? mapLookup(this.editorMap).nodes : null;
    return this.hintPins.flatMap((pin) => {
      const node = nodes?.get(pin.nodeId);
      if (!node) return [];
      return [{ nodeId: pin.nodeId, kind: pinKind(pin), ...this.screenPoint(...node.position) }];
    });
  }

  /** The edit on show can't be built: its preview is drawn in the refusal's red. */
  refusedPreview = false;

  preview(preview: RoadPreview | null): void {
    this.roadPreview = preview;
    this.ghost.clear();
    if (!preview) return;
    const color = this.refusedPreview ? mapTokens.color.previewRefused : mapTokens.color.selection;
    for (const path of preview.paths) {
      this.ghost.moveTo(...path[0]!);
      for (const point of path.slice(1)) this.ghost.lineTo(...point);
    }
    this.ghost.stroke({ color, width: tokens.editor.ghostWidthPoints / this.camera.scale });
    for (const point of preview.markers)
      this.ghost.circle(...point, tokens.editor.nodeRadiusPoints / this.camera.scale);
    this.ghost.stroke({ color, width: tokens.editor.ghostWidthPoints / this.camera.scale });
  }

  /** The junctions to pin (C12's `hints`): the whole list each time, at most three. */
  hints(pins: readonly HintPin[]): void {
    this.hintPins = pins;
    this.drawPins();
  }

  /**
   * A pin is a disc with a pictogram, the same size on screen at any zoom,
   * sitting on its junction, so a tap on it selects the junction.
   */
  private drawPins(): void {
    this.pins.clear();
    if (!this.editorMap || this.hintPins.length === 0) return;
    const nodes = mapLookup(this.editorMap).nodes;
    // One screen point, in the map's metres.
    const point = 1 / this.camera.scale;
    const radius = (size.pin / 2) * point;
    const cell = ((size.pin * PIN_GLYPH_SHARE) / 24) * point;
    for (const pin of this.hintPins) {
      const node = nodes.get(pin.nodeId);
      if (!node) continue;
      const kind = pinKind(pin);
      const [x, y] = [node.position[0], node.position[1] - PIN_LIFT_POINTS * point];
      this.pins
        .circle(x, y, radius)
        .fill(pinColor(kind))
        .stroke({ color: mapTokens.color.pinOutline, width: 2 * point });
      for (const path of PIN_PATHS[kind]) {
        this.pins.moveTo(x + (path[0]! - 12) * cell, y + (path[1]! - 12) * cell);
        for (let k = 2; k < path.length; k += 2) {
          this.pins.lineTo(x + (path[k]! - 12) * cell, y + (path[k + 1]! - 12) * cell);
        }
      }
      this.pins.stroke({
        color: pinMarkColor(kind),
        width: 2 * point,
        cap: 'round',
        join: 'round',
      });
    }
  }

  private drawSelection(): void {
    this.highlight.clear();
    if (!this.selection || !this.editorMap) return;
    const points = selectionPoints(this.editorMap, this.selection);
    if (!points.length) return;
    if (this.selection.kind === 'node') {
      this.highlight.circle(...points[0]!, tokens.editor.nodeRadiusPoints / this.camera.scale);
    } else {
      this.highlight.moveTo(...points[0]!);
      for (const point of points.slice(1)) this.highlight.lineTo(...point);
    }
    this.highlight.stroke({
      color: mapTokens.color.selection,
      width: tokens.editor.highlightWidthPoints / this.camera.scale,
      cap: 'round',
      join: 'round',
    });
  }

  frame(frame: FrameEvent): void {
    this.previous = this.latest;
    this.latest = decodeFrame(frame, performance.now());
    this.agents = Array.from(this.latest.agents.values());
    this.spotted.update(this.latest.agents, frame.tick);
    this.frameTime = frame.simTimeS;
    // A new car gets its three sprites; a car that left loses them. Straight
    // over the maps (deleting while going over a Map is safe): nothing copied per frame.
    for (const id of this.latest.agents.keys()) {
      if (this.sprites.has(id)) continue;
      this.sprites.set(id, newSprite(this.vehicles, this.art.bodies[0]));
      this.detailSprites.set(id, newSprite(this.vehicleDetails, this.art.details[0]));
      this.lampSprites.set(id, newSprite(this.vehicleLamps, this.art.lamps[0]));
    }
    for (const [id, body] of this.sprites) {
      if (this.latest.agents.has(id)) continue;
      body.destroy();
      this.sprites.delete(id);
      this.detailSprites.get(id)?.destroy();
      this.detailSprites.delete(id);
      this.lampSprites.get(id)?.destroy();
      this.lampSprites.delete(id);
    }
    if (frame.laneCongestion) this.updateCongestion(new Uint8Array(frame.laneCongestion));
    // The lights: drawn again only when one that is on show has changed.
    const signals = new Uint8Array(frame.laneSignals);
    const before = this.signalStates;
    const changed =
      signals.length !== before.length ||
      (this.controls?.watched.some((lane) => signals[lane] !== before[lane]) ?? false);
    if (changed) {
      this.signalStates = signals.slice();
      this.drawControls(true);
    }
  }

  /**
   * Congestion colours on the roads (decision 59); the "Traffic" toggle
   * turns them off, leaving plain arrows that still show which way each
   * lane runs.
   */
  set showCongestion(visible: boolean) {
    if (visible === this.coloured) return;
    this.coloured = visible;
    this.congestionStale = true;
    this.congestionDrawnAt = Number.NEGATIVE_INFINITY;
    this.redrawCongestion();
  }

  /** Note each road lane's congestion step from a frame's bytes, and redraw if one changed. */
  private updateCongestion(bytes: Uint8Array): void {
    const lanes = this.editorMap?.graph.lanes;
    if (!lanes || lanes.length !== this.congestionSteps.length) return;
    for (let i = 0; i < lanes.length; i++) {
      const step =
        lanes[i]!.kind === 'connector' ? -1 : congestionStep(bytes[i] ?? LaneCongestion.noTraffic);
      if (step === this.congestionSteps[i]) continue;
      this.congestionSteps[i] = step;
      this.congestionStale = true;
    }
    this.redrawCongestion();
  }

  /**
   * Redraw the bands if they are stale (a step changed, or a zoom changed
   * their on-screen width), at most every `congestionRedrawMs`: the bytes are
   * 30 s averages, so a step rarely changes, and a redraw strokes every
   * coloured lane. Called from frames and from the render ticker, so a zoom
   * while paused (no frames) still redraws.
   */
  private redrawCongestion(): void {
    const lanes = this.editorMap?.graph.lanes;
    if (!lanes || lanes.length !== this.congestionSteps.length) return;
    const now = performance.now();
    if (!this.congestionStale || now - this.congestionDrawnAt < mapTokens.map.congestionRedrawMs) {
      return;
    }
    this.congestionStale = false;
    this.congestionDrawnAt = now;
    this.congestionScale = this.camera.scale;
    const scale = this.camera.scale;
    const m = mapTokens.map;
    this.congestion.clear();
    const coloured = this.congestionSteps.reduce((count, step) => count + (step >= 0 ? 1 : 0), 0);
    // For smoke tests: how many lanes the bands colour. Screenshots are slow
    // in CI, so tests wait on this before checking pixels.
    this.app.canvas.dataset.congestionLanes = String(coloured);
    if (scale < m.farBelow) {
      // Far out a lane would be under a pixel: one band and one row of arrows
      // for each direction of a road, in the colour of its worst lane
      // (06-three-zooms), as wide as that direction's band.
      const byStep = new Map<number, Point[][]>();
      const bands: { step: number; width: number; line: Point[] }[] = [];
      let widest = 0;
      for (const band of this.directions) {
        const worst = worstStep(this.congestionSteps, band.lanes);
        const step = this.coloured ? worst : NEUTRAL_STEP;
        const least = m.minRoadPoints[band.class] / scale;
        const { offset, width } = farBand(band, Math.max(0, step), least);
        const reach = Math.max(band.reach, least / 2);
        const pattern = flowPattern(step, scale, Number.POSITIVE_INFINITY);
        pattern.halfWidth = Math.min(
          band.side === 0 ? reach * 0.8 : reach * 0.45,
          Math.max(width / 2, pattern.halfWidth),
        );
        const spine = offset === 0 ? band.spine : offsetLine(band.spine, offset);
        if (step >= 0) {
          widest = Math.max(widest, width);
          bands.push({ step, width, line: spine });
        }
        // A road's spine runs forward; its other direction's arrows run the other way.
        const line = band.forward ? spine : [...spine].reverse();
        const marks = byStep.get(step) ?? [];
        marks.push(...flowMarks(line, pattern, m.flow.endGap));
        byStep.set(step, marks);
      }
      // Each band has a width of its own, so each is a stroke of its own; the worst on top.
      CONGESTION_STEPS.forEach(({ color }, step) => {
        for (const band of bands) {
          if (band.step !== step) continue;
          this.congestionPath(band.line);
          this.congestion.stroke({ color, width: band.width, cap: 'butt', join: 'round' });
        }
      });
      // For smoke tests: the widest coloured band last drawn, in metres.
      this.app.canvas.dataset.congestionWidth = widest.toFixed(2);
      this.strokeFlow(byStep, scale);
      return;
    }
    // For smoke tests: a band's width across, which keeps a least size on screen.
    this.app.canvas.dataset.congestionWidth = bandWidth(scale).toFixed(2);
    // With traffic colours on, each lane with traffic has its band (Codex's
    // post-merge note on !116; the maintainer, 2026-11-18): under the arrows.
    if (this.coloured) this.drawBands(lanes, scale);
    // Each lane's arrows, by step: over its band, or plain where there is no
    // traffic or the colours are off (the arrows still show the way). A
    // stopped band's dashes say it already: no bars over them.
    const byStep = new Map<number, Point[][]>();
    lanes.forEach((lane, i) => {
      if (lane.kind === 'connector') return;
      const step = this.coloured ? this.congestionSteps[i]! : NEUTRAL_STEP;
      if (step === STOPPED_STEP) return;
      const pattern = flowPattern(step, scale, lane.widthM);
      const gap = this.arrowed[i] && scale >= m.arrowFrom ? this.arrowGap : m.flow.endGap;
      const marks = byStep.get(step) ?? [];
      marks.push(...flowMarks(lane.points, pattern, gap));
      byStep.set(step, marks);
    });
    this.strokeFlow(byStep, scale);
  }

  private congestionPath(points: readonly Point[]): void {
    const g = this.congestion;
    g.moveTo(...points[0]!);
    for (let k = 1; k < points.length; k++) g.lineTo(...points[k]!);
  }

  /**
   * The congestion bands (B28; 03-components.md › map): a white casing under
   * every lane with traffic (moving traffic's dark green is darker than the
   * road), the band in its step's colour, the worst on top, and pale dashes
   * along stopped traffic so it is told apart without its colour.
   */
  private drawBands(lanes: readonly LaneGraph['lanes'][number][], scale: number): void {
    const g = this.congestion;
    const m = mapTokens.map;
    const width = bandWidth(scale);
    let any = false;
    lanes.forEach((lane, i) => {
      if (this.congestionSteps[i]! < 0) return;
      any = true;
      this.congestionPath(lane.points);
    });
    if (!any) return;
    g.stroke({
      color: mapTokens.color.trafficCasing,
      width: width + m.congestionCasingPoints / scale,
      cap: 'round',
      join: 'round',
    });
    CONGESTION_STEPS.forEach(({ color }, step) => {
      let some = false;
      lanes.forEach((lane, i) => {
        if (this.congestionSteps[i] !== step) return;
        some = true;
        this.congestionPath(lane.points);
      });
      if (some) g.stroke({ color, width, cap: 'round', join: 'round' });
    });
    const [dash, gap] = m.congestionStoppedDash;
    let stopped = false;
    lanes.forEach((lane, i) => {
      if (this.congestionSteps[i] !== STOPPED_STEP) return;
      for (const piece of dashes(lane.points, dash, gap)) {
        stopped = true;
        this.congestionPath(piece);
      }
    });
    if (stopped) {
      g.stroke({
        color: mapTokens.color.trafficStoppedDash,
        width: width * m.congestionStoppedDashShare,
        cap: 'butt',
        join: 'round',
      });
    }
  }

  /**
   * Stroke flow arrows (flow.ts) gathered by congestion step: plain ones
   * faint where there is no traffic or the colours are off; over a
   * coloured band, light.
   */
  private strokeFlow(byStep: ReadonlyMap<number, Point[][]>, scale: number): void {
    const g = this.congestion;
    const f = mapTokens.map.flow;
    const width = Math.max(f.stroke, f.strokeMinPoints / scale);
    const line = (marks: readonly Point[][]) => {
      for (const mark of marks) {
        g.moveTo(...mark[0]!);
        for (const point of mark.slice(1)) g.lineTo(...point);
      }
    };
    const neutral = byStep.get(NEUTRAL_STEP) ?? [];
    if (neutral.length > 0) {
      line(neutral);
      g.stroke({
        color: mapTokens.color.flowNeutral,
        alpha: mapTokens.map.flow.neutralAlpha,
        width,
        cap: 'round',
        join: 'round',
      });
    }
    // Over a coloured band the arrows are light, so they read on every
    // colour; their spacing and length still tell the speed (flow.ts).
    let any = false;
    for (const [step, marks] of byStep) {
      if (step === NEUTRAL_STEP || marks.length === 0) continue;
      any = true;
      line(marks);
    }
    if (any) g.stroke({ color: mapTokens.color.flowOnBand, width, cap: 'round', join: 'round' });
  }

  setSpeed(speed: SimSpeed): void {
    this.speed = speed;
    // Resuming should not briefly jump back to the pre-pause frame.
    this.previous = this.latest;
  }

  resize(): void {
    const next = { width: this.app.screen.width, height: this.app.screen.height };
    if (this.bounds)
      this.setCamera(
        this.bench
          ? fitCamera(this.bounds, next)
          : resizeCamera(this.camera, this.viewport, next, this.bounds),
      );
    this.viewport = next;
    // The panel takes layout space. Keep the selected item's nearest point (or
    // the car a card follows, which has no selection) in the remaining map.
    const followed = this.followed === null ? undefined : this.sprites.get(this.followed);
    if ((this.selection && this.editorMap) || followed) {
      const points =
        this.selection && this.editorMap ? selectionPoints(this.editorMap, this.selection) : [];
      const point = points[Math.floor(points.length / 2)] ?? (followed && [followed.x, followed.y]);
      if (point) {
        const margin = tokens.editor.touchTargetPoints;
        const x = point[0] * this.camera.scale + this.camera.x;
        const y = point[1] * this.camera.scale + this.camera.y;
        this.setCamera({
          ...this.camera,
          x: this.camera.x + Math.max(margin, Math.min(next.width - margin, x)) - x,
          y: this.camera.y + Math.max(margin, Math.min(next.height - margin, y)) - y,
        });
      }
    }
  }

  private setCamera(camera: Camera): void {
    this.camera = this.bounds ? clampCamera(camera, this.bounds, this.app.screen) : camera;
    this.world.position.set(this.camera.x, this.camera.y);
    this.world.scale.set(this.camera.scale);
    // Bands keep a minimum on-screen width: redraw them after a real zoom.
    const zoomed = this.camera.scale / this.congestionScale;
    const far = mapTokens.map.farBelow;
    if (zoomed > 1.25 || zoomed < 0.8) this.congestionStale = true;
    // Far out the bands are one a direction, not one a lane: crossing that line is a redraw too.
    if (this.camera.scale < far !== this.congestionScale < far) this.congestionStale = true;
    // The paving and the paint are drawn for a zoom: each redraws itself only when it must.
    this.drawPaving();
    this.drawPaint();
    this.drawScenery();
    this.drawControls();
    this.drawSelection();
    this.drawPins();
    this.preview(this.roadPreview);
  }

  private readonly draw = () => {
    this.redrawCongestion();
    if (!this.latest) return;
    this.onDraw?.(performance.now());
    const now = performance.now();
    const alpha = interpolationAlpha(now, this.latest.arrivedAt, this.speed);
    // Larger than life when zoomed out, so a car is never a speck.
    const grow = vehicleGrow(this.camera.scale);
    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i]!;
      const before = this.previous?.agents.get(agent.id) ?? agent;
      const kind = agentKind(agent.kind);
      const x = lerp(before.x, agent.x, alpha);
      const y = lerp(before.y, agent.y, alpha);
      const rotation = interpolateHeading(before.heading, agent.heading, alpha);
      const body = this.sprites.get(agent.id)!;
      const detail = this.detailSprites.get(agent.id)!;
      const lamp = this.lampSprites.get(agent.id)!;
      const fade = agent.flags & AgentFlag.parked ? mapTokens.agents.parkedAlpha : 1;
      // Each layer placed in turn: no array per car per frame (1,000 cars at 60 fps).
      pose(body, x, y, rotation, grow, fade);
      pose(detail, x, y, rotation, grow, fade);
      pose(lamp, x, y, rotation, grow, fade);
      body.texture = this.art.bodies[kind]!;
      // The body keeps its colour; flashing lights are the lamp layer's roof bar.
      body.tint = agentTint(agent.kind, agent.flags, this.spotted.ids.has(agent.id), agent.id);
      detail.texture = this.art.details[kind * DETAIL_STATES + agentState(agent.flags)]!;
      const lit = lampFor(kind, agent.flags, now / 1000, this.steady);
      const texture = lit === null ? null : this.art.lamps[kind * LAMPS.length + lit];
      lamp.visible = !!texture;
      if (texture) lamp.texture = texture;
    }
    // The ring around the car a card is open for goes where the car goes.
    this.followRing.clear();
    const followed = this.followed === null ? undefined : this.sprites.get(this.followed);
    if (followed) {
      this.followRing
        .circle(followed.x, followed.y, tokens.editor.nodeRadiusPoints / this.camera.scale)
        .stroke({
          color: mapTokens.color.selection,
          width: tokens.editor.highlightWidthPoints / this.camera.scale,
        });
    }
    const halfWidth = this.app.screen.width / 2 / this.camera.scale;
    const halfHeight = this.app.screen.height / 2 / this.camera.scale;
    this.emotes.select(
      this.agents,
      halfWidth - this.camera.x / this.camera.scale,
      halfHeight - this.camera.y / this.camera.scale,
      halfWidth,
      halfHeight,
    );
    for (let i = 0; i < this.bubbles.length; i++) {
      const bubble = this.bubbles[i]!;
      const agent = this.emotes.agents[i];
      bubble.visible = !!agent;
      if (!agent) continue;
      const sprite = this.sprites.get(agent.id)!;
      bubble.texture = this.bubbleTextures[agent.emote]!;
      bubble.width = mapTokens.agents.emotePoints;
      bubble.height = mapTokens.agents.emotePoints;
      bubble.position.set(
        sprite.x * this.camera.scale + this.camera.x,
        sprite.y * this.camera.scale + this.camera.y - mapTokens.agents.emoteOffsetPoints,
      );
    }
  };

  destroy(): void {
    this.unbind();
    this.app.ticker.remove(this.draw);
    this.world.destroy({ children: true });
    for (const bubble of this.bubbles) bubble.destroy();
    for (const texture of [...this.art.bodies, ...this.art.details, ...this.art.lamps]) {
      texture?.destroy(true);
    }
    for (const texture of this.bubbleTextures) texture?.destroy(true);
  }
}
