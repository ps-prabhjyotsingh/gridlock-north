import type { SimSpeed } from '@gridlock/contracts';

// Build and the clock (05-interactions.md › What auto-pauses): opening Build
// pauses the game, and Done goes back to the speed it had. While Build is
// open the player picks tools in its tray; picking or putting down a tool
// doesn't touch the clock again. A speed the player chooses by hand while
// building is theirs: it stands, and Done doesn't override it.

export type BuildTool = 'roads' | 'lanes' | 'intersections' | 'signals';
export interface BuildState {
  /** Build is open: its tray is showing. */
  building: boolean;
  tool: BuildTool | null;
  speed: SimSpeed;
  /** The speed to go back to when Build closes; null when there is nothing to restore. */
  restoreSpeed: SimSpeed | null;
}
export const initialBuildState: BuildState = {
  building: false,
  tool: null,
  speed: 1,
  restoreSpeed: null,
};

/** Open Build: pause, and remember the speed to go back to. Already open: no change. */
export function openBuild(state: BuildState): BuildState {
  if (state.building) return state;
  return { ...state, building: true, speed: 0, restoreSpeed: state.speed };
}

/** Done: put down any tool and go back to the remembered speed. */
export function closeBuild(state: BuildState): BuildState {
  return {
    building: false,
    tool: null,
    speed: state.restoreSpeed ?? state.speed,
    restoreSpeed: null,
  };
}

/**
 * Pick a tool, which opens Build if it isn't open; picking the tool in hand,
 * or null, puts it down and leaves Build open.
 */
export function chooseTool(state: BuildState, tool: BuildTool | null): BuildState {
  const next = tool === state.tool ? null : tool;
  if (!next) return { ...state, tool: null };
  return { ...openBuild(state), tool: next };
}

/** The player sets the speed by hand: it stands, and closing Build won't change it. */
export function chooseSpeed(state: BuildState, speed: SimSpeed): BuildState {
  return { ...state, speed, restoreSpeed: null };
}
