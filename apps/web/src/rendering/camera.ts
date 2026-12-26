import type { Bounds } from '@gridlock/contracts';
import { tokens } from '../theme/tokens';

export interface Camera {
  x: number;
  y: number;
  scale: number;
}
export interface Viewport {
  width: number;
  height: number;
}
export interface ScreenPoint {
  x: number;
  y: number;
}
const FIT_FRACTION = 0.9;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 24;
export const STARTING_SPAN_M = 540;
/**
 * A phone (or a phone on its side) starts 1.5 times closer, so its cars and
 * lights read at a glance: about two blocks across the shorter side,
 * centred on the middle of the map, where Elmvale's King St runs (the
 * maintainer, 2026-11-18). Pinch out for the rest.
 */
export const STARTING_SPAN_PHONE_M = STARTING_SPAN_M / 1.5;

/** A phone, upright (under 600 wide) or on its side (under 500 high): 04-screens.md breakpoints. */
const isPhone = (view: Viewport) => view.width < 600 || view.height < 500;

export function startingCamera(bounds: Bounds, view: Viewport): Camera {
  const fit = fitCamera(bounds, view);
  const span = isPhone(view) ? STARTING_SPAN_PHONE_M : STARTING_SPAN_M;
  return zoomAt(
    fit,
    { x: view.width / 2, y: view.height / 2 },
    clampScale(Math.max(fit.scale, Math.min(view.width, view.height) / span), bounds, view),
  );
}

export function fitCamera(bounds: Bounds, view: Viewport): Camera {
  const scale =
    FIT_FRACTION *
    Math.min(
      view.width / Math.max(1, bounds.maxX - bounds.minX),
      view.height / Math.max(1, bounds.maxY - bounds.minY),
    );
  return {
    scale,
    x: view.width / 2 - ((bounds.minX + bounds.maxX) / 2) * scale,
    y: view.height / 2 - ((bounds.minY + bounds.maxY) / 2) * scale,
  };
}

export function boundsChanged(before: Bounds | null, after: Bounds): boolean {
  return (
    !before ||
    before.minX !== after.minX ||
    before.minY !== after.minY ||
    before.maxX !== after.maxX ||
    before.maxY !== after.maxY
  );
}

export function resizeCamera(
  camera: Camera,
  before: Viewport,
  after: Viewport,
  bounds: Bounds,
): Camera {
  const scale = clampScale(camera.scale, bounds, after);
  return clampCamera(
    {
      scale,
      x: after.width / 2 - ((before.width / 2 - camera.x) / camera.scale) * scale,
      y: after.height / 2 - ((before.height / 2 - camera.y) / camera.scale) * scale,
    },
    bounds,
    after,
  );
}

export function zoomAt(camera: Camera, point: ScreenPoint, scale: number): Camera {
  const ratio = scale / camera.scale;
  return {
    scale,
    x: point.x - (point.x - camera.x) * ratio,
    y: point.y - (point.y - camera.y) * ratio,
  };
}

export function clampScale(scale: number, bounds: Bounds, view: Viewport): number {
  const fit = fitCamera(bounds, view).scale;
  return Math.max(fit * MIN_ZOOM, Math.min(fit * MAX_ZOOM, scale));
}

export function clampCamera(camera: Camera, bounds: Bounds, view: Viewport): Camera {
  const scale = clampScale(camera.scale, bounds, view);
  // Retain at least a tenth of the viewport (or half a small map) on screen.
  const marginX = Math.min(view.width * 0.1, ((bounds.maxX - bounds.minX) * scale) / 2);
  const marginY = Math.min(view.height * 0.1, ((bounds.maxY - bounds.minY) * scale) / 2);
  return {
    scale,
    x: Math.max(
      marginX - bounds.maxX * scale,
      Math.min(view.width - marginX - bounds.minX * scale, camera.x),
    ),
    y: Math.max(
      marginY - bounds.maxY * scale,
      Math.min(view.height - marginY - bounds.minY * scale, camera.y),
    ),
  };
}

