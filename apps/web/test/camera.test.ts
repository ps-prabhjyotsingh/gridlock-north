import { describe, expect, it } from 'vitest';
import {
  clampCamera,
  clampScale,
  fitCamera,
  startingCamera,
  STARTING_SPAN_M,
  STARTING_SPAN_PHONE_M,
  boundsChanged,
  resizeCamera,
  revealCamera,
  zoomAt,
} from '../src/rendering/camera';

const bounds = { minX: -100, minY: 50, maxX: 900, maxY: 550 };

describe('revealing what was tapped from under a card', () => {
  // A phone: chips over the top 64 points, a card over the bottom 418.
  const view = { width: 390, height: 844 };
  const clear = { top: 64, bottom: 418 };
  const camera = { x: 10, y: 20, scale: 0.5 };
  /** Where a map point is on the screen, top to bottom. */
  const row = (at: typeof camera, y: number) => y * at.scale + at.y;

  it('leaves the map alone when the point already shows', () => {
    // Map y 400 is at screen row 220: between the chips and the card, with room to spare.
    expect(revealCamera(camera, [300, 400], view, clear)).toBe(camera);
  });

  it('moves the map up to bring out a point the card covers, and changes nothing else', () => {
    // Map y 1000 is at row 520, under the card (which starts at row 426).
    const moved = revealCamera(camera, [300, 1000], view, clear);
    expect(moved.scale).toBe(camera.scale);
    expect(moved.x).toBe(camera.x);
    // In the middle of the clear part: rows 64 to 426.
    expect(row(moved, 1000)).toBeCloseTo((64 + 426) / 2);
  });

  it('moves the map down for a point under the chips, and for one too near either edge', () => {
    // Map x 300 is at column 160, well inside the sides.
    expect(row(revealCamera(camera, [300, 0], view, clear), 0)).toBeCloseTo(245);
    // Row 100 is under the chips' 44-point margin (it ends at 108); row 400 is in the card's.
    expect(row(revealCamera(camera, [300, 160], view, clear), 160)).toBeCloseTo(245);
    expect(row(revealCamera(camera, [300, 760], view, clear), 760)).toBeCloseTo(245);
    // Rows 108 and 382 are just inside.
    expect(revealCamera(camera, [300, 176], view, clear)).toBe(camera);
    expect(revealCamera(camera, [300, 724], view, clear)).toBe(camera);
  });

  it('brings in a point off either side (a card docked beside the map took its room)', () => {
    // A desk with the card beside the map: nothing covered top or bottom but the chips.
    const desk = { width: 1020, height: 900 };
    const beside = { top: 64, bottom: 0 };
    const at = { x: -400, y: 0, scale: 1 };
    // Map x 1300 is at column 900, inside; x 1400 at 1000, within 44 of the right edge.
    expect(revealCamera(at, [1300, 400], desk, beside)).toBe(at);
    const moved = revealCamera(at, [1400, 400], desk, beside);
    expect(1400 * moved.scale + moved.x).toBeCloseTo(510);
    expect(moved.y).toBe(at.y);
    // And off the left.
    const left = revealCamera(at, [420, 400], desk, beside);
    expect(420 + left.x).toBeCloseTo(510);
  });

  it('does nothing where the card leaves no room to show anything', () => {
    expect(revealCamera(camera, [300, 1000], view, { top: 64, bottom: 700 })).toBe(camera);
  });
});

