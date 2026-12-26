// One thing on show in a panel (a junction): the sim is asked about it at
// once and then at a steady pace, only while the page can be seen, and only
// the answers to this watch's own questions count. An answer to a question
// asked for something else, before a rewind, or by a panel since closed is
// not one of them, so it can't show figures from another place or run.

export class InspectWatch {
  private readonly asked = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  /**
   * `ask` sends one question and answers with its request id. Nothing is
   * asked until `setVisible(true)`.
   */
  constructor(
    private readonly ask: () => string,
    private readonly everyMs: number,
  ) {}

  /** The page came into view (ask now, and keep asking) or left it (stop asking). */
  setVisible(visible: boolean): void {
    if (this.stopped || visible === (this.timer !== null)) return;
    if (!visible) {
      clearInterval(this.timer!);
      this.timer = null;
      return;
    }
    const once = () => this.asked.add(this.ask());
    once();
    this.timer = setInterval(once, this.everyMs);
  }

  /** Whether `requestId` answers one of this watch's questions; each is answered once. */
  takes(requestId: string): boolean {
    return !this.stopped && this.asked.delete(requestId);
  }

  /** The panel closed, or the run started again: ask no more and take no more answers. */
  stop(): void {
    this.stopped = true;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.asked.clear();
  }
}