/** How far inside the clear part of the map a revealed point must sit: a touch target. */
const REVEAL_MARGIN = 44;

/**
 * The camera that shows map point `point` in the part of the view that
 * `clear` leaves (CSS pixels covered at the top by the chips and at the
 * bottom by a card): moved up or down to put the point in the middle of that
 * part, or left alone if the point is already in it. A point off the side
 * of the view (a card docked beside the map took the room it was in) is
 * brought in to the middle across too.
 */
export function revealCamera(
  camera: Camera,
  point: readonly [number, number],
  view: Viewport,
  clear: { top: number; bottom: number },
): Camera {
  const top = clear.top + REVEAL_MARGIN;
  const bottom = view.height - clear.bottom - REVEAL_MARGIN;
  const y = point[1] * camera.scale + camera.y;
  const x = point[0] * camera.scale + camera.x;
  const moveY = bottom > top && (y < top || y > bottom);
  const moveX =
    view.width > 2 * REVEAL_MARGIN && (x < REVEAL_MARGIN || x > view.width - REVEAL_MARGIN);
  if (!moveX && !moveY) return camera;
  return {
    ...camera,
    x: moveX ? camera.x + view.width / 2 - x : camera.x,
    y: moveY ? camera.y + (top + bottom) / 2 - y : camera.y,
  };
}

