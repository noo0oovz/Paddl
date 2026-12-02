import type { SplitContext, Unit } from './matchingShared'
import { jitter, repeatedPartners } from './matchingShared'
import { pairKey, type Counts } from './stats'
import type { Format, Mode } from './types'

/**
 * FAIR PLAY team formation (Fair rotation, and the modes that are not skill-based: Winners stay, Round robin, Mystery mix).
 *
 * Everyone is treated equally whatever their skill. This file knows nothing about player ratings: it never receives a player or
 * a level, only units (ids, games, waiting) and who has partnered or faced whom. It also never looks at wins, losses or scores.
 * The only thing it decides is how to split four already-chosen players into two teams, to give partner and opponent variety.
 */

type FairMode = Exclude<Mode, 'skill'>
const WEIGHTS: Record<FairMode, { partner: number; opp: number; square: boolean }> = {
  fair: { partner: 10, opp: 3, square: false },
  winners: { partner: 10, opp: 3, square: false },
  robin: { partner: 10, opp: 8, square: true },
  mystery: { partner: 8, opp: 2, square: false },
}

/** Added when a split would pair two players who partnered in their last game: bigger than a few earlier meetings, smaller than a hard rule. */
export const REPEAT_PARTNER_PENALTY = 40

/**
 * The line order in Fair rotation, after fairness debt and the back-to-back rule have been compared: who has been waiting since the
 * earliest game, then who has played the least for the time they have been here. (Returns 0 when equal; the caller breaks the last tie.)
 */
export function fairParticipationGap(x: Unit, y: Unit): number {
  return x.last - y.last || x.rate - y.rate
}

/** Cost of one way to split four (or two) units into two sides. Lower is better. Never reads a rating. */
export function fairSplitCost(counts: Counts, A: Unit[], B: Unit[], format: Format, ctx: SplitContext, withRepeat = true): number {
  const w = WEIGHTS[ctx.mode as FairMode] ?? WEIGHTS.fair
  const pen = (c: number) => (w.square ? c * c : c)
  let cost = 0
  if (format === 'doubles') {
    cost += w.partner * pen(counts.partner.get(pairKey(A[0].ids[0], A[1].ids[0])) ?? 0)
    cost += w.partner * pen(counts.partner.get(pairKey(B[0].ids[0], B[1].ids[0])) ?? 0)
    // Fair rotation and Mystery mix (which promises a surprise every game): do not put the same two together again straight after they just
    // partnered, if another split exists. Round robin aims for even coverage over the night instead, so it is left out.
    if (withRepeat && (ctx.mode === 'fair' || ctx.mode === 'mystery')) cost += REPEAT_PARTNER_PENALTY * repeatedPartners(ctx.prevPartner, A, B)
  }
  const aIds = A.flatMap((u) => u.ids)
  const bIds = B.flatMap((u) => u.ids)
  for (const x of aIds) for (const y of bIds) cost += w.opp * pen(counts.opp.get(pairKey(x, y)) ?? 0)
  return cost + jitter(ctx, aIds, bIds)
}
