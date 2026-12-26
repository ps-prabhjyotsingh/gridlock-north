/**
 * One delayed action at a time: scheduling another replaces the one that is
 * waiting, and cancelling drops it. The Roads hook asks for a quote this way,
 * a moment after a proposed edit last changed (`QUOTE_DELAY_MS`), so a drag
 * or a run of stepper presses is priced once, for where it ends.
 */
export class Debounce {
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly delayMs: number) {}

  /** Run `action` after the delay, unless something else is scheduled or it is cancelled first. */
  schedule(action: () => void): void {
    this.cancel();
    this.timer = setTimeout(() => {
      this.timer = null;
      action();
    }, this.delayMs);
  }

  /** Drop whatever is waiting. */
  cancel(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Something is waiting to run. */
  get waiting(): boolean {
    return this.timer !== null;
  }
}
