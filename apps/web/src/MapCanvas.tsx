import { useEffect, useRef, useState } from 'react';
import { Application } from 'pixi.js';
import { t, type TranslationKey } from './i18n/play';
import { mapTokens } from './theme/map-tokens';
import { tokens } from './theme/tokens';
import type {
  SimSpeed,
  Edit,
  EditCommand,
  FromWorkerMessage,
  HintPin,
  IncidentEvent,
  InspectedEvent,
  InspectTarget,
  Point,
  QuoteCommand,
  RoadNetwork,
  RunStatusEvent,
} from '@gridlock/contracts';
import type { LevelInfo, VeilStep } from './hud/run-view';
import { SimClient, levelBasis, levelScenario, type LevelMap } from './sim-client';
import { DepartureCounter, frameHash } from './test-hook';
import { MapRenderer } from './rendering/renderer';
import { Autosave } from './save/autosave';
import { indexedDbStore } from './save/idb-store';
import { LevelSave, type LevelSaveFile, type SaveTrouble } from './save/level-save';
import { BENCHMARK_DURATION_SECONDS, Benchmark, type BenchmarkResult } from './bench/stats';
import { Results } from './bench/Results';
import type { EditorMap, Selection } from './editor/selection';
import type { RoadPreview, Stroke } from './editor/roads';
import type { EditReply } from './editor/use-roads';
import type { EventClock } from './editor/incident-log';
import { pinLabel } from './editor/why';
import { mapLookup } from './editor/lookup';
import { editedJunctions, type CompareAction } from './hud/compare-runs';

/** How much one press of + or − zooms: four presses double or halve the map. */
const ZOOM_KEY_STEP = Math.SQRT2 ** 0.5;
/** Request ids of the edits replayed from a level's saved progress: `restore-0`, `restore-1`, … */
const RESTORE_ID = 'restore-';

export interface SimulationControls {
  setSpeed(speed: SimSpeed): void;
  rewind(): void;
  send(command: EditCommand | QuoteCommand): void;
  /**
   * Ask what a junction, a car or a lot is doing now (tap for details). It
   * answers with the question's request id; the sim's answer comes to
   * `onInspected` with the same id.
   */
  inspect(target: InspectTarget): string;
  /**
   * Bring a map point into the part of the map that `clear` leaves (CSS
   * pixels covered at the map's top and bottom): what was tapped must not
   * sit under the card that opened for it.
   */
  reveal(point: readonly [number, number], clear: { top: number; bottom: number }): void;
  /**
   * Go to a map point: put it in the middle of the part of the map that
   * `clear` leaves, at the zoom the map has ("Show on map" in the incident list).
   */
  show(point: readonly [number, number], clear: { top: number; bottom: number }): void;
  /** A car or walker on the map now: its kind and where it is, in map metres; null once it has gone. */
  agent(id: number): { kind: number; x: number; y: number } | null;
  /** Forget the saved town and reload the level as it ships (decision 63's "Start over"). */
  startOver(): void;
}

