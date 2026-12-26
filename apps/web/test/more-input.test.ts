import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindCamera, type Camera, type ScreenPoint } from '../src/rendering/camera';
import { tokens } from '../src/theme/tokens';

// B15 input: right-click and a held touch open more options; a resting mouse hovers.

function input(roadTool = true) {
  const target = new EventTarget();
  const canvas = Object.assign(target, {
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    setPointerCapture: () => undefined,
  });
  let camera: Camera = { x: 0, y: 0, scale: 1 };
  const more: ScreenPoint[] = [];
  const hovers: (ScreenPoint | null)[] = [];
  const selections: ScreenPoint[] = [];
  const draws: boolean[] = [];
  let cancelled = 0;
  const unbind = bindCamera(
    canvas as unknown as HTMLCanvasElement,
    () => camera,
    (next) => {
      camera = next;
    },
    (scale) => scale,
    (point) => selections.push(point),
    {
      enabled: () => roadTool,
      draw: (_start, _end, finished) => draws.push(finished),
      cancel: () => {
        cancelled++;
      },
    },
    { more: (point) => more.push(point), hover: (point) => hovers.push(point) },
  );
  const pointer = (
    type: string,
    x: number,
    y: number,
    { button = 0, buttons = 0, pointerType = 'mouse', id = 1 } = {},
  ) =>
    target.dispatchEvent(
      Object.assign(new Event(type), {
        clientX: x,
        clientY: y,
        pointerId: id,
        button,
        buttons,
        pointerType,
      }),
    );
  return {
    pointer,
    unbind,
    /** A finger lifted, as the browser reports it besides the pointer events; true if the map called off what follows. */
    touchend: () => {
      const event = new Event('touchend', { cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    },
    state: () => ({ camera, more, hovers, selections, draws, cancelled }),
  };
}

/** One animation frame on the fake clock. */
const FRAME_MS = 16;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    setTimeout(() => callback(Date.now()), FRAME_MS),
  );
  vi.stubGlobal('cancelAnimationFrame', (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("calls off the browser's click after a touch: a card that opens under the finger must not be pressed", () => {
  const control = input(false);
  control.pointer('pointerdown', 40, 50, { pointerType: 'touch' });
  control.pointer('pointerup', 40, 50, { pointerType: 'touch' });
  // The tap is the map's, through the pointer events…
  expect(control.state().selections).toEqual([{ x: 40, y: 50 }]);
  // …and the mouse events and click the browser would add are prevented.
  expect(control.touchend()).toBe(true);
  control.unbind();
  expect(control.touchend()).toBe(false);
});

it('opens more options on a right-click, without selecting', () => {
  const control = input(false);
  control.pointer('pointerdown', 40, 50, { button: 2, buttons: 2 });
  control.pointer('pointerup', 41, 50, { button: 2 });
  expect(control.state().more).toEqual([{ x: 41, y: 50 }]);
  expect(control.state().selections).toEqual([]);
});

it('still pans on a right-drag, without opening the menu', () => {
  const control = input(false);
  control.pointer('pointerdown', 40, 50, { button: 2, buttons: 2 });
  control.pointer('pointermove', 140, 90, { button: 2, buttons: 2 });
  control.pointer('pointerup', 140, 90, { button: 2 });
  expect(control.state().more).toEqual([]);
  expect(control.state().camera).toEqual({ x: 100, y: 40, scale: 1 });
});

it('opens more options on a touch held still, stops any road being drawn, and doesn’t tap', () => {
  const control = input(true);
  control.pointer('pointerdown', 40, 50, { pointerType: 'touch' });
  vi.advanceTimersByTime(tokens.editor.longPressMs - 1);
  expect(control.state().more).toEqual([]);
  // It opens on the frame after the press time.
  vi.advanceTimersByTime(1 + FRAME_MS);
  expect(control.state().more).toEqual([{ x: 40, y: 50 }]);
  control.pointer('pointerup', 40, 50, { pointerType: 'touch' });
  expect(control.state().selections).toEqual([]);
  expect(control.state().draws).toEqual([]);
});

it('draws, not opens the menu, when a touch moves before the press time', () => {
  const control = input(true);
  control.pointer('pointerdown', 40, 50, { pointerType: 'touch' });
  control.pointer('pointermove', 120, 50, { pointerType: 'touch' });
  vi.advanceTimersByTime(tokens.editor.longPressMs * 2);
  control.pointer('pointerup', 120, 50, { pointerType: 'touch' });
  expect(control.state().more).toEqual([]);
  expect(control.state().draws).toEqual([false, true]);
});

it('draws when a slow frame delivers the move only after the press time', () => {
  // CI's loaded runner: frames seconds apart, so the timer runs before the
  // move the finger already made reaches the page.
  const control = input(true);
  control.pointer('pointerdown', 40, 50, { pointerType: 'touch' });
  vi.advanceTimersByTime(tokens.editor.longPressMs);
  control.pointer('pointermove', 120, 50, { pointerType: 'touch' });
  vi.advanceTimersByTime(FRAME_MS);
  control.pointer('pointerup', 120, 50, { pointerType: 'touch' });
  expect(control.state().more).toEqual([]);
  expect(control.state().draws).toEqual([false, true]);
});

it('reports a mouse hovering with no button down, and when it leaves', () => {
  const control = input(false);
  control.pointer('pointermove', 10, 20);
  control.pointer('pointermove', 12, 20, { buttons: 1 });
  control.pointer('pointerleave', 12, 20);
  expect(control.state().hovers).toEqual([{ x: 10, y: 20 }, null]);
  control.unbind();
});
