import { useEffect, useRef } from 'react';
import { t } from '../i18n/play';
import { HudIcon } from '../hud/icons';

/** How long a button is held before it starts stepping on its own, and how often it then steps. */
const HOLD_DELAY_MS = 400;
const HOLD_REPEAT_MS = 90;
/** Single steps a hold makes before it takes the big ones. */
const HOLD_SPEED_UP_AFTER = 8;

/**
 * A value with a button to each side: less, and more (03-components.md ›
 * Lanes: the bay-length stepper; Signal timing: a phase's seconds). With the
 * stepper focused, ← and → step it, and Shift makes the step `big`; a button
 * held down steps again and again.
 */
export function Stepper({
  label,
  value,
  onStep,
  lessOff = false,
  moreOff = false,
  big = 1,
}: {
  /** What is being set, for a screen reader and as the group's name. */
  label: string;
  /** The value as shown: "36 m · fits 5 cars". */
  value: string;
  /** Step by `count` steps: −1 or +1 from the buttons, ±`big` with Shift held. */
  onStep: (count: number) => void;
  lessOff?: boolean;
  moreOff?: boolean;
  /** How many steps Shift + an arrow key (or a Shift-click) takes. */
  big?: number;
}) {
  // Holding a button steps again and again, faster than tapping: a long bay
  // is a hold, not fifty taps. The click that ends a hold adds nothing.
  const held = useRef<{ timer: number | null; stepped: boolean }>({ timer: null, stepped: false });
  const step = useRef(onStep);
  step.current = onStep;
  const stop = () => {
    if (held.current.timer !== null) window.clearTimeout(held.current.timer);
    held.current.timer = null;
  };
  useEffect(() => stop, []);
  const hold = (direction: -1 | 1) => ({
    onPointerDown: (event: React.PointerEvent) => {
      if (event.button !== 0) return;
      stop();
      held.current.stepped = false;
      let repeats = 0;
      const again = (delay: number) => {
        held.current.timer = window.setTimeout(() => {
          held.current.stepped = true;
          // A long hold speeds up: after a few single steps, the big ones.
          step.current(direction * (repeats++ >= HOLD_SPEED_UP_AFTER ? big : 1));
          again(HOLD_REPEAT_MS);
        }, delay);
      };
      again(HOLD_DELAY_MS);
    },
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
  });
  const click = (direction: -1 | 1) => (event: React.MouseEvent) => {
    if (!held.current.stepped) onStep(direction * (event.shiftKey ? big : 1));
    held.current.stepped = false;
  };
  // At a limit the button goes off; a hold running into it stops there.
  useEffect(() => {
    if (lessOff || moreOff) stop();
  }, [lessOff, moreOff]);
  return (
    <div
      className="stepper"
      role="group"
      aria-label={label}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        // Kept from the map, which pans with the arrow keys: even at a limit,
        // where the press changes nothing.
        event.preventDefault();
        event.stopPropagation();
        const less = event.key === 'ArrowLeft';
        if (less ? lessOff : moreOff) return;
        onStep((less ? -1 : 1) * (event.shiftKey ? big : 1));
      }}
    >
      <button
        className="stepper-button"
        aria-label={t('stepper.less', { label })}
        disabled={lessOff}
        onClick={click(-1)}
        {...hold(-1)}
      >
        <HudIcon name="minus" />
      </button>
      {/* Read out when it changes, without being a second "status" beside the card's price. */}
      <span className="stepper-value" aria-live="polite" aria-atomic="true">
        {value}
      </span>
      <button
        className="stepper-button"
        aria-label={t('stepper.more', { label })}
        disabled={moreOff}
        onClick={click(1)}
        {...hold(1)}
      >
        <HudIcon name="plus" />
      </button>
    </div>
  );
}