export function bindCamera(
  canvas: HTMLCanvasElement,
  get: () => Camera,
  set: (camera: Camera) => void,
  limitScale: (scale: number) => number,
  select?: (point: ScreenPoint) => void,
  drawing?: {
    enabled: () => boolean;
    draw: (start: ScreenPoint, end: ScreenPoint, finished: boolean) => void;
    cancel: () => void;
  },
  options: {
    /** More options (B15): a right-click without a drag, or a touch held still. */
    more?: (point: ScreenPoint) => void;
    /** A mouse moving over the map with no button down; null when it leaves. */
    hover?: (point: ScreenPoint | null) => void;
  } = {},
): () => void {
  const pointers = new Map<number, ScreenPoint>();
  let start: ScreenPoint | null = null;
  let dragged = false;
  let drawRoad = false;
  let rightDrag = false;
  // A touch or pen held still opens more options instead of tapping.
  let pressTimer: ReturnType<typeof setTimeout> | null = null;
  let pressFrame: number | null = null;
  let pressed = false;
  const cancelPress = () => {
    if (pressTimer !== null) clearTimeout(pressTimer);
    if (pressFrame !== null) cancelAnimationFrame(pressFrame);
    pressTimer = null;
    pressFrame = null;
  };
  const point = (event: MouseEvent): ScreenPoint => {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const gesture = () => {
    const [a, b] = [...pointers.values()];
    if (!a) return null;
    return b
      ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(b.x - a.x, b.y - a.y) }
      : { ...a, distance: 0 };
  };
  const down = (event: PointerEvent) => {
    if (event.pointerType === 'mouse' && event.button !== 0 && event.button !== 2) return;
    pointers.set(event.pointerId, point(event));
    options.hover?.(null);
    if (pointers.size === 1) {
      start = point(event);
      dragged = false;
      pressed = false;
      rightDrag = event.button === 2;
      drawRoad = !rightDrag && !!drawing?.enabled();
      if (event.pointerType !== 'mouse' && options.more) {
        const at = start;
        pressTimer = setTimeout(() => {
          pressTimer = null;
          // Browsers deliver touch moves at the start of the next frame. When
          // frames are slow (seconds apart on CI's loaded runner), this timer
          // can run before moves the finger has already made, and a drag
          // became a long press. Decide on the next frame, once they're in.
          pressFrame = requestAnimationFrame(() => {
            pressFrame = null;
            if (dragged || pointers.size !== 1) return;
            pressed = true;
            if (drawRoad) drawing?.cancel();
            drawRoad = false;
            options.more?.(at);
          });
        }, tokens.editor.longPressMs);
      }
    } else {
      dragged = true;
      cancelPress();
      if (drawRoad) drawing?.cancel();
      drawRoad = false;
    }
    canvas.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent) => {
    if (!pointers.has(event.pointerId)) {
      if (event.pointerType === 'mouse' && event.buttons === 0) options.hover?.(point(event));
      return;
    }
    if (pressed) return;
    const before = gesture()!;
    const current = point(event);
    if (
      start &&
      Math.hypot(current.x - start.x, current.y - start.y) > tokens.editor.dragThresholdPoints
    ) {
      dragged = true;
      cancelPress();
    }
    if (!dragged && pointers.size === 1) return;
    pointers.set(event.pointerId, point(event));
    const after = gesture()!;
    if (drawRoad && start) {
      if (drawing?.enabled()) drawing.draw(start, current, false);
      return;
    }
    let next = get();
    if (before.distance > 0 && after.distance > 0)
      next = zoomAt(next, before, limitScale((next.scale * after.distance) / before.distance));
    set({ ...next, x: next.x + after.x - before.x, y: next.y + after.y - before.y });
  };
  const up = (event: PointerEvent) => {
    if (!pointers.has(event.pointerId)) return;
    cancelPress();
    const end = point(event);
    if (pressed) {
      // The long press already opened more options; this isn't a tap.
      pressed = false;
      pointers.delete(event.pointerId);
      return;
    }
    if (
      event.type === 'pointerup' &&
      rightDrag &&
      !dragged &&
      pointers.size === 1 &&
      start &&
      Math.hypot(end.x - start.x, end.y - start.y) <= tokens.editor.dragThresholdPoints
    ) {
      options.more?.(end);
      pointers.delete(event.pointerId);
      return;
    }
    if (drawRoad && dragged && start && pointers.size === 1) {
      if (event.type === 'pointerup' && drawing?.enabled()) drawing.draw(start, end, true);
      else drawing?.cancel();
      drawRoad = false;
      pointers.delete(event.pointerId);
      return;
    }
    if (
      event.type === 'pointerup' &&
      pointers.size === 1 &&
      !dragged &&
      !rightDrag &&
      start &&
      Math.hypot(end.x - start.x, end.y - start.y) <= tokens.editor.dragThresholdPoints
    )
      select?.(end);
    else dragged = true;
    pointers.delete(event.pointerId);
  };
  const wheel = (event: WheelEvent) => {
    event.preventDefault();
    if (drawRoad && pointers.size) return;
    const delta =
      event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1);
    const camera = get();
    set(zoomAt(camera, point(event), limitScale(camera.scale * Math.exp(-delta * 0.002))));
  };
  canvas.addEventListener('pointerdown', down);
  const contextmenu = (event: MouseEvent) => event.preventDefault();
  canvas.addEventListener('contextmenu', contextmenu);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('lostpointercapture', up);
  canvas.addEventListener('wheel', wheel, { passive: false });
  const leave = () => options.hover?.(null);
  canvas.addEventListener('pointerleave', leave);
  // A tap on the map can open a card right under the finger. The browser's
  // own click, which follows a touch, would then land on that card and press
  // whatever is there. The map has done all it does with the touch by now
  // (pointer events), so the follow-up mouse events and click are called off.
  const touchend = (event: TouchEvent) => {
    if (event.cancelable) event.preventDefault();
  };
  canvas.addEventListener('touchend', touchend, { passive: false });
  return () => {
    cancelPress();
    canvas.removeEventListener('touchend', touchend);
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('contextmenu', contextmenu);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', up);
    canvas.removeEventListener('lostpointercapture', up);
    canvas.removeEventListener('wheel', wheel);
    canvas.removeEventListener('pointerleave', leave);
    pointers.clear();
  };
}
