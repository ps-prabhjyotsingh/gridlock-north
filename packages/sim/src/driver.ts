import {
  AGENT_FRAME_STRIDE,
  PROTOCOL_VERSION,
  SIM_TICK_HZ,
  ToWorkerMessageSchema,
  type EditCommand,
  type FromWorkerMessage,
  type LoadProgressEvent,
  type QuoteCommand,
  type Scenario,
  type SimSpeed,
} from '@gridlock/contracts';
import { EditFailure } from './network-edits';
import { Session } from './session';
import type { Simulation } from './simulation';

const TICK_MS = 1000 / SIM_TICK_HZ;
/** Most ticks run in one pump; beyond this the driver drops time rather than spiral. */
const MAX_TICKS_PER_PUMP = 8;
/** Longest real-time gap one pump catches up on (for example after a background tab). */
const MAX_CATCH_UP_MS = 250;
const STATS_INTERVAL_MS = 1000;
/** A run status goes out at least this often while ticks run (C15). */
const RUN_STATUS_TICKS = 10;

/** What the driver needs from its environment: a worker scope in the app, a fake in tests. */
export interface DriverHost {
  post(message: FromWorkerMessage, transfer: Transferable[]): void;
  now(): number;
}

/**
 * Runs a Session in real time for the worker: handles protocol commands,
 * converts elapsed time into fixed ticks at the chosen speed, and posts frames.
 * Edits and quotes are answered at once, between ticks, in arrival order.
 * Call `pump()` frequently (every ~16 ms).
 */
export class SimDriver {
  private readonly host: DriverHost;
  private session: Session | null = null;
  private speed: SimSpeed = 1;
  private lastPumpMs: number | null = null;
  private backlogMs = 0;
  private statsStartMs = 0;
  private statsTicks = 0;
  private statsStepMsTotal = 0;
  private statsStepMsMax = 0;
  /** The hint pins last sent, as JSON, to send them again only when they change. */
  private sentPins = '[]';
  /** The tick of the last run status sent, and whether the one that ends the run has gone. */
  private statusTick = 0;
  private sentEnd = false;

  constructor(host: DriverHost) {
    this.host = host;
  }

  private get sim(): Simulation | null {
    return this.session?.sim ?? null;
  }

