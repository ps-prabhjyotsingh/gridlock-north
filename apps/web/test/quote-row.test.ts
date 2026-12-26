import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { QuoteRow, quoteLabel } from '../src/editor/QuoteRow';
import type { QuoteState, RoadsController } from '../src/editor/use-roads';
import { t } from '../src/i18n/play';

describe('the quote button says the price', () => {
  it('waits for the cost, then shows it', () => {
    expect(quoteLabel({ refused: false, removing: false })).toBe('Checking the cost…');
    expect(quoteLabel({ cost: 40_000, refused: false, removing: false })).toBe(
      'Build it · $40,000',
    );
    expect(quoteLabel({ cost: 2_160_000, refused: false, removing: false })).toBe(
      'Build it · $2,160,000',
    );
  });

  it('says free, and says what comes back', () => {
    expect(quoteLabel({ cost: 0, refused: false, removing: false })).toBe('Build it · free');
    // Taking a lane away, or a cheaper control: built, with money back.
    expect(quoteLabel({ cost: -1_200, refused: false, removing: false })).toBe(
      'Apply · get $1,200 back',
    );
  });

  it('names a removal as one', () => {
    expect(quoteLabel({ refused: false, removing: true })).toBe('Checking the cost…');
    expect(quoteLabel({ cost: -243_000, refused: false, removing: true })).toBe(
      'Remove it · get $243,000 back',
    );
    expect(quoteLabel({ cost: 0, refused: false, removing: true })).toBe('Remove it');
  });

  it('shows no price for what is refused, even if one came first', () => {
    expect(quoteLabel({ cost: 40_000, refused: true, removing: false })).toBe('Build it');
    expect(quoteLabel({ refused: true, removing: true })).toBe('Remove it');
  });
});

/** The parts of the roads controller the row reads. */
const roadsWith = (
  quote: Partial<QuoteState> | null,
  more: Partial<RoadsController> = {},
): RoadsController =>
  ({
    quote: quote && { requestId: 'quote-1', edits: [], status: 'quoting', ...quote },
    error: undefined,
    removing: false,
    busy: quote?.status === 'building',
    cancel: () => undefined,
    confirm: () => undefined,
    ...more,
  }) as RoadsController;

const row = (
  roads: RoadsController,
  charged = true,
  wording?: Parameters<typeof QuoteRow>[0]['wording'],
) => renderToStaticMarkup(createElement(QuoteRow, { roads, charged, wording }));
const button = (markup: string) =>
  /<button class="quote-button"[^>]*>[^<]*<\/button>/.exec(markup)![0];

describe('the quote row', () => {
  it('is off while the cost is checked, and says so to a screen reader', () => {
    const markup = row(roadsWith({ status: 'quoting' }));
    expect(button(markup)).toContain('disabled=""');
    expect(button(markup)).toContain('data-state="checking"');
    expect(markup).toContain(`<p class="sr-only" role="status">${t('quote.checking')}</p>`);
  });

  it('is green with the price once it is in, and says the cost in a sentence', () => {
    const markup = row(roadsWith({ status: 'quoted', cost: 40_000 }));
    expect(button(markup)).not.toContain('disabled');
    expect(button(markup)).toContain('data-state="ready"');
    expect(button(markup)).toContain('Build it · $40,000');
    expect(markup).toContain(
      `<p class="sr-only" role="status">${t('roads.cost', { amount: '40,000' })}</p>`,
    );
  });

  it('stays off, with its price, while the edit is being built; Cancel is off too', () => {
    const markup = row(roadsWith({ status: 'building', cost: 40_000 }));
    expect(button(markup)).toContain('disabled=""');
    expect(button(markup)).toContain('Build it · $40,000');
    expect(markup).toMatch(/<button class="quote-cancel" disabled="">/);
  });

  it('shows why an edit is refused, and cannot build it', () => {
    const markup = row(roadsWith({ status: 'rejected', error: 'edit.rejected.over_budget' }));
    expect(markup).toContain(
      `<p class="refusal" role="status"><strong>${t('refused.title').replace("'", '&#x27;')}</strong> ${t('edit.rejected.over_budget').replace("'", '&#x27;')}</p>`,
    );
    expect(button(markup)).toContain('disabled=""');
    expect(button(markup)).toContain('data-state="refused"');
    expect(button(markup)).toContain('>Build it<');
  });

  it("shows a tool's own refusal before any quote, and in the tool's words", () => {
    // A road drawn too short never reaches the worker: the tool refuses it.
    const drawn = row(roadsWith(null, { error: 'roads.error.too_small' }));
    expect(drawn).toContain(t('roads.error.too_small'));
    expect(button(drawn)).toContain('data-state="refused"');
    // A roundabout with no room is refused as a road too short; the card says what that means.
    const roundabout = row(
      roadsWith({ status: 'rejected', error: 'edit.rejected.road_too_short' }),
      true,
      (error) => (error === 'edit.rejected.road_too_short' ? 'intersections.noRoom' : error),
    );
    expect(roundabout).toContain(t('intersections.noRoom'));
    expect(roundabout).not.toContain(t('edit.rejected.road_too_short'));
  });

  it('says prices are only shown where there is no budget to spend, and not where there is', () => {
    const quoted = roadsWith({ status: 'quoted', cost: 40_000 });
    expect(row(quoted, false)).toContain(t('roads.noCharge'));
    expect(row(quoted, true)).not.toContain(t('roads.noCharge'));
  });
});
