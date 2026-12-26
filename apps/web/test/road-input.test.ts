import { expect, it } from 'vitest';
import { bindCamera, type Camera, type ScreenPoint } from '../src/rendering/camera';

function input() {
  const target = new EventTarget();
  const canvas = Object.assign(target, {
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    setPointerCapture: () => undefined,
  });
  let camera: Camera = { x: 0, y: 0, scale: 1 };
  const draws: { start: ScreenPoint; end: ScreenPoint; finished: boolean }[] = [];
  const selections: ScreenPoint[] = [];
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
      enabled: () => true,
      draw: (start, end, finished) => draws.push({ start, end, finished }),
      cancel: () => {
        cancelled++;
      },
    },
  );
  const pointer = (type: string, x: number, y: number, id = 1, button = 0, pointerType = 'mouse') =>
    target.dispatchEvent(
      Object.assign(new Event(type), {
        clientX: x,
        clientY: y,
        pointerId: id,
        button,
        pointerType,
      }),
    );
  return {
    pointer,
    draws,
    selections,
    unbind,
    state: () => ({
      camera,
      cancelled,
      selections: selections.length,
      finished: draws.filter((draw) => draw.finished).length,
    }),
  };
}
it.each(['mouse', 'touch'])('%s drag draws and quotes only on release without panning', (kind) => {
  const control = input();
  control.pointer('pointerdown', 20, 30, 1, 0, kind);
  control.pointer('pointermove', 100, 150, 1, 0, kind);
  control.pointer('pointerup', 100, 150, 1, 0, kind);
  control.unbind();
  expect({ ...control.state(), draws: control.draws }).toEqual({
    camera: { x: 0, y: 0, scale: 1 },
    cancelled: 0,
    selections: 0,
    finished: 1,
    draws: [
      { start: { x: 20, y: 30 }, end: { x: 100, y: 150 }, finished: false },
      { start: { x: 20, y: 30 }, end: { x: 100, y: 150 }, finished: true },
    ],
  });
});
it('a tap below the minimum drag distance selects', () => {
  const control = input();
  control.pointer('pointerdown', 20, 30);
  control.pointer('pointermove', 22, 33);
  control.pointer('pointerup', 22, 33);
  control.unbind();
  expect(control.state()).toEqual({
    camera: { x: 0, y: 0, scale: 1 },
    cancelled: 0,
    selections: 1,
    finished: 0,
  });
});
it('right drag pans while Roads is active', () => {
  const control = input();
  control.pointer('pointerdown', 20, 30, 1, 2);
  control.pointer('pointermove', 100, 150, 1, 2);
  control.pointer('pointerup', 100, 150, 1, 2);
  control.unbind();
  expect(control.state()).toEqual({
    camera: { x: 80, y: 120, scale: 1 },
    cancelled: 0,
    selections: 0,
    finished: 0,
  });
});
it('a second finger cancels drawing and starts pan and pinch', () => {
  const control = input();
  control.pointer('pointerdown', 20, 30, 1, 0, 'touch');
  control.pointer('pointermove', 30, 30, 1, 0, 'touch');
  control.pointer('pointerdown', 80, 30, 2, 0, 'touch');
  control.pointer('pointermove', 100, 30, 2, 0, 'touch');
  control.pointer('pointerup', 100, 30, 2, 0, 'touch');
  control.pointer('pointerup', 30, 30, 1, 0, 'touch');
  control.unbind();
  const state = control.state();
  expect({ ...state, camera: { scale: state.camera.scale, panned: state.camera.x !== 0 } }).toEqual(
    { camera: { scale: 1.4, panned: true }, cancelled: 1, selections: 0, finished: 0 },
  );
});
it.each(['pointercancel', 'lostpointercapture'])(
  '%s cancels the ghost without quoting',
  (event) => {
    const control = input();
    control.pointer('pointerdown', 20, 30);
    control.pointer('pointermove', 100, 150);
    control.pointer(event, 100, 150);
    control.unbind();
    expect(control.state()).toEqual({
      camera: { x: 0, y: 0, scale: 1 },
      cancelled: 1,
      selections: 0,
      finished: 0,
    });
  },
);
