import { t, type TranslationKey } from '../i18n/play';
import type { RoadsController } from './use-roads';

/** What the quote button says: the price is on the button (03-components.md › Quote button). */
export function quoteLabel(
  state: { cost?: number; refused: boolean; removing: boolean },
  money: (amount: number) => string = (amount) => amount.toLocaleString('en-CA'),
): string {
  const { cost, refused, removing } = state;
  if (refused) return t(removing ? 'quote.removePlain' : 'quote.plain');
  if (cost === undefined) return t('quote.checking');
  if (removing) {
    return cost < 0 ? t('quote.remove', { amount: money(-cost) }) : t('quote.removePlain');
  }
  if (cost === 0) return t('quote.free');
  return t(cost < 0 ? 'quote.back' : 'quote.build', { amount: money(Math.abs(cost)) });
}

/**
 * The row at the foot of a card while an edit is being priced: Cancel and
 * the quote button, with the refusal above them when the edit can't be
 * built. One row for every tool: each used to carry its own.
 */
export function QuoteRow({
  roads,
  charged,
  moneyLeft,
  wording,
}: {
  roads: RoadsController;
  /** The level has a budget, so building spends money; otherwise prices are only shown. */
  charged: boolean;
  /** The level's money left, where it has a budget. */
  moneyLeft?: number;
  /** A tool's own words for a refusal (a roundabout with no room for it). */
  wording?: (error: TranslationKey) => TranslationKey;
}) {
  const { quote } = roads;
  const cost = quote?.cost;
  // A quote doesn't check the money (only building does): more than is left
  // is refused here, before "Build it" is pressed.
  const tooDear =
    moneyLeft !== undefined && cost !== undefined && cost > moneyLeft && quote?.status === 'quoted';
  const raw: TranslationKey | undefined =
    roads.error ?? quote?.error ?? (tooDear ? 'edit.rejected.over_budget' : undefined);
  const error = raw && (wording ? wording(raw) : raw);
  const state = error ? 'refused' : quote?.status === 'quoted' ? 'ready' : 'checking';
  return (
    <footer className="card-foot">
      {error ? (
        <p className="refusal" role="status">
          <strong>{t('refused.title')}</strong> {t(error)}
        </p>
      ) : (
        // The button shows the price; this says it in a sentence for a screen reader.
        <p className="sr-only" role="status">
          {cost === undefined
            ? t('quote.checking')
            : t(cost < 0 ? 'roads.refund' : 'roads.cost', {
                amount: Math.abs(cost).toLocaleString('en-CA'),
              })}
        </p>
      )}
      <div className="quote-row">
        <button className="quote-cancel" disabled={roads.busy} onClick={roads.cancel}>
          {t('roads.cancel')}
        </button>
        <button
          className="quote-button"
          data-state={state}
          disabled={quote?.status !== 'quoted' || !!error}
          onClick={roads.confirm}
        >
          {quoteLabel({ cost, refused: !!error, removing: roads.removing })}
        </button>
      </div>
      {!charged && <p className="quote-note">{t('roads.noCharge')}</p>}
    </footer>
  );
}
