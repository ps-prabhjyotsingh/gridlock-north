import { t, type FirstKey } from './i18n';
import type { SimulationControls } from './MapCanvas';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import type {
  Edit,
  HintPin,
  IncidentEvent,
  InspectedAgent,
  InspectedEvent,
  InspectedNode,
  RunStatusEvent,
  SimSpeed,
} from '@gridlock/contracts';
import { builtTools, toolNames } from './ToolIcon';
import {
  incidentsGoingOn,
  logIncidents,
  newIncidents,
  type EventClock,
  type Incident,
} from './editor/incident-log';
import { EMPTY_LOT, gusLine, saidAfter, type GusLine } from './hud/gus-says';
import { chipState, compareStep, startComparison } from './hud/compare-runs';
import { BuildTray } from './hud/BuildTray';
import {
  Brief,
  Clock,
  GridlockBanner,
  GridlockMeter,
  Money,
  Result,
  RewindDialog,
  StartOverDialog,
  RunOverBar,
  Stars,
} from './hud/RunHud';
import { Legend } from './hud/Legend';
import { LoadingVeil } from './hud/LoadingVeil';
import { Menu } from './hud/Menu';
import { PlayBar } from './hud/PlayBar';
import { stepSpeed, type LevelInfo, type VeilStep } from './hud/run-view';
import { isLevel, levelMapOf } from './level-map';
import {
  chooseSpeed,
  chooseTool,
  closeBuild,
  initialBuildState,
  openBuild,
  type BuildState,
  type BuildTool,
} from './editor/auto-pause';
import { selectionPoints, type EditorMap, type Selection } from './editor/selection';
import { refusalTag, useRoads, type EditReply } from './editor/use-roads';
import { useAsk } from './editor/use-ask';
import { InspectWatch } from './editor/inspect-watch';
import { PanelFailed, PartBoundary } from './hud/PartBoundary';
import type { SaveTrouble } from './save/level-save';
import { noticeMessage, useHistory } from './editor/use-history';
import { mapLookup } from './editor/lookup';
import { tooltipText } from './editor/tooltip';
import type { MorePlan } from './editor/more-options';
import { tokens } from './theme/tokens';

const MapCanvas = lazy(() =>
  import('./MapCanvas').then((module) => ({ default: module.MapCanvas })),
);
// Lazy: the panel for a tool or a tapped road or junction. Nothing on the
// first screen needs it (the page opens on the chips, the tool bar and the
// loading veil), so it stays out of the first download and is fetched as soon
// as the map is up, before a player can tap anything.
const loadContextPanel = () => import('./editor/ContextPanel');
const ContextPanel = lazy(() =>
  loadContextPanel().then((module) => ({ default: module.ContextPanel })),
);
// Lazy: its edits use the sim's control presets, which stay out of the entry chunk.
const MoreMenu = lazy(() =>
  import('./editor/MoreMenu').then((module) => ({ default: module.MoreMenu })),
);
// Gus and his drawing arrive on his first appearance, not with the first screen (02-sprites.md › Gus).
const GusButton = lazy(() =>
  import('./hud/GusButton').then((module) => ({ default: module.GusButton })),
);
const GusBubble = lazy(() =>
  import('./hud/GusBubble').then((module) => ({ default: module.GusBubble })),
);
// The result chip and its words arrive after the first edit, not with the first screen.
const ResultChip = lazy(() =>
  import('./hud/ResultChip').then((module) => ({ default: module.ResultChip })),
);
type Point = { x: number; y: number };
const bench = new URLSearchParams(window.location.search).get('bench') === '1';
const smoke = new URLSearchParams(window.location.search).get('smoke') === '1';
// The blank lot, where the G1 gate test builds a town (decision 64), or the first level (A29).
const levelMap = levelMapOf(window.location.search);
// Progress is kept on the device. Smoke tests start from the shipped map
// unless they test saving itself (`?autosave=1`).
const saving =
  !bench && (!smoke || new URLSearchParams(window.location.search).get('autosave') === '1');
// The demo town saves its edited network (B13). A level has money, and a
// saved network would come back with nothing spent on it, so a level saves
// its edits and plays them again (save/level-save.ts).
const autosave = saving && !isLevel(levelMap);
const levelSave = saving && isLevel(levelMap);
/** How long the "town restored" toast stays up unless dismissed. */
const RESTORED_TOAST_MS = 12_000;
/** How long "Undone" or "Redone" stays by the buttons. */
const HISTORY_NOTICE_MS = 4_000;
/** How often an open junction's panel asks the sim what is happening there (C7: about once a second). */
const INSPECT_EVERY_MS = 1_000;
/** The play bar's Build tray, which the Build button controls. */
const TRAY_ID = 'build-tray';

