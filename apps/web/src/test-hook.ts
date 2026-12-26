import { AGENT_FRAME_STRIDE, type FrameEvent } from '@gridlock/contracts';

/**
 * What smoke runs (`?smoke=1`) expose on `window.gridlockTest` for the G1
 * gate test (B16, decision 65). Never present in normal play.
 */
export interface TestHook {
  /** Run exactly `ticks` sim ticks (pause first) and answer the frame's tick and hash. */
  step(ticks: number): Promise<{ tick: number; hash: string }>;
  /** Rewind (the same seed, on the map as edited); resolves with the new run's first tick. */
  rewind(): Promise<number>;
  /** Show the whole map, so every map point is on screen; `clear` keeps it off the canvas's covered top and bottom (CSS pixels). */
  fit(clear?: { top: number; bottom: number }): void;
  /** Move the map, at the zoom it has, to put map point (x, y) in the middle of the part `clear` leaves. */
  show(x: number, y: number, clear?: { top: number; bottom: number }): void;
  /** A map point in CSS pixels from the canvas's top-left corner. */
  screenPoint(x: number, y: number): { x: number; y: number };
  /** The junctions pinned now (C12), where each is on the canvas and what its pin says. */
  pins(): { nodeId: string; kind: string; x: number; y: number }[];
  /** Every car and walker on the map: its id, kind and speed (m/s), and where it is on the canvas. */
  agents(): { id: number; kind: number; speed: number; x: number; y: number }[];
  /** Cars that have left the map since the page loaded by finishing trips (not removed by edits). */
  departed(): number;
  /** How much of the made-up town stands between the streets now: it makes way for roads. */
  scenery(): { buildings: number; cars: number; trees: number };
}

declare global {
  interface Window {
    gridlockTest?: TestHook;
  }
}

/** An FNV-1a hash of a frame's tick and car data: equal frames give equal hashes. */
export function frameHash(frame: Pick<FrameEvent, 'tick' | 'agents'>): string {
  let hash = 0x811c9dc5;
  const mix = (byte: number) => {
    hash = Math.imul(hash ^ byte, 0x01000193);
  };
  for (let shift = 0; shift < 32; shift += 8) mix((frame.tick >>> shift) & 0xff);
  for (const byte of new Uint8Array(frame.agents)) mix(byte);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Counts cars that leave: ids in one frame that are gone from the next. */
export class DepartureCounter {
  private current = new Set<number>();
  count = 0;

  /** Note a frame's cars. A rewind starts a new run, so call `reset` first. */
  frame(frame: Pick<FrameEvent, 'agents'>): void {
    const values = new Float32Array(frame.agents);
    const next = new Set<number>();
    for (let offset = 0; offset < values.length; offset += AGENT_FRAME_STRIDE) {
      next.add(values[offset]!);
    }
    for (const id of this.current) if (!next.has(id)) this.count++;
    this.current = next;
  }

  /** Forget the cars on the map (after a rewind or a reload of the map), keeping the count. */
  reset(): void {
    this.current = new Set();
  }
}
