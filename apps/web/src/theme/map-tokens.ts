import {
  congestionColor,
  mapColor,
  mapSize,
  overlayColor,
  signalColor,
  vehicleColor,
} from './design-map-tokens';

// The map's theme: the colours and sizes Pixi draws with. Only code that
// draws the map imports this, so the palette loads with the map and not with
// the first screen. Colours are the design's day set; B28 draws from the
// whole day and night palette.

const day = mapColor.day;
const cars = vehicleColor.day;
const traffic = congestionColor.day;

export const mapTokens = {
  color: {
    background: day.background,
    ground: day.ground,
    road: day.road.arterial,
    /** Each class of road has its own grey: the bigger the road, the darker. */
    roadLocal: day.road.local,
    roadCollector: day.road.collector,
    roadArterial: day.road.arterial,
    sidewalk: day.sidewalk,
    kerb: day.kerb,
    laneMarking: day.marking,
    /**
     * The two lines between a road's directions are yellow, as in Ontario:
     * drivers keep them on their left. A deeper yellow than slow traffic's
     * arrows, and only ever thin lines, so the two aren't confused.
     */
    centreLine: '#D9A21B',
    /** Plain flow arrows (no traffic, or traffic colours off): lane paint, faint (`map.flow.neutralAlpha`). */
    flowNeutral: day.marking,
    /** A roundabout's middle: a planted island inside a kerb. */
    island: day.park,
    islandKerb: day.kerb,
    residential: day.zoneOverlay.residential,
    commercial: day.zoneOverlay.commercial,
    industrial: day.zoneOverlay.industrial,
    school: day.zoneOverlay.school,
    hospital: day.zoneOverlay.hospital,
    selection: overlayColor.selection,
    /** A preview the sim refuses (05-interactions.md › Snapping and preview). */
    previewRefused: overlayColor.previewGhostRefused,
    /**
     * A hint pin's outline, and the pictogram on it: light on a busy
     * corner's grey, dark on a warning's amber, where white is too faint.
     */
    pinOutline: overlayColor.pin.stem,
    pinMark: overlayColor.selectionHalo,
    pinMarkDark: overlayColor.pin.stem,
    emoteBubble: overlayColor.emote.bubble,
    emoteOutline: overlayColor.emote.outline,
    vehicle: cars.carBodies[0],
    van: cars.van,
    truckCab: cars.truckCab,
    trailer: cars.trailer,
    glass: cars.glass,
    brakeLight: cars.brakeLight,
    indicator: cars.indicator,
    ambulanceStripe: cars.ambulanceStripe,
    towBed: cars.towBed,
    /** A white roof glint on a car. */
    glint: '#FFFFFF',
    /** The marks that tell vehicle kinds and states apart, in the vehicles' outline ink. */
    vehicleMark: cars.outline,
    vehicleChaos: cars.chaosTint,
    vehicleParked: cars.parked,
    vehicleCrash: cars.crashed,
    vehicleBreakdown: cars.brokenDownTriangle,
    ambulance: cars.ambulance,
    fireTruck: cars.fireTruck,
    towTruck: cars.towTruck,
    roadCrew: cars.roadCrew,
    pedestrian: cars.pedestrian,
    flashBlue: cars.flashBlue,
    flashRed: cars.flashRed,
    flashAmber: cars.workLights,
    /** Sprites are drawn white and tinted. */
    texture: '#FFFFFF',
    signalGreen: signalColor.day.g,
    signalAmber: signalColor.day.a,
    signalRed: signalColor.day.r,
    stopSign: signalColor.stopSign,
    /** The dark disc behind a junction's lights, far out, and each signal head's housing. */
    signalDisc: signalColor.signalDisc,
    /** A signal head's lamps that are off. */
    signalLampOff: '#4A4955',
    /** The ink ring round a stop sign, so it shows on a pale sidewalk. */
    stopSignRing: cars.outline,
    /** Trees: the crown, its shaded side and its sunlit patch. */
    tree: day.tree.base,
    treeDark: day.tree.dark,
    treeLight: day.tree.highlight,
    /** A gable roof's ridge (white, drawn faint), and the pale boxes on a flat roof. */
    roofRidge: '#FFFFFF',
    roofUnit: day.roof.shop.unit,
    // Congestion steps (decision 59). Lightness (CIE L*) 39, 84, 65 and 24, at
    // least 11 apart from each other, also for deuteranopes and protanopes.
    // Moving sits below the road's 46, so every band has a white casing, and
    // stopped traffic's band carries pale dashes as well as its colour.
    trafficCasing: traffic.casing,
    /** Flow arrows over a coloured band: light, to read on every step's colour. */
    flowOnBand: traffic.casing,
    trafficStoppedDash: traffic.stoppedDash,
    trafficFree: traffic.moving,
    trafficSlow: traffic.slow,
    trafficCrawl: traffic.crawling,
    trafficStopped: traffic.stopped,
  },
  agents: {
    /** Cars come in the design's body colours, one each, picked by the car's id. */
    carBodies: cars.carBodies,
    lengths: [4.5, 6, 10, 1.2, 6.5, 9, 7, 7.5],
    widths: [1.9, 2.2, 2.5, 1.2, 2.4, 2.5, 2.4, 2.5],
    flashSeconds: 0.4,
    /** A roof light bar: this deep, metres, across this share of the vehicle's width. */
    lightBarDepth: 0.45,
    lightBarShare: 0.8,
    emoteCap: 8,
    emotePoints: 24,
    /**
     * A tapped vehicle's picture on its card (03-components.md › Vehicle /
     * walker card: a 60 × 46 tile): each kind's length and width in the tile,
     * by kind number, its outline and windscreen, points.
     */
    tile: {
      width: 60,
      height: 46,
      lengths: [34, 38, 48, 14, 40, 48, 44, 40],
      widths: [18, 20, 22, 14, 20, 22, 20, 20],
      outline: 2,
      bodyRound: 1 / 3,
      glassRound: 2,
    },
    emoteOffsetPoints: 18,
    emoteStroke: 1.8,
    emoteRadius: 4,
    emoteResolution: 2,
    parkedAlpha: 0.65,
  },
  map: {
    vehicleLength: 4.5,
    vehicleWidth: 1.9,
    vehicleRadius: 0.5,
    /** Room round a vehicle's frame for its outline and its lamps, which stand a little proud. */
    vehicleTexturePadding: 0.5,
    /** Texture pixels to a metre: sharp at a close zoom on a phone's screen. */
    vehicleTextureResolution: 16,
    /**
     * Zoomed out, vehicles are drawn larger than life, so a car is never
     * under this many points long, however far out (the maintainer's call,
     * 2026-11-18).
     */
    vehicleMinPoints: 9,
    /**
     * At lights, a bar of colour across each lane just past its stop line:
     * this deep (metres, and never under so many points), with a gap between
     * neighbouring lanes' bars.
     */
    signalBar: 0.9,
    signalBarMinPoints: 3,
    signalBarGap: mapSize.signalBar.laneGap,
    /**
     * A stop sign: an octagon this far to its flat sides (metres, and never
     * under so many points), this far out from the kerb, its white border
     * this share of that.
     */
    stopSign: 1.5,
    stopSignMinPoints: 6.5,
    stopSignOffset: mapSize.stopSign.offsetFromKerb,
    stopSignBorder: 0.18,
    /** The ink ring round a stop sign: this many points wide. */
    stopSignRingPoints: 1.2,
    /**
     * A signal head beside each road arriving at lights, on the driver's
     * right where a stop sign would stand: a dark housing with three lamps
     * in a row along the road, red furthest from the junction, the lit one
     * in its colour. Metres across and along, and never under so many points.
     */
    signalHead: { across: 1.1, along: 2.8, minAcrossPoints: 6, minAlongPoints: 15 },
    /**
     * At an all-way stop each sign has a white tab under it, as Ontario's
     * "ALL WAY" tab does, so an all-way stop and a two-way stop look
     * different sign by sign: this wide and this tall, as shares of the
     * sign's radius.
     */
    allWayTab: { width: 1.7, height: 0.6 },
    /** A roundabout's island stops this many metres short of its ring's lanes. */
    islandClearance: 0.6,
    /** The kerb round a roundabout's island: metres, and never under so many points. */
    islandKerb: 0.4,
    islandKerbMinPoints: 1,
    /**
     * Far out, a junction is one mark, sized in points across (06-three-zooms):
     * lights are a dark disc with a dot for each road arriving, the dots this
     * share of the disc's radius out from its middle and this share of it in
     * size; an all-way stop is one octagon, and a two-way stop has a smaller
     * one on each road that stops.
     */
    farSignalPoints: 16,
    farSignalDotReach: 0.52,
    farSignalDot: 0.3,
    farAllWayPoints: 13,
    farStopPoints: 9,
    /**
     * Below this many points to a metre the map is "far": roads are lines of
     * at least `minRoadPoints` for their class, and lane paint, kerbs and
     * sidewalks drop out (06-three-zooms: they are under a pixel there).
     */
    farBelow: mapSize.zoom.farBelowPxPerM,
    minRoadPoints: mapSize.minRoadWidthPx,
    /**
     * The sidewalk beside every road, and the kerb at its inner edge: a line
     * 0.3 m wide and never under 0.8 points, drawn from `kerbFrom` points to
     * a metre (the design's own renderer, gn-map.js `kerbsR`; the token file
     * lists the two numbers the other way round).
     */
    sidewalk: mapSize.sidewalk,
    kerb: mapSize.kerb.minPx,
    kerbMinPoints: mapSize.kerb.width,
    kerbFrom: mapSize.kerb.fromPxPerM,
    /** Paint is `markingWidth` metres wide, and never under `markingMinPoints` on screen. */
    markingWidth: 0.15,
    markingMinPoints: 0.7,
    /** The lines between lanes going the same way: metres of paint, metres of gap. */
    laneDash: mapSize.marking.dash,
    /** Between a two-way road's directions: two lines this far apart. */
    centreGap: mapSize.marking.centreDoubleGap,
    /** The bar where cars stop: metres, and never under so many points. */
    stopBarWidth: 0.45,
    stopBarMinPoints: 1.4,
    /**
     * Zebra crossings at junctions with lights or stop signs (01-tokens.json ›
     * crosswalk): this deep, in stripes and gaps this wide, set this far past
     * the stop bar (the room the stop bar's setback leaves around it).
     */
    crosswalkDepth: mapSize.crosswalk.depth,
    crosswalkStripe: mapSize.crosswalk.stripe,
    crosswalkGap: mapSize.crosswalk.gap,
    crosswalkSetback: (mapSize.stopBar.setbackWithCrosswalk - mapSize.crosswalk.depth) / 2,
    /** Lane arrows: drawn from `arrowFrom` points to a metre, their end `arrowStopGap` back from the stop bar. */
    arrowLength: mapSize.arrow.length,
    arrowWidth: 1.4,
    arrowHead: 1.3,
    /** A turn arm's head is at most this share of the arm's reach, so the arm shows (no diamond at a three-way lane). */
    arrowTurnHeadShare: 0.55,
    arrowStopGap: mapSize.arrow.fromStopBar,
    arrowStroke: 0.42,
    arrowMinPoints: 1.5,
    /** From the near zoom on (the design's 1.6 hid them at a laptop's opening zoom). */
    arrowFrom: mapSize.zoom.farBelowPxPerM,
    /**
     * Flow arrows (flow.ts), for each congestion step from free flow to
     * stopped: metres from one to the next and never under so many points;
     * each arrow's length along the lane (stopped draws bars across, so it
     * has none); out from the lane's middle to an arrow's side, never over
     * this share of the lane's width; the stroke; the white casing under it,
     * this many points wider; and the metres kept clear at a lane's end.
     */
    flow: {
      spacing: [16, 10, 6.5, 3.4],
      spacingMinPoints: [30, 20, 13, 7],
      length: [2.6, 1.9, 1.3],
      lengthMinPoints: [6, 4.5, 3],
      halfWidth: 0.85,
      halfWidthMinPoints: 2.6,
      maxShareOfLane: 0.4,
      stroke: 0.4,
      strokeMinPoints: 1.7,
      casingPoints: 1.8,
      endGap: 1.5,
      /** How strongly plain arrows show. */
      neutralAlpha: 0.7,
    },
    /**
     * From this many points to a metre the buildings show their detail: roof
     * ridges (this wide, this faint), parapets, roof units, stall lines,
     * fences and parked cars (01-tokens › map.buildings).
     */
    detailFrom: mapSize.buildings.roofUnitsFromPxPerM,
    ridgeWidth: 0.28,
    ridgeAlpha: 0.45,
    parapetWidth: 0.35,
    /**
     * Congestion band along each lane (01-tokens › map.congestion): 1.1 m,
     * but at least 4 points on screen when zoomed out, and never over 2.4 m
     * so neighbouring lanes' bands stay apart; it may redraw at most every
     * 500 ms.
     */
    congestionWidth: 1.1,
    congestionMinPoints: 4,
    congestionMaxWidth: 2.4,
    congestionRedrawMs: 500,
    /** A white casing under every band, this many points wider in all: the dark green shows on the grey road. */
    congestionCasingPoints: mapSize.congestion.casingPx,
    /** Stopped traffic's band carries pale dashes: metres of dash, metres of gap, and their width as a share of the band's. */
    congestionStoppedDash: mapSize.congestion.stoppedDash,
    congestionStoppedDashShare: mapSize.congestion.stoppedDashWidth,
    /**
     * Far out, one band for each direction of a road: this share of that
     * direction's side of the road, and moving traffic's band this share of
     * that again (0.36 of the side, as the token file has it).
     */
    congestionFarShare: mapSize.congestion.far.perDirectionWidthOfRoad,
    congestionFarMoving:
      mapSize.congestion.far.movingWidth / mapSize.congestion.far.perDirectionWidthOfRoad,
  },
} as const;
