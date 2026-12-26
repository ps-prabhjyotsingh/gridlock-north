/**
 * Rows standing in for a card's content until it is there: the sim's first
 * answer about a junction or a car, or a tool's panel still on its way
 * (03-components.md › Card states: loading). The answers are fast, so this is
 * seen for a moment at most. Seen, not read out: the card's body is marked
 * busy meanwhile, and the content is read when it comes.
 */
export function CardSkeleton() {
  return (
    <div className="card-skeleton" aria-hidden="true">
      <i />
      <i />
      <i />
    </div>
  );
}