  handle(raw: unknown): void {
    const parsed = ToWorkerMessageSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      this.post({
        type: 'error',
        message: `Invalid message: ${issue ? `${issue.path.join('.')} ${issue.message}` : 'unknown'}`,
        fatal: false,
      });
      return;
    }
    const message = parsed.data;
    switch (message.type) {
      case 'load':
        this.load(message.scenario);
        break;
      case 'setSpeed':
        // A run that has ended keeps its speed for the run a rewind starts (C15).
        if (this.session?.ended) break;
        this.speed = message.speed;
        this.lastPumpMs = null;
        this.backlogMs = 0;
        break;
      case 'rewind':
        // A rewind after edits restarts on the edited map (decided 2026-10-29).
        if (this.session) this.start(this.session.restart(this.progress));
        break;
      case 'step':
        if (!this.sim) {
          this.post({ type: 'error', message: 'Nothing loaded to step', fatal: false });
          break;
        }
        // A run that has ended runs no more ticks (C15).
        if (this.session?.ended) break;
        for (let t = 0; t < message.ticks && !this.session?.ended; t++) this.timedStep();
        this.postFrame();
        break;
      case 'edit':
      case 'quote':
        this.editOrQuote(message);
        break;
      case 'inspect':
        // Tap for details (decision 23): answered at once, between ticks.
        this.post({
          type: 'inspected',
          requestId: message.requestId,
          tick: this.sim?.currentTick ?? 0,
          result: this.session ? this.session.inspect(message.target) : { kind: 'gone' },
        });
        break;
    }
  }

  /** Loading steps for the app's loading veil (C14). */
  private readonly progress = (step: LoadProgressEvent['step']): void => {
    this.post({ type: 'loadProgress', step });
  };

  pump(): void {
    const now = this.host.now();
    if (!this.sim || this.speed === 0 || this.session?.ended) {
      this.lastPumpMs = now;
      return;
    }
    if (this.lastPumpMs === null) {
      this.lastPumpMs = now;
      this.statsStartMs = now;
      return;
    }
    this.backlogMs += Math.min(now - this.lastPumpMs, MAX_CATCH_UP_MS) * this.speed;
    this.lastPumpMs = now;

    let ticks = 0;
    while (this.backlogMs >= TICK_MS && ticks < MAX_TICKS_PER_PUMP && !this.session!.ended) {
      this.timedStep();
      this.backlogMs -= TICK_MS;
      ticks++;
    }
    if (this.backlogMs >= TICK_MS) this.backlogMs = 0;
    if (ticks > 0) this.postFrame();
    if (now - this.statsStartMs >= STATS_INTERVAL_MS) this.postStats(now);
  }

  private load(scenario: Scenario): void {
    let session: Session;
    try {
      session = new Session(scenario, undefined, this.progress);
    } catch (error) {
      this.session = null;
      this.post({
        type: 'error',
        message: error instanceof Error ? error.message : String(error),
        fatal: true,
      });
      return;
    }
    this.start(session);
  }

  private start(session: Session): void {
    this.session = session;
    this.lastPumpMs = null;
    this.backlogMs = 0;
    // After every `ready` the app's list of hint pins is empty until told otherwise.
    this.sentPins = '[]';
    this.resetStats(this.host.now());
    this.post({
      type: 'ready',
      protocol: PROTOCOL_VERSION,
      scenarioId: session.scenario.id,
      laneGraph: session.laneGraph,
      ...(session.network ? { network: session.network } : {}),
      tickHz: SIM_TICK_HZ,
      agentCount: session.sim.agentCount,
    });
    this.sentEnd = false;
    // The frame, then where the run stands: after every `ready` (C15).
    this.postFrame();
    this.postStatus();
  }

  /** Where the run stands (C15). */
  private postStatus(): void {
    const session = this.session!;
    this.statusTick = session.sim.currentTick;
    if (session.ended) this.sentEnd = true;
    this.post({ type: 'runStatus', ...session.status() });
  }

  private editOrQuote(message: EditCommand | QuoteCommand): void {
    const { requestId } = message;
    try {
      if (!this.session) throw new EditFailure('no_network', 0, 'Nothing is loaded');
      if (message.type === 'quote') {
        this.post({ type: 'quoted', requestId, cost: this.session.quote(message.edits) });
        return;
      }
      const outcome = this.session.edit(message.edits);
      this.post({ type: 'mapChanged', requestId, ...outcome });
      // The money changed: say so right after `mapChanged` (C15).
      this.postStatus();
      // Lane indices changed with the graph: send cars on the new lanes now, even while paused.
      this.postFrame();
    } catch (error) {
      const failure =
        error instanceof EditFailure
          ? error
          : new EditFailure(
              'invalid_network',
              0,
              error instanceof Error ? error.message : 'Unknown',
            );
      this.post({
        type: 'editRejected',
        requestId,
        reason: failure.reason,
        editIndex: failure.editIndex,
        detail: failure.message,
        ...(failure.at ? { conflictPoint: failure.at } : {}),
      });
    }
  }

  private timedStep(): void {
    const session = this.session!;
    const started = this.host.now();
    session.step();
    const ms = this.host.now() - started;
    this.statsTicks++;
    this.statsStepMsTotal += ms;
    if (ms > this.statsStepMsMax) this.statsStepMsMax = ms;
    // Where the run stands (C15): every 10 ticks, however many ticks one
    // command or pump runs, and at the tick the run ends.
    const ending = session.ended !== null && !this.sentEnd;
    if (ending || session.sim.currentTick - this.statusTick >= RUN_STATUS_TICKS) this.postStatus();
  }

  private postFrame(): void {
    const sim = this.sim!;
    const agents = new Float32Array(sim.agentCount * AGENT_FRAME_STRIDE);
    const laneSignals = new Uint8Array(sim.laneCount);
    const laneCongestion = new Uint8Array(sim.laneCount);
    sim.writeFrame(agents, laneSignals, laneCongestion);
    // Incident events since the last frame (C8); absent when there were none.
    const incidents = sim.takeIncidents();
    this.post(
      {
        type: 'frame',
        tick: sim.currentTick,
        simTimeS: sim.simTimeS,
        clockS: this.session!.clockS,
        agentCount: sim.agentCount,
        agents: agents.buffer,
        laneSignals: laneSignals.buffer,
        laneCongestion: laneCongestion.buffer,
        ...(incidents.length > 0 ? { incidents } : {}),
      },
      [agents.buffer, laneSignals.buffer, laneCongestion.buffer],
    );
    // Hint pins (C12): the whole list, whenever it changes.
    const pins = JSON.stringify(sim.hintPins);
    if (pins !== this.sentPins) {
      this.sentPins = pins;
      this.post({ type: 'hints', tick: sim.currentTick, pins: structuredClone([...sim.hintPins]) });
    }
    // Each whole game minute's trip delays (C12), in order, once that minute is over.
    for (const event of this.session!.takeJunctionDelays()) this.post(event);
  }

  private postStats(now: number): void {
    const sim = this.sim!;
    const seconds = (now - this.statsStartMs) / 1000;
    this.post({
      type: 'stats',
      tick: sim.currentTick,
      agentCount: sim.agentCount,
      stepMsAvg: this.statsTicks > 0 ? this.statsStepMsTotal / this.statsTicks : 0,
      stepMsMax: this.statsStepMsMax,
      ticksPerSecond: seconds > 0 ? this.statsTicks / seconds : 0,
    });
    this.resetStats(now);
  }

  private resetStats(now: number): void {
    this.statsStartMs = now;
    this.statsTicks = 0;
    this.statsStepMsTotal = 0;
    this.statsStepMsMax = 0;
  }

  private post(message: FromWorkerMessage, transfer: Transferable[] = []): void {
    this.host.post(message, transfer);
  }
}