export function App() {
  const [controls, setControls] = useState<SimulationControls | null>(null);
  // The map is up: fetch the panel now, so the first tap or tool finds it
  // ready. If the download fails nothing is said yet: the tap or tool that
  // needs the panel says so, with the way to get it back (PartBoundary).
  useEffect(() => {
    if (controls) loadContextPanel().catch(() => undefined);
  }, [controls]);
  const [build, setBuild] = useState(initialBuildState);
  const { speed, building } = build;
  const buildRef = useRef(build);
  const [map, setMap] = useState<EditorMap | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [full, setFull] = useState(false);
  const [clockS, setClockS] = useState<number | null>(null);
  const [traffic, setTraffic] = useState(true);
  // The loading veil (C14): the step a load is on, until the map is ready.
  // `loads` counts the loads finished: the first shows its veil at once, and
  // later ones (a rewind, "Try again") only if they take a moment.
  const [loading, setLoading] = useState<VeilStep | null>(bench ? null : 'roads');
  const [loads, setLoads] = useState(0);
  const noteLoading = useCallback((step: VeilStep | null) => {
    if (bench) return;
    setLoading(step);
    if (step === null) setLoads((count) => count + 1);
  }, []);
  // Until the first load is done (a level's saved edits played again
  // included), there is nothing to play, build or rewind: the controls wait.
  const opening = !bench && loads === 0;
  // A level's progress that isn't being saved (another tab has it, or the
  // device refused a write): said in a toast until dismissed.
  const [saveTrouble, setSaveTrouble] = useState<SaveTrouble | null>(null);
  // "Start over" throws the saved town away for good, so it asks first.
  const [startingOver, setStartingOver] = useState(false);
  const [restored, setRestored] = useState(false);
  // The toast goes after a while; a level's brief keeps saying so until Start.
  const [cameBack, setCameBack] = useState(false);
  const showRestored = useCallback(() => {
    setRestored(true);
    setCameBack(true);
  }, []);
  useEffect(() => {
    if (!restored) return;
    const timer = setTimeout(() => setRestored(false), RESTORED_TOAST_MS);
    return () => clearTimeout(timer);
  }, [restored]);
  const roads = useRoads(map, controls, selection);
  const { cancel, drop, confirm, active, busy, inspect } = roads;
  // An edit that can't be built: the map shows its preview in red and, where
  // the sim says at what place, a tag there with the reason in a word or two
  // (the map's side has the words for it).
  const refusedFor = roads.error ?? roads.quote?.error ?? null;
  const refusedAt = roads.quote?.at ?? null;
  const refusal = useMemo(
    () => (refusedFor ? { at: refusedAt, tag: refusalTag(refusedFor) } : null),
    [refusedFor, refusedAt],
  );
  const history = useHistory(controls);
  const { undo: undoEdit, redo: redoEdit, notice, clearNotice } = history;
  const { onReply: historyReply } = history;
  const { onReply: roadsReply } = roads;
  // Prices asked on the side, for a junction card's fix tiles.
  const { ask, onReply: askReply } = useAsk(controls);
  /** How many edits made with the tools the worker has applied (their request ids start `edit-`). */
  const [built, setBuilt] = useState(0);
  // All are stable callbacks, which matters: MapCanvas restarts when this changes.
  const onEditReply = useCallback(
    (message: EditReply) => {
      historyReply(message);
      roadsReply(message);
      askReply(message);
      if (message.type === 'mapChanged' && message.requestId.startsWith('edit-')) {
        setBuilt((count) => count + 1);
      }
    },
    [historyReply, roadsReply, askReply],
  );
  // A preview on screen is dropped first, as Escape would.
  const undo = useCallback(() => {
    if (busy) return;
    cancel();
    undoEdit();
  }, [busy, cancel, undoEdit]);
  const redo = useCallback(() => {
    if (busy) return;
    cancel();
    redoEdit();
  }, [busy, cancel, redoEdit]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(clearNotice, HISTORY_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice, clearNotice]);
  /** The run has ended (set below). A ref, as `select` must stay the same callback: MapCanvas restarts when it changes. */
  const ended = useRef(false);
  const select = useCallback(
    (next: Selection | null) => {
      // After a run has ended the town can still be looked at, to see why it
      // went as it did: the panel opens read-only, and nothing is priced.
      // What was tapped takes the card from the incident list.
      if (next) setFeed(false);
      if (ended.current) {
        setSelection(next);
        setCar(null);
        return;
      }
      // A tap shows the card and prices nothing: a road's removal is priced
      // when its card's "Remove road" is pressed. (Nothing is selected while
      // an edit is being built.)
      if (!inspect(null)) return;
      setSelection(next);
      setCar(null);
    },
    [inspect],
  );
  // A tapped car or walker (05-interactions.md: it is picked before the
  // junction or road under it): its card says what it is doing and why, from
  // the sim's own answer, asked again each second. `carNow` is that answer,
  // "gone" once it has left the map, null until the first one is in.
  const [car, setCar] = useState<{ id: number; kind: number } | null>(null);
  const carId = car?.id ?? null;
  const pickCar = useCallback(
    (next: { id: number; kind: number }) => {
      if (!ended.current && !inspect(null)) return;
      setSelection(null);
      setCar(next);
      setFeed(false);
    },
    [inspect],
  );
  // The run's incidents as the sim reports them (C8), and whether their list
  // is open (Gus's button, or G). A new run starts the log again.
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [feed, setFeed] = useState(false);
  // What Gus is saying in his bubble, and what he has said this run (each thing once).
  const [line, setLine] = useState<GusLine | null>(null);
  const said = useRef<Set<string>>(new Set());
  /** Runs begun on this page (a load, a rewind, "Try again"). */
  const [runs, setRuns] = useState(0);
  const noteIncidents = useCallback(
    (events: readonly IncidentEvent[] | null, clock: EventClock) => {
      setIncidents((log) => (events ? logIncidents(log, events, clock) : log.length ? [] : log));
      if (!events) {
        // A new run: he may say it all again.
        said.current = new Set();
        setLine(null);
        setRuns((count) => count + 1);
      }
    },
    [],
  );
  // Gus looks alarmed while something is going on; his badge counts what
  // began since the player last had the list open (a new run starts afresh).
  const going = useMemo(() => incidentsGoingOn(incidents), [incidents]);
  const [seenId, setSeenId] = useState(-1);
  const newestId = incidents.at(-1)?.id ?? -1;
  useEffect(() => {
    if (feed) setSeenId(newestId);
  }, [feed, newestId]);
  useEffect(() => {
    if (incidents.length === 0) setSeenId(-1);
  }, [incidents.length]);
  const fresh = useMemo(() => newIncidents(incidents, seenId), [incidents, seenId]);
  // What the sim says of the selected junction (tap for details, decision
  // 23): asked at once and then each second while it stays selected. The
  // junctions it flags for a hint pin (C12) come whenever the list changes.
  const [pins, setPins] = useState<readonly HintPin[]>([]);
  // The result chip (B30): trips through the junction last edited, this run
  // against the last run of the same rush (hud/compare-runs.ts).
  const [comparison, onCompare] = useReducer(compareStep, undefined, startComparison);
  const chip = useMemo(() => chipState(comparison), [comparison]);
  // Gus speaks when an incident begins, and once a run points at the first
  // junction the sim flags (hud/gus-says.ts).
  useEffect(() => {
    const next = gusLine(said.current, incidents, pins);
    if (!next) return;
    said.current = saidAfter(said.current, next, incidents);
    setLine(next);
  }, [incidents, pins]);
  // What his bubble shows stays true: an incident as it stands now (its lanes
  // open again, say), and no pointer at a junction the sim no longer flags.
  const lineNow = useMemo((): GusLine | null => {
    if (!line) return null;
    if (line.kind === 'empty') return line;
    if (line.kind === 'firstMinute') {
      return pins.some((pin) => pin.nodeId === line.nodeId) ? line : null;
    }
    const incident = incidents.find((item) => item.id === line.incident.id);
    return incident ? { ...line, incident } : null;
  }, [line, incidents, pins]);
  // On the blank lot, before the first road is built (and with no saved town
  // back), Gus says how to start, again after a rewind (04-screens.md ›
  // Empty). The first road built ends it: the lot has more roads than it
  // opened with. Build pulses once, until it is first opened.
  const openingRoads = useRef<number | null>(null);
  const roadCount = map?.network?.roads.length ?? null;
  if (openingRoads.current === null && roadCount !== null) openingRoads.current = roadCount;
  const emptyLot =
    levelMap === 'blank' &&
    roadCount !== null &&
    roadCount <= (openingRoads.current ?? roadCount) &&
    !cameBack;
  useEffect(() => {
    if (emptyLot && !said.current.has(EMPTY_LOT.id)) {
      said.current = new Set([...said.current, EMPTY_LOT.id]);
      setLine(EMPTY_LOT);
    } else if (!emptyLot) setLine((now) => (now?.kind === 'empty' ? null : now));
  }, [emptyLot, runs]);
  const [buildOpened, setBuildOpened] = useState(false);
  useEffect(() => {
    if (building) setBuildOpened(true);
  }, [building]);
  // A pointer at a junction the sim stopped flagging is over for this run:
  // dropped, so it can't come back if that junction is flagged again (later
  // jams are the pins' to show; he points once a run).
  useEffect(() => {
    if (line?.kind === 'firstMinute' && !pins.some((pin) => pin.nodeId === line.nodeId)) {
      setLine(null);
    }
  }, [line, pins]);
  const watched = selection?.kind === 'node' ? selection.id : null;
  // Only the answers to this junction's own questions, in this run, are
  // shown (`loads` counts the runs loaded): an answer on its way for another
  // junction, for a panel since closed or from before a rewind is dropped,
  // and nothing is asked while the page is out of sight.
  const watching = watched === null ? null : `${loads}:${watched}`;
  const watch = useRef<{ key: string; asks: InspectWatch } | null>(null);
  const [answer, setAnswer] = useState<{ key: string; node: InspectedNode } | null>(null);
  const inspected = answer && answer.key === watching ? answer.node : null;
  // The car on show is watched the same way, with its own questions: an
  // answer is the car's by its request id (a "gone" answer names nothing),
  // and one for a car looked at a moment ago, or from before a rewind, is dropped.
  const carWatching = carId === null ? null : `${loads}:${carId}`;
  const carWatch = useRef<{ key: string; asks: InspectWatch } | null>(null);
  const [carAnswer, setCarAnswer] = useState<{
    key: string;
    now: InspectedAgent | 'gone';
  } | null>(null);
  const carNow = carAnswer && carAnswer.key === carWatching ? carAnswer.now : null;
  const noteInspected = useCallback((event: InspectedEvent) => {
    const junction = watch.current;
    if (junction?.asks.takes(event.requestId)) {
      if (event.result.kind === 'node') setAnswer({ key: junction.key, node: event.result });
      return;
    }
    const watchedCar = carWatch.current;
    if (!watchedCar?.asks.takes(event.requestId)) return;
    const { result } = event;
    if (result.kind === 'agent') setCarAnswer({ key: watchedCar.key, now: result });
    else if (result.kind === 'gone') setCarAnswer({ key: watchedCar.key, now: 'gone' });
  }, []);
  useEffect(() => {
    if (!controls || watched === null || watching === null) return;
    const asks = new InspectWatch(
      () => controls.inspect({ kind: 'node', nodeId: watched }),
      INSPECT_EVERY_MS,
    );
    watch.current = { key: watching, asks };
    const seen = () => asks.setVisible(document.visibilityState !== 'hidden');
    seen();
    document.addEventListener('visibilitychange', seen);
    return () => {
      document.removeEventListener('visibilitychange', seen);
      asks.stop();
      watch.current = null;
    };
  }, [controls, watched, watching]);
  // Once it has left the map there is nothing more to ask: the card says so until it is closed.
  const carGone = carNow === 'gone';
  useEffect(() => {
    if (!controls || carId === null || carWatching === null || carGone) return;
    const asks = new InspectWatch(
      () => controls.inspect({ kind: 'agent', agentId: carId }),
      INSPECT_EVERY_MS,
    );
    carWatch.current = { key: carWatching, asks };
    const seen = () => asks.setVisible(document.visibilityState !== 'hidden');
    seen();
    document.addEventListener('visibilitychange', seen);
    return () => {
      document.removeEventListener('visibilitychange', seen);
      asks.stop();
      carWatch.current = null;
    };
  }, [controls, carId, carWatching, carGone]);
  const receiveMap = useCallback((next: EditorMap) => {
    mapLookup(next);
    setMap(next);
    setSelection((current) => (current && selectionPoints(next, current).length ? current : null));
  }, []);
  // What was tapped stays in view: a card over the map (phones, tablets)
  // says how much of the map it covers, and the map moves if the selection
  // is under it. Once for each selection, and again when the player opens
  // Full controls (the card grows on purpose); not when the card's height
  // changes by itself (a junction's live answer each second), so the map
  // stays where the player moves it.
  const [cover, setCover] = useState<{ top: number; bottom: number } | null>(null);
  const noteCover = useCallback((next: { top: number; bottom: number }) => {
    setCover((current) =>
      current && current.top === next.top && current.bottom === next.bottom ? current : next,
    );
  }, []);
  // The map and the tap as they are now, read when the selection or the cover
  // changes: an edit's new map, or a second tap on the same road, moves nothing.
  const revealing = useRef<{ map: EditorMap | null; selection: Selection | null }>(null);
  revealing.current = { map, selection };
  const pickedKind = selection?.kind ?? null;
  const pickedId = selection?.id ?? null;
  /** The selection (and controls view) the map last moved for. */
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    const now = revealing.current;
    if (!controls || !now?.map || !now.selection || !cover || cover.bottom === 0) return;
    const key = `${pickedKind}:${pickedId}:${full}`;
    if (revealed.current === key) return;
    revealed.current = key;
    const points = selectionPoints(now.map, now.selection);
    const point = now.selection.tap ?? points[Math.floor(points.length / 2)];
    if (point) controls.reveal(point, cover);
  }, [controls, pickedKind, pickedId, full, cover]);
  // A tapped car is brought out from under its card the same way, where it is
  // when the card opens: once for each car, so the map stays where the player
  // moves it while the card follows the car. A card docked beside the map
  // covers nothing below, but the car may be off the side it took: brought in too.
  const revealedCar = useRef<number | null>(null);
  useEffect(() => {
    if (!controls || carId === null || !cover) return;
    if (revealedCar.current === carId) return;
    revealedCar.current = carId;
    const at = controls.agent(carId);
    if (at) controls.reveal([at.x, at.y], cover);
  }, [controls, carId, cover]);
  /** "Show me" on a car's card: the car it is waiting for gets the card, if it is still on the map. */
  const showCar = useCallback(
    (id: number) => {
      const found = controls?.agent(id);
      if (found) pickCar({ id, kind: found.kind });
    },
    [controls, pickCar],
  );
  // With no card open nothing is covered.
  const carded = selection !== null || build.tool !== null || car !== null || feed;
  useEffect(() => {
    if (carded) return;
    setCover(null);
    revealed.current = null;
    revealedCar.current = null;
  }, [carded]);
  const lastSpeed = useRef<SimSpeed>(1);
  const finishBenchmark = useCallback(() => setBuild((current) => chooseSpeed(current, 0)), []);
  const changeSpeed = useCallback(
    (next: SimSpeed) => {
      if (!controls || bench) return;
      if (next !== 0) lastSpeed.current = next;
      controls.setSpeed(next);
      buildRef.current = chooseSpeed(buildRef.current, next);
      setBuild(buildRef.current);
    },
    [controls],
  );
  /** Take a new Build state: any preview is dropped, and the worker gets its speed. */
  /** The speed to go back to when a fix's price goes, while a fix picked in a card holds the game paused. */
  const fixResume = useRef<SimSpeed | null>(null);
  const applyBuild = useCallback(
    (updated: BuildState) => {
      if (!controls || bench || busy) return;
      cancel();
      let next = updated;
      // Build opening while a fix holds the game paused takes the pause over:
      // Done then goes back to the speed from before the fix, not to paused.
      if (fixResume.current !== null && next.building) {
        if (!buildRef.current.building) next = { ...next, restoreSpeed: fixResume.current };
        fixResume.current = null;
      }
      buildRef.current = next;
      setBuild(next);
      controls.setSpeed(next.speed);
    },
    [controls, busy, cancel],
  );
  const changeTool = useCallback(
    (next: BuildTool | null) => {
      // A tool's card takes the place of a car's, and of the incident list.
      if (next) {
        setCar(null);
        setFeed(false);
      }
      applyBuild(chooseTool(buildRef.current, next));
    },
    [applyBuild],
  );
  /** The card or panel closes; Build, if it is open, stays open. */
  const closePanel = useCallback(() => {
    if (busy) return;
    cancel();
    setSelection(null);
    setCar(null);
    setFeed(false);
    changeTool(null);
  }, [changeTool, busy, cancel]);
  /** Gus's button and G: the incident list opens in the card, in place of whatever was there, or closes. */
  const toggleFeed = useCallback(() => {
    if (busy) return;
    if (feed) {
      setFeed(false);
      return;
    }
    cancel();
    setSelection(null);
    setCar(null);
    changeTool(null);
    setFeed(true);
    // The list says what his bubble said, and more.
    setLine(null);
  }, [busy, feed, cancel, changeTool]);
  /** "Show on map" in the list: go to where it happened, clear of the card. */
  const showPlace = useCallback(
    (at: readonly [number, number]) => controls?.show(at, cover ?? { top: 0, bottom: 0 }),
    [controls, cover],
  );
  // Build (03-components.md › Play bar): the button opens the tray of tools
  // and pauses the game; "Done" closes it and goes back to the speed it had.
  // Done, Escape or B pressed while an edit is on its way to the sim isn't
  // lost: Build closes as soon as the sim has answered.
  const closeWanted = useRef(false);
  const closeBuildNow = useCallback(() => {
    if (!buildRef.current.building) return;
    if (busy) {
      closeWanted.current = true;
      return;
    }
    closeWanted.current = false;
    setSelection(null);
    applyBuild(closeBuild(buildRef.current));
  }, [applyBuild, busy]);
  useEffect(() => {
    if (!busy && closeWanted.current) closeBuildNow();
  }, [busy, closeBuildNow]);
  const toggleBuild = useCallback(() => {
    if (buildRef.current.building) closeBuildNow();
    else applyBuild(openBuild(buildRef.current));
  }, [applyBuild, closeBuildNow]);
  // When the tray closes it takes whatever had the keyboard's focus with it (a
  // tile, or "Build it" in the tool's panel): focus goes to Build, not nowhere.
  const buildButton = useRef<HTMLButtonElement>(null);
  const wasBuilding = useRef(false);
  useEffect(() => {
    const closed = wasBuilding.current && !building;
    wasBuilding.current = building;
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (closed && lost) buildButton.current?.focus({ preventScroll: true });
  }, [building]);
  // Pinned, the tray and the tool in hand stay through one build after
  // another, and the game stays paused, until Done; unpinned, the tray closes
  // after each build. Pin starts on (the maintainer's call, November 12: the
  // handoff has it off, and a fix of several pieces then un-pauses between
  // each). `built` counts the edits the tools have had applied.
  const [pinned, setPinned] = useState(true);
  const closedFor = useRef(0);
  useEffect(() => {
    if (built === closedFor.current) return;
    closedFor.current = built;
    if (!pinned) closeBuildNow();
  }, [built, pinned, closeBuildNow]);

  // The run (C15): a level with goals opens on its brief, paused; when the run
  // ends, the result offers another try on the town as changed.
  const [level, setLevel] = useState<LevelInfo | null>(null);
  const [run, setRun] = useState<RunStatusEvent | null>(null);
  const [started, setStarted] = useState(false);
  const [looking, setLooking] = useState(false);
  const playable = !bench && level !== null && level.goals.length > 0;
  useEffect(() => {
    if (controls && playable && !started) changeSpeed(0);
  }, [controls, playable, started, changeSpeed]);
  const start = useCallback(() => {
    setStarted(true);
    changeSpeed(1);
  }, [changeSpeed]);
  const tryAgain = useCallback(() => {
    if (!controls) return;
    // Paused at the start, ready to build; the money spent stays spent. The
    // rewind goes first: a run that has ended ignores a change of speed (C15).
    setLooking(false);
    setRun(null);
    // A fix being priced goes, and with it its pause: the new run starts paused
    // and stays so, whatever speed the fix would have gone back to.
    fixResume.current = null;
    drop();
    // Nothing of the old run in Gus's bubble while the new one loads.
    setLine(null);
    controls.rewind();
    changeSpeed(0);
  }, [controls, changeSpeed, drop]);
  // The result chip's "Replay to compare": the same rush again from the start,
  // playing at once (the player asked, so the rewind isn't confirmed; 07-flows.md story 1).
  const replay = useCallback(() => {
    tryAgain();
    changeSpeed(1);
  }, [tryAgain, changeSpeed]);
  const over = run?.ended !== undefined;
  // No tool is in hand once a run has ended, whatever was open when it did:
  // no tool's panel, no drawing and no lane picking on the map.
  const tool = over ? null : build.tool;
  const toggleTraffic = useCallback(() => setTraffic((shown) => !shown), []);

  // Rewind (⋯ menu) asks first, with the game paused: the run so far would be
  // lost. `rewinding` is the speed to go back to if the player keeps playing.
  const [rewinding, setRewinding] = useState<SimSpeed | null>(null);
  const askRewind = useCallback(() => {
    // A run that has ended has nothing left to lose.
    if (over) return tryAgain();
    setRewinding(buildRef.current.speed);
    if (buildRef.current.speed !== 0) controls?.setSpeed(0);
  }, [over, tryAgain, controls]);
  const keepPlaying = useCallback(() => {
    if (rewinding) controls?.setSpeed(rewinding);
    setRewinding(null);
  }, [rewinding, controls]);
  const rewindNow = useCallback(() => {
    setRewinding(null);
    tryAgain();
  }, [tryAgain]);
  // The brief waits for the level to be ready: until then the loading veil
  // (and, if the load is slow, its Reload button) must be seen and reachable.
  const briefing = playable && controls !== null && !started && loading === null && !startingOver;
  const resulting = playable && over && !looking;
  /** A dialog is over the game. */
  const modal = briefing || resulting || rewinding !== null || startingOver;

  // More options (B15, decision 69): a menu for what's under a long press or right-click.
  const mapArea = useRef<HTMLElement>(null);
  const [more, setMore] = useState<{ item: Selection; at: Point; area: Point } | null>(null);
  const openMore = useCallback(
    (item: Selection | null, at: Point) => {
      // Nothing can be built once a run has ended.
      if (!item || over) return;
      const area = mapArea.current;
      setMore({ item, at, area: { x: area?.clientWidth ?? 0, y: area?.clientHeight ?? 0 } });
    },
    [over],
  );
  const closeMore = useCallback(() => setMore(null), []);
  // A run that has ended takes no edits (C15). At the moment it ends, any
  // tool is put down and any panel closed, so the player isn't quoted for
  // something that will be refused; after that a tap opens a read-only panel.
  const wasOver = useRef(false);
  useEffect(() => {
    ended.current = over;
    const justEnded = over && !wasOver.current;
    wasOver.current = over;
    if (!justEnded) return;
    setMore(null);
    // The run is over: what Gus was saying about it goes with it.
    setLine(null);
    // Even an edit on its way to the sim is dropped, and its tool put down:
    // the sim will refuse it, and waiting for that would leave the tool open.
    drop();
    setSelection(null);
    setCar(null);
    // Build closes too, at once: `closeBuildNow` would wait for the dropped edit.
    closeWanted.current = false;
    if (buildRef.current.building) {
      buildRef.current = closeBuild(buildRef.current);
      setBuild(buildRef.current);
      controls?.setSpeed(buildRef.current.speed);
    }
  }, [over, drop, controls]);
  const { propose } = roads;
  const chooseMore = useCallback(
    (plan: MorePlan) => {
      if (busy) return;
      // Open the action's tool (or none) without toggling one that's already open.
      if (plan.tool !== buildRef.current.tool) changeTool(plan.tool);
      else cancel();
      // "Remove road" prices the removal at once (inspecting a road does that); the rest price nothing yet.
      if (!inspect(plan.remove ? plan.selection : null)) return;
      setSelection(plan.selection);
      if (plan.proposal) propose(plan.proposal.edits, plan.proposal.valid);
    },
    [busy, changeTool, cancel, inspect, propose],
  );
  // A fix picked in a junction's card (05-interactions.md › What auto-pauses):
  // it is priced in the card's quote row, and the game waits meanwhile. When
  // the price goes (built, or cancelled) the game plays on at the speed it
  // had, unless the player has set the speed since, or Build is open (which
  // pauses in its own right, and takes the fix's pause over: `applyBuild`).
  const pickFix = useCallback(
    (edits: Edit[]) => {
      if (busy || ended.current) return;
      const now = buildRef.current;
      if (!now.building && now.speed !== 0 && fixResume.current === null) {
        fixResume.current = now.speed;
        changeSpeed(0);
      }
      propose(edits, true);
    },
    [busy, changeSpeed, propose],
  );
  useEffect(() => {
    if (active || fixResume.current === null) return;
    const speed = fixResume.current;
    fixResume.current = null;
    const now = buildRef.current;
    if (!now.building && now.speed === 0 && !ended.current) changeSpeed(speed);
  }, [active, changeSpeed]);
  /** A speed the player picks, by the bar or a key: it is theirs, and a fix's pause no longer undoes itself. */
  const pickSpeed = useCallback(
    (next: SimSpeed) => {
      fixResume.current = null;
      changeSpeed(next);
    },
    [changeSpeed],
  );
  /** "Full controls ›" on a tapped junction: its tool, with everything to set. */
  const setUpJunction = useCallback(
    (nodeId: string) => {
      chooseMore({ tool: 'intersections', selection: { kind: 'node', id: nodeId } });
      setFull(true);
    },
    [chooseMore],
  );

  // The hover tooltip (B15, decision 70): after the mouse rests on a road or junction.
  const [tip, setTip] = useState<{ item: Selection; at: Point } | null>(null);
  const tipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tipShown = useRef(false);
  const hoverAt = useCallback((item: Selection | null, at: Point | null) => {
    if (tipTimer.current !== null) clearTimeout(tipTimer.current);
    tipTimer.current = null;
    // Only re-render to hide a tooltip that is showing, not on every mouse move.
    if (tipShown.current) {
      tipShown.current = false;
      setTip(null);
    }
    if (!item || !at) return;
    tipTimer.current = setTimeout(() => {
      tipShown.current = true;
      setTip({ item, at });
    }, tokens.editor.hoverDelayMs);
  }, []);
  useEffect(
    () => () => {
      if (tipTimer.current !== null) clearTimeout(tipTimer.current);
    },
    [],
  );

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      // A dialog over the game takes the keys: no tools or unpausing behind the brief.
      if (modal || opening) return;
      if (event.key === 'Escape') {
        // One thing per press (05-interactions.md): the preview, then the card, then the tray.
        if (active) cancel();
        else if (selection || tool || car || feed) closePanel();
        else closeBuildNow();
        return;
      }
      if (event.key === 'Enter' && active && event.target instanceof HTMLCanvasElement) {
        event.preventDefault();
        confirm();
        return;
      }
      // Ctrl/Cmd+Z undoes, Shift+Ctrl/Cmd+Z redoes; text fields keep their own undo.
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !event.altKey) {
        if (
          event.target instanceof HTMLElement &&
          event.target.closest('input, textarea, [contenteditable="true"]')
        )
          return;
        event.preventDefault();
        // Undo and redo are edits, which a run that has ended refuses.
        if (over) return;
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const typing =
        event.target instanceof HTMLElement &&
        event.target.closest('input, textarea, select, [contenteditable="true"]');
      // Number keys pick tools in the tray's order, opening Build if it is
      // closed; the key of the tool in hand puts it down (B15). B opens and
      // closes Build.
      const digit = Number(event.key);
      if (event.key.length === 1 && digit >= 1 && digit <= toolNames.length && !typing) {
        event.preventDefault();
        const picked = toolNames[digit - 1]!;
        if (!over && (builtTools as readonly string[]).includes(picked)) {
          changeTool(picked as BuildTool);
        }
        return;
      }
      if (event.key.toLowerCase() === 'b' && !typing) {
        event.preventDefault();
        if (!over) toggleBuild();
        return;
      }
      // [ and ] step the speed down and up; T turns the traffic colours off and on.
      if ((event.key === '[' || event.key === ']') && !typing) {
        event.preventDefault();
        if (!over) pickSpeed(stepSpeed(speed, event.key === '[' ? -1 : 1));
        return;
      }
      if (event.key.toLowerCase() === 't' && !typing && !bench) {
        toggleTraffic();
        return;
      }
      // G opens and closes Gus's incident list (05-interactions.md).
      if (event.key.toLowerCase() === 'g' && !typing && !bench) {
        event.preventDefault();
        toggleFeed();
        return;
      }
      if (event.code !== 'Space' || event.repeat) return;
      if (typing || (event.target instanceof HTMLElement && event.target.closest('button'))) return;
      event.preventDefault();
      if (!over) pickSpeed(speed === 0 ? lastSpeed.current : 0);
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [
    pickSpeed,
    changeTool,
    closePanel,
    closeBuildNow,
    toggleBuild,
    selection,
    car,
    tool,
    speed,
    active,
    cancel,
    confirm,
    undo,
    redo,
    modal,
    opening,
    over,
    toggleTraffic,
    toggleFeed,
    feed,
  ]);

  // The tray sits above the play bar; on a landscape phone with a panel open
  // there is no room for it there, and the panel shows it instead (styles.css).
  // Only the play bar's copy has an id, for Build's `aria-controls`.
  const trayOf = (id?: string) =>
    building && (
      <BuildTray
        id={id}
        tool={tool}
        pinned={pinned}
        busy={busy}
        onTool={changeTool}
        onPin={() => setPinned((kept) => !kept)}
      />
    );
  const trayOfTools = trayOf();

  return (
    <div
      className="app-shell"
      data-building={building || undefined}
      data-pulse-build={(emptyLot && !buildOpened) || undefined}
    >
      <header className="hud" aria-label={t('status.label')}>
        <div className="hud-group hud-left">
          <Stars level={playable ? level : null} run={run} />
          <GridlockMeter run={bench ? null : run} />
        </div>
        <div className="hud-group hud-right">
          <Money run={bench ? null : run} />
          <Clock clockS={clockS} paused={!bench && (speed === 0 || rewinding !== null)} />
          <Menu
            disabled={!controls || bench || opening}
            traffic={traffic}
            onTraffic={toggleTraffic}
            canRedo={history.canRedo && !busy && !over}
            onRedo={redo}
            startTimeS={level?.startTimeS ?? null}
            onRewind={askRewind}
          />
        </div>
      </header>
      <div className="play-dock">
        {trayOf(TRAY_ID)}
        <PlayBar
          speed={speed}
          timeOff={!controls || bench || over || opening}
          onSpeed={pickSpeed}
          canUndo={!!controls && !bench && !over && !opening && history.canUndo && !busy}
          canRedo={!!controls && !bench && !over && !opening && history.canRedo && !busy}
          onUndo={undo}
          onRedo={redo}
          building={building}
          buildOff={!controls || bench || over || opening}
          onBuild={toggleBuild}
          buildRef={buildButton}
          trayId={TRAY_ID}
        />
      </div>
      {/*
        Gus: his button opens the incident list. After the play bar in the
        focus order (05-interactions.md). Not in the benchmark, nor before the
        map is up.
      */}
      {controls && !bench && (
        <Suspense fallback={null}>
          {/* He says each line once, from a status that is always there (his bubble is not one). */}
          <GusButton
            open={feed}
            going={going}
            fresh={fresh}
            saying={line}
            map={map}
            onToggle={toggleFeed}
            smug={chip?.kind === 'better'}
          />
          {/* His bubble: not over a dialog, which has the player's attention. */}
          {lineNow && !modal && (
            <GusBubble
              key={lineNow.id}
              line={lineNow}
              map={map}
              onShow={(at) => {
                showPlace(at);
                setLine(null);
              }}
              {...(over
                ? {}
                : {
                    onHelps: (nodeId: string) => {
                      select({ kind: 'node', id: nodeId });
                      setLine(null);
                    },
                  })}
              onDismiss={() => setLine(null)}
            />
          )}
        </Suspense>
      )}
      <main className="map-area" ref={mapArea} aria-label={t('canvas.label')}>
        <Suspense fallback={<div className="map-loading" aria-hidden="true" />}>
          <MapCanvas
            onConnect={setControls}
            onBenchmarkFinish={finishBenchmark}
            bench={bench}
            smoke={smoke}
            onMap={receiveMap}
            onSelect={select}
            selection={selection}
            laneSelection={tool === 'lanes'}
            roadDrawing={tool === 'roads' && !busy}
            preview={roads.preview}
            refusal={refusal}
            onStroke={roads.onStroke}
            traffic={traffic}
            onClock={setClockS}
            autosave={autosave}
            levelSave={levelSave}
            onRestored={showRestored}
            onSaveTrouble={setSaveTrouble}
            map={levelMap}
            onEditReply={onEditReply}
            onMore={openMore}
            onHover={hoverAt}
            onLevel={setLevel}
            onRunStatus={setRun}
            onLoading={noteLoading}
            onHints={setPins}
            onInspected={noteInspected}
            agentSelection={tool === null}
            followedAgent={carId}
            onAgent={pickCar}
            onIncidents={noteIncidents}
            onCompare={onCompare}
          />
        </Suspense>
        {loading && (
          <LoadingVeil
            key={loads}
            // The level's own title, where it has one in the translation file.
            town={
              level && t(level.titleKey as FirstKey) !== level.titleKey
                ? t(level.titleKey as FirstKey)
                : null
            }
            step={loading}
            later={loads > 0}
          />
        )}
        {/* The result chip: in the slot under the HUD, the banners below it (04-screens.md). */}
        {playable && !over && (
          <div className="map-alerts">
            {chip && level && !modal && (
              <Suspense fallback={null}>
                <ResultChip
                  state={chip}
                  map={map}
                  startS={level.startTimeS}
                  onReplay={replay}
                  onUndo={undo}
                />
              </Suspense>
            )}
            <GridlockBanner run={run} />
          </div>
        )}
        {playable && over && looking && <RunOverBar onAgain={tryAgain} />}
        {more && map && (
          <Suspense fallback={null}>
            <MoreMenu
              map={map}
              item={more.item}
              at={more.at}
              area={{ width: more.area.x, height: more.area.y }}
              onChoose={chooseMore}
              onClose={closeMore}
            />
          </Suspense>
        )}
        {tip && map && !more && (
          <div
            className="map-tooltip"
            role="tooltip"
            style={{
              left: tip.at.x + tokens.editor.dragThresholdPoints * 2,
              top: tip.at.y + tokens.editor.dragThresholdPoints * 2,
            }}
          >
            {tooltipText(map, tip.item)}
          </div>
        )}
        <Legend traffic={traffic} disabled={bench} onToggle={toggleTraffic} />
        {/* One toast at a time (03-components.md): what was just undone or redone comes first. */}
        {notice ? (
          <div className="toast" role="status">
            <span>{t(noticeMessage(notice).key, noticeMessage(notice).params)}</span>
          </div>
        ) : saveTrouble ? (
          <div className="toast" role="status">
            <span>{t(`save.trouble.${saveTrouble}`)}</span>
            <button onClick={() => setSaveTrouble(null)}>{t('save.dismiss')}</button>
          </div>
        ) : (
          // A level says its town is back in its brief, which is on screen then; the toast is the demo town's.
          restored &&
          !playable && (
            <div className="toast" role="status">
              <span>{t('toast.restored')}</span>
              <button disabled={!controls} onClick={() => setStartingOver(true)}>
                {t('toast.startOver')}
              </button>
              <button onClick={() => setRestored(false)}>{t('save.dismiss')}</button>
            </div>
          )
        )}
      </main>
      {(selection || tool || car || feed) && (
        <PartBoundary failed={<PanelFailed onClose={closePanel} />}>
          <Suspense fallback={null}>
            <ContextPanel
              // The incident list is a card of its own: switching to it from
              // another opens it afresh, so its title takes the focus and
              // Close gives it back to Gus (or what else opened the list).
              key={selection || tool || car ? 'card' : 'feed'}
              agent={selection || tool ? null : car}
              agentNow={carNow}
              onShowAgent={showCar}
              onShowIncidents={toggleFeed}
              incidents={feed ? incidents : null}
              onShowPlace={showPlace}
              map={map}
              selection={selection}
              tool={tool}
              full={full}
              onFull={setFull}
              onClose={closePanel}
              roads={roads}
              inspected={inspected}
              pinned={pins.some((pin) => pin.nodeId === watched)}
              readOnly={over}
              charged={run?.money !== undefined}
              {...(run?.money === undefined ? {} : { moneyLeft: run.money })}
              tools={trayOfTools}
              onCover={noteCover}
              ask={ask}
              onFix={pickFix}
              onSetUp={setUpJunction}
            />
          </Suspense>
        </PartBoundary>
      )}
      {briefing && level && (
        <Brief
          level={level}
          money={run?.money}
          restored={cameBack}
          onStart={start}
          onStartOver={() => setStartingOver(true)}
        />
      )}
      {startingOver && (
        <StartOverDialog
          level={playable}
          onKeep={() => setStartingOver(false)}
          onStartOver={() => controls?.startOver()}
        />
      )}
      {resulting && run && level && (
        <Result
          level={level}
          run={run}
          clockS={clockS}
          onAgain={tryAgain}
          onLook={() => setLooking(true)}
        />
      )}
      {rewinding !== null && level && (
        <RewindDialog startTimeS={level.startTimeS} onKeep={keepPlaying} onRewind={rewindNow} />
      )}
    </div>
  );
}
