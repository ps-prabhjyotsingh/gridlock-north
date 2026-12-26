import type { HintPin } from '@gridlock/contracts';
import { overlayColor } from '../theme/design-map-tokens';
import { mapTokens } from '../theme/map-tokens';

// Hint pins (B30, contract C12): a mark on each junction the sim flags, at
// most three, saying in one pictogram what is wrong there.

/** What a pin says: the cause the sim can name, or a busy corner with none. */
export type PinKind = 'leftTurnStarved' | 'spillback' | 'longRed' | 'busy';

export function pinKind(pin: Pick<HintPin, 'cause'>): PinKind {
  return pin.cause?.kind ?? 'busy';
}

/**
 * Language-free pictograms on a 24-point grid, as polylines (like the
 * emotes): a turn to the left, two arrows backing up, a clock, a question mark.
 */
export const PIN_PATHS: Readonly<Record<PinKind, readonly (readonly number[])[]>> = {
  leftTurnStarved: [
    [17, 20, 17, 9, 7, 9],
    [11, 5, 7, 9, 11, 13],
  ],
  spillback: [
    [19, 8, 6, 8],
    [10, 4, 6, 8, 10, 12],
    [19, 16, 6, 16],
    [10, 12, 6, 16, 10, 20],
  ],
  longRed: [
    [12, 4, 16, 5, 19, 8, 20, 12, 19, 16, 16, 19, 12, 20, 8, 19, 5, 16, 4, 12, 5, 8, 8, 5, 12, 4],
    [12, 7, 12, 12, 16, 14],
  ],
  busy: [
    [8, 9, 8, 6, 11, 4, 14, 4, 16, 6, 16, 9, 12, 12, 12, 15],
    [12, 18, 12, 19],
  ],
};

/** A named cause is a warning; a busy corner with none is only information. */
export function pinColor(kind: PinKind): string {
  return kind === 'busy' ? overlayColor.pin.info : overlayColor.pin.warn;
}

/**
 * The pictogram's colour on that fill. On the warning's amber a white mark
 * is under the 3:1 a picture needs to be made out (WCAG 1.4.11), so it is dark.
 */
export function pinMarkColor(kind: PinKind): string {
  return kind === 'busy' ? mapTokens.color.pinMark : mapTokens.color.pinMarkDark;
}

/** How far a pin's middle sits above its junction, in screen points: on it, clear of its lights. */
export const PIN_LIFT_POINTS = 6;
/** The pictogram's share of the pin's width. */
export const PIN_GLYPH_SHARE = 0.6;