export function MapCanvas({
  onConnect,
  onBenchmarkFinish,
  bench = false,
  smoke = false,
  onMap,
  onSelect,
  selection,
  laneSelection,
  roadDrawing,
  preview,
  onStroke,
  onEditReply,
  traffic = true,
  onClock,
  autosave = false,
  levelSave = false,
  onRestored,
  onSaveTrouble,
  map,
  onMore,
  onHover,
  onLevel,
  onRunStatus,
  onLoading,
  onHints,
  onInspected,
  agentSelection = false,
  followedAgent = null,
  onAgent,
  refusal = null,
  onIncidents,
  onCompare,
}: {
  onConnect: (controls: SimulationControls | null) => void;
  onBenchmarkFinish?: () => void;
  bench?: boolean;
  smoke?: boolean;
  onMap: (map: EditorMap) => void;
  onSelect: (selection: Selection | null) => void;
  selection: Selection | null;
  laneSelection: boolean;
  roadDrawing: boolean;
  preview: RoadPreview | null;
  onStroke: (stroke: Stroke | null, finished: boolean) => void;
  onEditReply: (message: EditReply) => void;
  /** Congestion colours on the map (the "Traffic" toggle). */
  traffic?: boolean;
  /** The game clock (C3's `clockS`), called once per game minute. */
  onClock?: (clockS: number) => void;
  /** Save the edited town on the device and bring it back on launch (B13). */
  autosave?: boolean;
  /**
   * Keep a level's edits on the device and play them again on launch, so its
   * town and the money spent on it come back together (`save/level-save.ts`).
   * For a level with money, in place of `autosave`.
   */
  levelSave?: boolean;
  /** Called when the level started from a saved town, or its saved edits were played again. */
  onRestored?: () => void;
  /** A level's progress isn't being saved: another tab is saving it, or a write failed. */
  onSaveTrouble?: (trouble: SaveTrouble) => void;
  /** Another map than the page's usual one (`?map=blank`). */
  map?: LevelMap;
  /** More options for what's under a long press or right-click (B15); `at` is in canvas points. */
  onMore?: (item: Selection | null, at: { x: number; y: number }) => void;
  /** What a resting mouse is over, for the tooltip (B15); null when it moves off the map. */
  onHover?: (item: Selection | null, at: { x: number; y: number } | null) => void;
  /** The level's title, goals and budget, once, when the map starts. */
  onLevel?: (level: LevelInfo) => void;
  /** Where the run stands (C15): each `runStatus` from the worker. */
  onRunStatus?: (status: RunStatusEvent) => void;
  /**
   * How far a load has got (C14's `loadProgress`), for the loading veil: the
   * step it is on (`saved` while a level's saved edits are played again),
   * then null once the map is ready (or could not open).
   */
  onLoading?: (step: VeilStep | null) => void;
  /** The junctions the sim flags now (C12's `hints`): the whole list, whenever it changes. */
  onHints?: (pins: readonly HintPin[]) => void;
  /** The answer to an `inspect`, with the request id of its question. */
  onInspected?: (answer: InspectedEvent) => void;
  /** A tap on a car or a walker picks it, before the junction or road under it (off while a tool is in hand). */
  agentSelection?: boolean;
  /** The car or walker a card is open for: a ring follows it on the map. */
  followedAgent?: number | null;
  /** A car or walker was tapped. */
  onAgent?: (agent: { id: number; kind: number }) => void;
  /**
   * The edit on show can't be built (05-interactions.md › Snapping and
   * preview): its preview turns red, and where the sim says at what place
   * (`at`, in map metres), a tag there names the reason in a word or two
   * (`tag`, the string's key). The card says the same in full. Keep the same
   * object while nothing changes.
   */
  refusal?: { at: Point | null; tag: TranslationKey } | null;
  /**
   * Incident events as they happen (C8), with the clock and tick of the frame
   * that brought them (each event's own time follows from its tick) and when
   * the run starts; `null` when a new run begins, and the old run's
   * incidents are no more. Must be a stable callback.
   */
  onIncidents?: (events: readonly IncidentEvent[] | null, clock: EventClock) => void;
  /**
   * For the result chip (C12): a new run began, a whole game minute's trips
   * through each junction are in, or the player's edit (or undo, or redo)
   * was applied, with the junctions it touched. Must be a stable callback.
   */
  onCompare?: (action: CompareAction) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<MapRenderer | null>(null);
  const editor = useRef({ selection, laneSelection, roadDrawing, preview, onStroke, traffic });
  const clock = useRef(onClock);
  const incidents = useRef(onIncidents);
  const restoredRef = useRef(onRestored);
  const saveTrouble = useRef(onSaveTrouble);
  const more = useRef(onMore);
  const hover = useRef(onHover);
  const levelRef = useRef(onLevel);
  const runStatus = useRef(onRunStatus);
  const loading = useRef(onLoading);
  const hints = useRef(onHints);
  const compare = useRef(onCompare);
  const inspected = useRef(onInspected);
  const agentTapped = useRef(onAgent);
  // The cars side of what the map is told: taps pick them, and a ring follows one.
  const cars = useRef({ agentSelection, followedAgent });
  useEffect(() => {
    clock.current = onClock;
    incidents.current = onIncidents;
    restoredRef.current = onRestored;
    saveTrouble.current = onSaveTrouble;
    more.current = onMore;
    hover.current = onHover;
    levelRef.current = onLevel;
    runStatus.current = onRunStatus;
    loading.current = onLoading;
    hints.current = onHints;
    compare.current = onCompare;
    inspected.current = onInspected;
    agentTapped.current = onAgent;
  }, [
    onClock,
    onIncidents,
    onRestored,
    onSaveTrouble,
    onMore,
    onHover,
    onLevel,
    onRunStatus,
    onLoading,
    onHints,
    onCompare,
    onInspected,
    onAgent,
  ]);
  useEffect(() => {
    editor.current = { selection, laneSelection, roadDrawing, preview, onStroke, traffic };
    if (rendererRef.current) {
      rendererRef.current.select(selection);
      rendererRef.current.laneSelection = laneSelection;
      rendererRef.current.roadDrawing = roadDrawing;
      rendererRef.current.preview(preview);
      rendererRef.current.showCongestion = traffic;
    }
  }, [selection, laneSelection, roadDrawing, preview, onStroke, traffic]);
  useEffect(() => {
    cars.current = { agentSelection, followedAgent };
    if (rendererRef.current) {
      rendererRef.current.agentSelection = agentSelection;
      rendererRef.current.followed = followedAgent;
    }
  }, [agentSelection, followedAgent]);
  // A refused edit: the preview in red, and the tag kept on its place as the map moves.
  const tag = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const renderer = rendererRef.current;
    if (renderer) {
      renderer.refusedPreview = refusal !== null;
      renderer.preview(editor.current.preview);
    }
    const at = refusal?.at;
    const element = tag.current;
    if (!at || !element) return;
    let frame = 0;
    let placed = '';
    const place = () => {
      const point = rendererRef.current?.screenPoint(at[0], at[1]);
      const next = point ? `translate(${point.x}px, ${point.y}px)` : placed;
      // Written only when the map has moved: a style write a frame is not free.
      if (next !== placed) element.style.transform = placed = next;
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [refusal]);
  const [failed, setFailed] = useState(false);
  const [simFailed, setSimFailed] = useState(false);
  const [seconds, setSeconds] = useState(BENCHMARK_DURATION_SECONDS);
  const [result, setResult] = useState<BenchmarkResult | null>(null);
  const [announcement, setAnnouncement] = useState('');
  // The hint pins in words (the canvas is one picture to a keyboard or a screen reader).
  const [pinList, setPinList] = useState<{ nodeId: string; label: string }[]>([]);

  useEffect(() => {
    const host = container.current;
    if (!host) return;
    const app = new Application();
    let disposed = false;
    let initialized = false;
    let observer: ResizeObserver | undefined;
    let renderer: MapRenderer | undefined;
    let client: SimClient | undefined;
    const benchmark = new Benchmark();
    let agentCount = 0;
    let announcedStart = false;
    let clockMinute = Number.NaN;
    let inspects = 0;
    const level = levelScenario(bench, smoke, map, window.location.search);
    // A level with goals waits, paused, behind its brief: the pause goes to
    // the worker with every load, so no tick can run before the player presses Start.
    const startPaused = !bench && level.goals.length > 0;
    levelRef.current?.({
      titleKey: level.titleKey,
      briefKey: level.titleKey.replace(/\.title$/, '.brief'),
      goals: level.goals,
      budget: level.budget,
      startTimeS: level.startTimeS,
    });
    // Smoke runs only: the G1 gate test's hook (B16, decision 65).
    const departures = new DepartureCounter();
    let stepped: ((result: { tick: number; hash: string }) => void) | null = null;
    // A rewind answers `ready` and then a frame of the new run; it resolves on that frame.
    let rewound: ((tick: number) => void) | null = null;
    let rewoundReady = false;
    const saves = autosave ? new Autosave(indexedDbStore(), level) : null;
    // A level's progress: its edits, kept as they are applied and played again on launch.
    const progress = levelSave
      ? new LevelSave(indexedDbStore<LevelSaveFile>(), levelBasis(level), (trouble) =>
          saveTrouble.current?.(trouble),
        )
      : null;
    /** Edits sent and not yet answered, by request id: what a `mapChanged` then applied. */
    const sent = new Map<string, Edit[]>();
    /** The road network as the worker last sent it: what the next edit applies to. */
    let network: RoadNetwork | null = null;
    const flushSaves = () => {
      void saves?.flush();
      void progress?.flush();
    };
    // Arrow keys pan (B15); Shift pans further. Fields and menus keep their own arrows.
    const panKeys: Record<string, [number, number]> = {
      ArrowLeft: [1, 0],
      ArrowRight: [-1, 0],
      ArrowUp: [0, 1],
      ArrowDown: [0, -1],
    };
    // + and − zoom about the middle of the map (05-interactions.md); = is + without Shift.
    const zoomKeys: Record<string, number> = {
      '+': ZOOM_KEY_STEP,
      '=': ZOOM_KEY_STEP,
      '-': 1 / ZOOM_KEY_STEP,
      _: 1 / ZOOM_KEY_STEP,
    };
    const panWithKeys = (event: KeyboardEvent) => {
      const direction = panKeys[event.key];
      const zoom = zoomKeys[event.key];
      if ((!direction && !zoom) || event.altKey || event.ctrlKey || event.metaKey) return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('input, select, textarea, [role="menu"], [contenteditable="true"]')
      )
        return;
      // A dialog over the game takes the keys: the map behind it is inert.
      if (host.closest('[inert]')) return;
      event.preventDefault();
      if (zoom) {
        rendererRef.current?.zoom(zoom);
        return;
      }
      if (!direction) return;
      const step = tokens.editor.panStepPoints * (event.shiftKey ? 4 : 1);
      rendererRef.current?.pan(direction[0] * step, direction[1] * step);
    };
    const flushWhenHidden = () => {
      if (document.visibilityState === 'hidden') flushSaves();
    };

    async function initialize(host: HTMLDivElement) {
      await app.init({
        background: mapTokens.color.background,
        resizeTo: host,
        resolution: window.devicePixelRatio || 1,
        autoDensity: true,
        autoStart: true,
      });
      initialized = true;
      // React StrictMode may clean up while the renderer initializes asynchronously.
      if (disposed) {
        app.destroy(true, { children: true });
        return;
      }
      app.canvas.setAttribute('role', 'img');
      app.canvas.setAttribute('aria-label', t('canvas.label'));
      app.canvas.tabIndex = 0;
      // First in its box, so the pins in words (below) come right after the map for the Tab key.
      host.insertBefore(app.canvas, host.firstChild);
      renderer = new MapRenderer(
        app,
        bench,
        bench
          ? (now) => {
              const update = benchmark.tick(now);
              if (!update) return;
              setSeconds(update.seconds);
              if (update.result) {
                setAnnouncement(t('bench.finished'));
                onBenchmarkFinish?.();
                setResult({
                  ...update.result,
                  agentCount,
                  pixelRatio: app.renderer.resolution,
                  width: app.screen.width,
                  height: app.screen.height,
                  userAgent: navigator.userAgent,
                });
                client!.post({ type: 'setSpeed', speed: 0 });
                renderer!.setSpeed(0);
              }
            }
          : undefined,
        onSelect,
        (stroke, finished) => editor.current.onStroke(stroke, finished),
        (item, at) => more.current?.(item, at),
        (item, at) => hover.current?.(item, at),
      );
      rendererRef.current = renderer;
      renderer.select(editor.current.selection);
      renderer.laneSelection = editor.current.laneSelection;
      renderer.roadDrawing = editor.current.roadDrawing;
      renderer.showCongestion = editor.current.traffic;
      renderer.agentSelection = cars.current.agentSelection;
      renderer.followed = cars.current.followedAgent;
      renderer.onAgent = (agent) => agentTapped.current?.(agent);
      const restored = saves ? await saves.restore() : null;
      // A level's saved edits, to play again once it has loaded; `replaying`
      // is the next one to send, or -1 when there are none (left). Until they
      // are all back, nothing else reaches the worker (see `onConnect` below):
      // an edit, a rewind or a running clock in between would leave a town
      // and a bill that the saved list no longer describes.
      const saved = progress ? await progress.restore() : [];
      let replaying = saved.length > 0 ? 0 : -1;
      /** The level's first `ready` is in: the save has been checked against its roads. */
      let opened = false;
      const replayNext = () => {
        client!.post({
          type: 'edit',
          requestId: `${RESTORE_ID}${replaying}`,
          edits: saved[replaying]!,
        });
      };
      /**
       * The saved edits no longer fit the level, or the worker failed on
       * them: forget them and start the level as it ships, on a fresh worker
       * (this one may hold half a town).
       */
      const abandonReplay = (why: string) => {
        console.warn(`Saved progress not restored: ${why}`);
        replaying = -1;
        void progress?.clear();
        client?.destroy();
        client = new SimClient(receive, level, startPaused);
      };
      if (disposed) return;
      // Until the worker accepts it; a saved town it refuses is forgotten.
      let restoring = restored !== null;
      const receive = (message: FromWorkerMessage) => {
        if (disposed) return;
        switch (message.type) {
          case 'loadProgress':
            loading.current?.(message.step);
            break;
          case 'ready':
            // The level is up. Its save, if any, must have been made on these
            // same roads (the map behind a level can change with the game).
            if (!opened) {
              opened = true;
              if (progress && !progress.fits(message.network ?? null)) replaying = -1;
            }
            // If it has saved edits, the veil stays while they are played
            // again (the first `ready` only: a rewind keeps the town as edited).
            if (replaying === 0) {
              loading.current?.('saved');
              replayNext();
            } else loading.current?.(null);
            // After a `ready` nothing is pinned until the worker says so (C12).
            host.dataset.hintPins = '';
            setPinList([]);
            hints.current?.([]);
            // A new run: the last one's incidents are no more.
            incidents.current?.(null, { clockS: 0, tick: 0, clockScale: 1 });
            network = message.network ?? null;
            compare.current?.({ kind: 'newRun' });
            if (restoring) {
              restoring = false;
              restoredRef.current?.();
            }
            agentCount = message.agentCount;
            renderer!.ready(message.laneGraph, message.network);
            onMap(renderer!.getMap()!);
            host.dataset.nodeCount = String(message.network?.nodes.length ?? 0);
            if (bench) client!.post({ type: 'setSpeed', speed: 1 });
            departures.reset();
            rewoundReady = rewound !== null;
            break;
          case 'mapChanged': {
            const before = network;
            network = message.network;
            // Cars an edit removes didn't finish trips.
            departures.reset();
            saves?.changed(message.network, message.laneGraph);
            renderer!.ready(message.laneGraph, message.network, false);
            // A pinned junction the edit removed has no pin on the map, and none in words.
            setPinList((list) => {
              const { nodes } = mapLookup(renderer!.getMap()!);
              return list.every((pin) => nodes.has(pin.nodeId))
                ? list
                : list.filter((pin) => nodes.has(pin.nodeId));
            });
            onMap(renderer!.getMap()!);
            host.dataset.nodeCount = String(message.network.nodes.length);
            host.dataset.mapChanges = String(Number(host.dataset.mapChanges ?? 0) + 1);
            if (message.requestId.startsWith(RESTORE_ID)) {
              // One saved batch is back, with the worker's own inverse; send the next, or finish.
              progress?.replayed(saved[replaying]!, message.inverse);
              replaying++;
              if (replaying < saved.length) replayNext();
              else {
                replaying = -1;
                loading.current?.(null);
                restoredRef.current?.();
              }
              break;
            }
            // The player's own edit: keep it for next time, and tell the result chip where it was.
            const edits = sent.get(message.requestId);
            sent.delete(message.requestId);
            if (edits) {
              progress?.applied(edits, message.inverse);
              compare.current?.({
                kind: 'edited',
                touched: editedJunctions(edits, before, message.network),
                // Undo sends its edits as `undo-…` (editor/use-history.ts).
                undo: message.requestId.startsWith('undo-'),
              });
            }
            onEditReply(message);
            break;
          }
          case 'quoted':
            onEditReply(message);
            break;
          case 'editRejected':
            sent.delete(message.requestId);
            if (message.requestId.startsWith(RESTORE_ID)) {
              abandonReplay(message.detail ?? message.reason);
              break;
            }
            onEditReply(message);
            break;
          case 'frame':
            host.dataset.simTick = String(message.tick);
            benchmark.firstFrame(performance.now());
            if (bench && !announcedStart) {
              announcedStart = true;
              setAnnouncement(t('bench.started'));
            }
            renderer!.frame(message);
            if (message.incidents) {
              incidents.current?.(message.incidents, {
                clockS: message.clockS ?? 0,
                tick: message.tick,
                clockScale: level.clockScale ?? 1,
                ...(level.startTimeS === undefined ? {} : { startS: level.startTimeS }),
              });
            }
            if (message.clockS !== undefined && Math.floor(message.clockS / 60) !== clockMinute) {
              clockMinute = Math.floor(message.clockS / 60);
              clock.current?.(message.clockS);
            }
            if (smoke) {
              departures.frame(message);
              if (rewound && rewoundReady) {
                rewound(message.tick);
                rewound = null;
                rewoundReady = false;
              } else if (stepped) {
                stepped({ tick: message.tick, hash: frameHash(message) });
                stepped = null;
              }
            }
            break;
          case 'error':
            if (restoring) {
              // The save was refused, or the worker failed loading it: forget the
              // save and start the shipped level on a fresh worker (a crashed one
              // can't load anything). A second failure takes the normal path.
              restoring = false;
              console.warn(`Saved town not loaded: ${message.message}`);
              void saves?.clear();
              client?.destroy();
              client = new SimClient(receive, level, startPaused);
            } else if (replaying >= 0) {
              // A saved batch the worker can't even read (it answers with an
              // error that names no request), or a worker that failed on one.
              abandonReplay(message.message);
            } else if (message.fatal) {
              loading.current?.(null);
              setSimFailed(true);
              onConnect(null);
              client?.destroy();
              app.stop();
            } else console.warn(message.message);
            break;
          case 'stats':
            benchmark.stats(message);
            break;
          case 'hints':
            renderer!.hints(message.pins);
            // For tests: each pinned junction with what its pin says.
            host.dataset.hintPins = message.pins
              .map((pin) => `${pin.nodeId}:${pin.cause?.kind ?? 'busy'}`)
              .join(' ');
            setPinList(
              message.pins.map((pin) => ({
                nodeId: pin.nodeId,
                label: pinLabel(renderer!.getMap()!, pin),
              })),
            );
            hints.current?.(message.pins);
            break;
          case 'inspected':
            inspected.current?.(message);
            break;
          case 'junctionDelays':
            compare.current?.({ kind: 'minute', event: message });
            break;
          case 'runStatus':
            host.dataset.runEnded = message.ended?.reason ?? '';
            host.dataset.gridlock = String(message.gridlock);
            runStatus.current?.(message);
            break;
        }
      };
      client = new SimClient(receive, restored ?? level, startPaused);
      document.addEventListener('visibilitychange', flushWhenHidden);
      if (!bench) window.addEventListener('keydown', panWithKeys);
      window.addEventListener('pagehide', flushSaves);
      if (smoke) {
        // The test hooks keep to the replay's rule too: no tick or rewind between saved batches.
        const notReplaying = () =>
          replaying >= 0 ? Promise.reject(new Error('saved edits are being played again')) : null;
        window.gridlockTest = {
          step: (ticks) =>
            notReplaying() ??
            new Promise((resolve) => {
              stepped = resolve;
              client!.post({ type: 'step', ticks });
            }),
          rewind: () =>
            notReplaying() ??
            new Promise((resolve) => {
              rewound = resolve;
              client!.post({ type: 'rewind' });
            }),
          fit: (clear) => renderer!.fit(clear),
          show: (x, y, clear) => renderer!.show(x, y, clear),
          screenPoint: (x, y) => renderer!.screenPoint(x, y),
          pins: () => renderer!.pinPoints(),
          agents: () => renderer!.agentPoints(),
          departed: () => departures.count,
          scenery: () => renderer!.sceneryCounts(),
        };
      }
      onConnect({
        send: (command) => {
          if (bench || replaying >= 0) return;
          // Remember an edit until the worker answers: if it is applied, it is
          // saved, and the result chip hears where it was.
          if (command.type === 'edit') sent.set(command.requestId, command.edits);
          client!.post(command);
        },
        inspect: (target) => {
          const requestId = `inspect-${inspects++}`;
          if (!bench) client!.post({ type: 'inspect', requestId, target });
          return requestId;
        },
        reveal: (point, clear) => renderer!.reveal(point, clear),
        show: (point, clear) => renderer!.show(point[0], point[1], clear),
        agent: (id) => renderer!.agent(id),
        setSpeed: (speed) => {
          // While saved edits are played again the clock stays stopped.
          if (bench || (replaying >= 0 && speed !== 0)) return;
          renderer!.setSpeed(speed);
          client!.post({ type: 'setSpeed', speed });
        },
        rewind: () => {
          if (bench || replaying >= 0) return;
          client!.post({ type: 'rewind' });
        },
        startOver: () => {
          void Promise.all([saves?.clear(), progress?.clear()]).then(() =>
            window.location.reload(),
          );
        },
      });
      observer = new ResizeObserver(() => {
        app.resize();
        renderer!.resize();
      });
      observer.observe(host);
      app.render();
    }

    void initialize(host).catch(() => {
      if (!disposed) {
        loading.current?.(null);
        setFailed(true);
        onConnect(null);
        client?.destroy();
        if (initialized) app.stop();
      }
    });

    return () => {
      disposed = true;
      if (smoke) delete window.gridlockTest;
      flushSaves();
      document.removeEventListener('visibilitychange', flushWhenHidden);
      window.removeEventListener('keydown', panWithKeys);
      window.removeEventListener('pagehide', flushSaves);
      onConnect(null);
      client?.destroy();
      observer?.disconnect();
      renderer?.destroy();
      rendererRef.current = null;
      if (initialized) app.destroy(true, { children: true });
    };
  }, [
    onConnect,
    onBenchmarkFinish,
    bench,
    smoke,
    autosave,
    levelSave,
    map,
    onMap,
    onSelect,
    onEditReply,
  ]);

  return (
    <div className="map-canvas" ref={container}>
      {/* Seen, not read out: the card's refusal says it in full to a screen reader. */}
      {refusal?.at && (
        <p className="refusal-tag" ref={tag} aria-hidden="true">
          <span>{t(refusal.tag)}</span>
        </p>
      )}
      {bench && !result && !failed && !simFailed && (
        <p className="bench-running">{t('bench.running', { seconds })}</p>
      )}
      {bench && (
        <span className="bench-announcement" aria-live="polite" aria-atomic="true">
          {announcement}
        </span>
      )}
      {pinList.length > 0 && (
        <nav className="pin-list" aria-label={t('pins.label')}>
          <ul>
            {pinList.map((pin) => (
              <li key={pin.nodeId}>
                <button onClick={() => onSelect({ kind: 'node', id: pin.nodeId })}>
                  {pin.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {result && <Results result={result} />}
      {(failed || simFailed) && (
        <p role="alert" className="canvas-message">
          {t(simFailed ? 'simulation.error' : 'canvas.error')}
        </p>
      )}
    </div>
  );
}
