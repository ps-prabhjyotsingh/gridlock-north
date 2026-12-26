import { useEffect, useId, useMemo, useState } from 'react';
import type { Edit, JunctionCause } from '@gridlock/contracts';
import { t } from '../i18n/play';
import { cornerFixes, sameEdits, type FixKind } from './corner-fixes';
import type { EditorMap } from './selection';
import type { Answer, Ask } from './use-ask';
import type { RoadsController } from './use-roads';

/** What a tile says under its name: its price, or that it can't be had. */
export function fixPrice(answer: Answer | undefined): string {
  if (!answer) return t('corner.fix.checking');
  if ('refused' in answer) {
    if (answer.refused === 'over_budget') return t('corner.fix.tooDear');
    // Said plainly where the reason is one the player can act on: longer roads.
    return t(answer.refused === 'road_too_short' ? 'corner.fix.tooShort' : 'corner.fix.refused');
  }
  const amount = Math.abs(answer.cost).toLocaleString('en-CA');
  if (answer.cost === 0) return t('corner.fix.free');
  return t(answer.cost < 0 ? 'corner.fix.back' : 'corner.fix.cost', { amount });
}

/** The fixes made for a cause the sim named, rather than general ones. */
const CAUSE_LED: ReadonlySet<FixKind> = new Set(['leftArrow', 'leftBay', 'balanced', 'favourMain']);

/**
 * A price as the player can use it: a quote doesn't check the money (only
 * building does), so a fix that costs more than is left is taken as refused
 * for the budget here, before it is picked.
 */
export function affordable(answer: Answer | undefined, moneyLeft?: number): Answer | undefined {
  if (!answer || 'refused' in answer || moneyLeft === undefined) return answer;
  return answer.cost > moneyLeft ? { refused: 'over_budget' } : answer;
}

/**
 * A junction's fixes as tiles (03-components.md › Corner card): each with
 * its price, asked as the card opens. Picking one prices it in the card's
 * quote row, where it is built or cancelled; the tile stays marked while its
 * quote is on screen. Lazy: the fixes come from the sim's control presets.
 */
export function CornerFixes({
  map,
  nodeId,
  cause,
  busiestRoadId,
  roads,
  ask,
  onPick,
  moneyLeft,
}: {
  map: EditorMap;
  nodeId: string;
  /** What the sim says is wrong here, if it can name it: the fixes for it come first. */
  cause?: JunctionCause;
  /** The road with the longest queue in, for "Add a lane". */
  busiestRoadId?: string;
  roads: RoadsController;
  ask: Ask;
  onPick: (edits: Edit[]) => void;
  /** The level's money left, where it has a budget: a fix that costs more is off. */
  moneyLeft?: number;
}) {
  const heading = useId();
  // The cause comes anew with each answer from the sim (once a second): the fixes follow what it says, not the object.
  const causeKey = cause ? JSON.stringify(cause) : '';
  const fixes = useMemo(
    () =>
      cornerFixes(map, nodeId, {
        ...(causeKey ? { cause: JSON.parse(causeKey) as JunctionCause } : {}),
        ...(busiestRoadId === undefined ? {} : { busiestRoadId }),
      }),
    [map, nodeId, causeKey, busiestRoadId],
  );
  // Prices by fix; asked again whenever the fixes are (a new map can change them).
  const [prices, setPrices] = useState<{ for: typeof fixes; answers: Record<string, Answer> }>({
    for: fixes,
    answers: {},
  });
  useEffect(() => {
    let current = true;
    for (const fix of fixes) {
      void ask(fix.edits).then((answer) => {
        if (!current) return;
        setPrices((before) => ({
          for: fixes,
          answers: { ...(before.for === fixes ? before.answers : {}), [fix.id]: answer },
        }));
      });
    }
    return () => {
      current = false;
    };
  }, [fixes, ask]);
  if (fixes.length === 0) return null;
  const answers = prices.for === fixes ? prices.answers : {};
  const quoted = roads.quote?.edits;
  // "Try here" only over fixes made for the cause the sim named here; a queue
  // backing up from another junction (spillback) gets general fixes.
  const led = fixes.some((fix) => CAUSE_LED.has(fix.kind));
  return (
    <section className="fixes" aria-labelledby={heading}>
      <h3 id={heading}>{t(led ? 'corner.tryHere' : 'corner.generalFixes')}</h3>
      <div className="fix-tiles">
        {fixes.map((fix) => {
          const answer = affordable(answers[fix.id], moneyLeft);
          return (
            <button
              key={fix.id}
              className="fix-tile"
              aria-pressed={!!quoted && sameEdits(quoted, fix.edits)}
              disabled={roads.busy || (!!answer && 'refused' in answer)}
              onClick={() => onPick(fix.edits)}
            >
              <strong>{t(fix.label)}</strong>
              {fix.road && (
                <span className="fix-road">{t('corner.fix.on', { road: fix.road })}</span>
              )}
              <span className="fix-price">{fixPrice(answer)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
