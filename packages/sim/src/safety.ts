import { ChaosType, type IncidentCause } from '@gridlock/contracts';

// The safety model (A17). Normal drivers never crash (decision 2): the junction
// and car-following rules keep them apart. A chaos driver's risky move can
// bring two vehicles together; when they touch, it's a crash, and both stop
// where they are, blocking their lanes. When the other road user brakes hard
// and stops with less than about 1.5 s to spare, it's a near-miss. Numbers
// are first guesses, tuned in playtests.

/** A near-miss leaves less than this much time to spare, s (decision 2). */
export const NEAR_MISS_S = 1.5;
/** Braking harder than this counts as an emergency stop, m/s². */
export const NEAR_MISS_BRAKE = 4;
/** One car notes at most one near-miss in this many ticks. */
export const NEAR_MISS_COOLDOWN_TICKS = 100;
/**
 * In a junction, cars on crossing paths touch when their centres are closer
 * than this, m: about half a car's length plus half its width, where a front
 * meets a side (the contact probe's 2.5 m is stricter, for normal traffic).
 */
export const CONTACT_M = 3;
/** A runner is still taking its risk this long after going through on red, ticks (clearing the junction). */
export const RISK_AFTER_RED_TICKS = 60;
/** A speeder is still taking its risk this long after it was last over the limit, ticks. */
export const RISK_AFTER_SPEEDING_TICKS = 30;
/** A distracted driver is still reacting late this long after looking back, ticks. */
export const LATE_REACTION_TICKS = 10;
/** Share of crashes where someone is hurt, so an ambulance is called too (decision 7). */
export const CRASH_INJURY_SHARE = 0.3;
/**
 * Until tow trucks come (A19), a wreck leaves the road this many game seconds
 * after the crash, as if towed at once (as decision 30 does for breakdowns).
 */
export const CRASH_CLEAR_GAME_S = 120;

/**
 * Why a chaos driver's move caused an incident, for the explainer (C8). A
 * runner's last run was through a red light, or through a stop sign when
 * `ranStopSign`.
 */
export function causeOf(chaosType: number, ranStopSign = false): IncidentCause {
  switch (chaosType) {
    case ChaosType.speeder:
      return 'speeding';
    case ChaosType.laneWeaver:
      return 'unsafe_lane_change';
    case ChaosType.redLightRunner:
      return ranStopSign ? 'ran_stop_sign' : 'ran_red_light';
    case ChaosType.blocker:
      return 'blocked_junction';
    default:
      // A distracted driver braking late; also the rare knock-on behind a wreck.
      return 'late_braking';
  }
}
