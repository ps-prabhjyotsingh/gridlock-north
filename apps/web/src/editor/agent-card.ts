import { AgentKind, type InspectedAgent, type InspectedTrip } from '@gridlock/contracts';
import { t, type TranslationKey } from '../i18n/play';
import { waitClock } from './why';

// What a tapped car or walker's card says (03-components.md › Vehicle /
// walker card; contract C7's `inspect` answer). Pure, so it is tested without
// a browser.

const KIND_KEYS: Record<number, TranslationKey> = {
  [AgentKind.car]: 'agent.kind.car',
  [AgentKind.van]: 'agent.kind.van',
  [AgentKind.truck]: 'agent.kind.truck',
  [AgentKind.pedestrian]: 'agent.kind.pedestrian',
  [AgentKind.ambulance]: 'agent.kind.ambulance',
  [AgentKind.fireTruck]: 'agent.kind.fire_truck',
  [AgentKind.towTruck]: 'agent.kind.tow_truck',
  [AgentKind.roadCrew]: 'agent.kind.road_crew',
};

/** The card's title: what it is ("Car", "Walker", "Tow truck"); a kind the app doesn't know is a car. */
export function agentTitle(kind: number): string {
  return t(KIND_KEYS[kind] ?? 'agent.kind.car');
}

/**
 * What it is doing, and why where the sim gives a reason: "Giving way to
 * someone crossing.", "Waiting at a light because the light is red.",
 * "Driving."
 */
export function agentSentence(agent: Pick<InspectedAgent, 'activity' | 'reason'>): string {
  const activity = t(`agent.activity.${agent.activity}`);
  return agent.reason
    ? t('agent.sentence', { activity, reason: t(`agent.reason.${agent.reason}`) })
    : t('agent.sentence.plain', { activity });
}

/** "Stopped 0:45", once it has stood still for a second; null while it moves. */
export function agentStopped(stoppedS: number): string | null {
  return stoppedS >= 1 ? t('agent.stoppedFor', { time: waitClock(stoppedS) }) : null;
}

export interface TripView {
  purpose: string;
  /** Time on the road so far, "4:10". */
  elapsed: string;
  /** What the trip would take on empty roads, "2:30". */
  empty: string;
  /** Time lost to traffic so far, "1:40"; null while the trip is still within its empty-road time. */
  stuck: string | null;
  /** The bar: how much of the time so far is the empty-road time's, 0 to 1; the rest is stuck. */
  emptyShare: number;
}

/**
 * A trip for the card's bar: its time so far against what it would take on
 * empty roads. Time past the empty-road time is time stuck; a trip not yet
 * that long has none, and its bar is all empty-road time.
 */
export function tripView(trip: InspectedTrip): TripView {
  const stuckS = Math.max(0, trip.elapsedS - trip.emptyRoadS);
  return {
    purpose: t(`agent.trip.purpose.${trip.purpose}`),
    elapsed: waitClock(trip.elapsedS),
    empty: waitClock(trip.emptyRoadS),
    stuck: stuckS >= 1 ? waitClock(stuckS) : null,
    emptyShare: trip.elapsedS > 0 ? Math.min(1, trip.emptyRoadS / trip.elapsedS) : 1,
  };
}