describe('camera', () => {
  it('preserves scale and the centre world point through toolbar and orientation resizes', () => {
    const before = { width: 390, height: 650 };
    const camera = { x: -200, y: -150, scale: 2 };
    for (const after of [
      { width: 390, height: 590 },
      { width: 850, height: 390 },
    ]) {
      const next = resizeCamera(camera, before, after, bounds);
      expect(next.scale).toBe(camera.scale);
      expect((after.width / 2 - next.x) / next.scale).toBeCloseTo(
        (before.width / 2 - camera.x) / camera.scale,
      );
      expect((after.height / 2 - next.y) / next.scale).toBeCloseTo(
        (before.height / 2 - camera.y) / camera.scale,
      );
    }
  });
  it('reclamps after an extreme resize', () => {
    const after = { width: 4000, height: 3000 };
    const next = resizeCamera(
      { x: 1e6, y: -1e6, scale: 0.01 },
      { width: 390, height: 650 },
      after,
      bounds,
    );
    expect(clampCamera(next, bounds, after)).toEqual(next);
  });
  it('resets only for first ready or changed bounds, not a cloned rewind graph', () => {
    expect(boundsChanged(null, bounds)).toBe(true);
    expect(boundsChanged(bounds, { ...bounds })).toBe(false);
    expect(boundsChanged(bounds, { ...bounds, minX: 0 })).toBe(true);
    expect(boundsChanged(bounds, { ...bounds, maxY: 900 })).toBe(true);
  });
  it.each([
    { view: { width: 1440, height: 900 }, span: STARTING_SPAN_M },
    { view: { width: 1024, height: 768 }, span: STARTING_SPAN_M },
    // Phones start 1.5 times closer, upright or on their side.
    { view: { width: 390, height: 650 }, span: STARTING_SPAN_PHONE_M },
    { view: { width: 1100, height: 400 }, span: STARTING_SPAN_PHONE_M },
  ])(
    'starts $span m across the shorter side, in the middle of the map, in $view',
    ({ view, span }) => {
      const camera = startingCamera(bounds, view);
      expect(Math.min(view.width, view.height) / camera.scale).toBeCloseTo(span);
      expect(camera.x + 400 * camera.scale).toBeCloseTo(view.width / 2);
      expect(camera.y + 300 * camera.scale).toBeCloseTo(view.height / 2);
    },
  );
  it('never starts beyond the fit for small maps', () => {
    const small = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
    const view = { width: 390, height: 650 };
    expect(startingCamera(small, view)).toEqual(fitCamera(small, view));
  });
  it.each([
    { width: 1200, height: 700 },
    { width: 390, height: 650 },
  ])('fits and centres bounds in %j', (view) => {
    const camera = fitCamera(bounds, view);
    expect(camera.x + 400 * camera.scale).toBeCloseTo(view.width / 2);
    expect(camera.y + 300 * camera.scale).toBeCloseTo(view.height / 2);
    expect(camera.x + bounds.minX * camera.scale).toBeGreaterThan(0);
    expect(camera.y + bounds.minY * camera.scale).toBeGreaterThan(0);
    expect(camera.x + bounds.maxX * camera.scale).toBeLessThan(view.width);
    expect(camera.y + bounds.maxY * camera.scale).toBeLessThan(view.height);
  });
  it('keeps the world point under the cursor fixed when zooming', () => {
    const camera = { x: 70, y: -20, scale: 2 };
    const point = { x: 230, y: 150 };
    const next = zoomAt(camera, point, 5);
    expect((point.x - next.x) / next.scale).toBeCloseTo((point.x - camera.x) / camera.scale);
    expect((point.y - next.y) / next.scale).toBeCloseTo((point.y - camera.y) / camera.scale);
  });
  it('bounds zoom and retains part of the map after extreme pans', () => {
    const view = { width: 1000, height: 600 };
    const fit = fitCamera(bounds, view).scale;
    expect(clampScale(0, bounds, view)).toBe(fit * 0.5);
    expect(clampScale(1e9, bounds, view)).toBe(fit * 24);
    for (const direction of [-1, 1]) {
      const camera = clampCamera(
        { x: direction * 1e6, y: direction * 1e6, scale: fit },
        bounds,
        view,
      );
      expect(camera.x + bounds.maxX * camera.scale).toBeGreaterThan(0);
      expect(camera.y + bounds.maxY * camera.scale).toBeGreaterThan(0);
      expect(camera.x + bounds.minX * camera.scale).toBeLessThan(view.width);
      expect(camera.y + bounds.minY * camera.scale).toBeLessThan(view.height);
      expect(clampCamera(camera, bounds, view)).toEqual(camera);
    }
  });
});
