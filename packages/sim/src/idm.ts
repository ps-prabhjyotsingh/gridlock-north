/**
 * Intelligent Driver Model (Treiber et al.) car-following.
 * Only + − × ÷ and sqrt, so results match across engines.
 */
export interface IdmParams {
  /** Maximum acceleration, m/s². */
  maxAccel: number;
  /** Comfortable braking, m/s². */
  comfortDecel: number;
  /** Desired time gap to the leader, s. */
  timeHeadway: number;
  /** Bumper-to-bumper gap kept when stopped, m. */
  minGap: number;
}

export const DEFAULT_IDM: IdmParams = {
  maxAccel: 1.5,
  comfortDecel: 2,
  timeHeadway: 1.2,
  minGap: 2,
};

/** Hardest braking a vehicle can do, m/s². */
export const MAX_BRAKE = 9;

/** Gaps below this are treated as this, to keep the interaction term finite. */
const MIN_EFFECTIVE_GAP = 0.1;

/**
 * Acceleration for a vehicle at speed `v` (m/s) wanting `desiredSpeed`, with
 * `gap` metres to the leader's rear bumper (Infinity for an open road) and
 * `approachRate` = own speed − leader speed.
 */
export function idmAcceleration(
  v: number,
  desiredSpeed: number,
  gap: number,
  approachRate: number,
  p: IdmParams,
): number {
  const ratio = desiredSpeed > 0 ? v / desiredSpeed : 1;
  const ratio2 = ratio * ratio;
  // Well over the desired speed (a lower limit just begun), slow down only as
  // hard as is comfortable: the plain term would brake at many g.
  const overFree = 1 - ratio2 * ratio2;
  const freeFloor = -p.comfortDecel / p.maxAccel;
  const freeTerm = overFree < freeFloor ? freeFloor : overFree;
  if (gap === Number.POSITIVE_INFINITY) return p.maxAccel * freeTerm;

  const dynamicGap =
    v * p.timeHeadway + (v * approachRate) / (2 * Math.sqrt(p.maxAccel * p.comfortDecel));
  const desiredGap = p.minGap + (dynamicGap > 0 ? dynamicGap : 0);
  const q = desiredGap / (gap > MIN_EFFECTIVE_GAP ? gap : MIN_EFFECTIVE_GAP);
  const acc = p.maxAccel * (freeTerm - q * q);
  return acc < -MAX_BRAKE ? -MAX_BRAKE : acc;
}
