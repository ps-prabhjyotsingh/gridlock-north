import type { TripsDemand } from '@gridlock/contracts';
// Named import only, so the notes stay out of any bundle that uses it.
import { demand } from '../../../content/demand/ON-weekday-v1.json';

/**
 * A fresh copy of the shared default weekday demand that new scenarios start
 * from (decided 2026-10-28/29): Lane A's draft from Transportation Tomorrow
 * Survey figures, for the maintainer to tune. Its notes are in the content
 * file. Not parsed here, so the app's bundle stays free of the schemas: a
 * test checks the file against the contract, and the worker checks every
 * scenario it loads.
 */
export function onWeekdayDemand(): TripsDemand {
  return JSON.parse(JSON.stringify(demand)) as TripsDemand;
}
