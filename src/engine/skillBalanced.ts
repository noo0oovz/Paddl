import type { SplitContext, Unit } from './matchingShared'
import { jitter, repeatedPartners } from './matchingShared'
import { pairKey, type Counts } from './stats'
import type { Format } from './types'

/**
 * SKILL BALANCED team formation. This is the ONLY strategy that reads player skill ratings (`Unit.level`, which queue.ts fills in
 * for this mode alone). Who plays is still decided by the shared fairness rules; this only shapes the teams.
 */

const PARTNER = 4
const OPP = 1
const SKILL = 25
/** Smaller than the skill term (25 per rating point): a repeated partner is avoided when it costs little balance, never at the price of a lopsided game. */
export const SKILL_REPEAT_PARTNER_PENALTY = 6
/**
 * The most that variety (earlier partners, earlier opponents, a repeat of the last game) may add to ONE way of splitting four players.
 * It is below half of one rating point (SKILL / 2 = 12.5), so a split that is at least half a point better balanced ALWAYS wins. Without a
 * ceiling the counts grew with every game, and on a long night with a small group repeating a partnership cost more than 5 points of
 * imbalance: both 5.0s were put against both 2.5s while a perfectly even split existed.
 */
export const MAX_VARIETY = 12

/**
 * How far apart the strongest and weakest player in this group are. Added to the cost of a group so that, among players who are
 * equally owed a game, similar levels end up together. It never excludes anyone (fairness on games played is decided first), so a game
 * can always be formed and nobody sits idle waiting for a perfect match.
 */
export function skillGroupPenalty(set: Unit[]): number {
  if (set.length < 2) return 0
  const per = set.map((u) => u.level / u.ids.length) // a fixed team's level is the average of the pair
  return (Math.max(...per) - Math.min(...per)) * 12
}

/** Cost of one way to split units into two sides: balance the combined ratings, with variety as a lesser aim. Lower is better. */
export function skillSplitCost(counts: Counts, A: Unit[], B: Unit[], format: Format, ctx: SplitContext): number {
  let variety = 0
  if (format === 'doubles') {
    variety += PARTNER * (counts.partner.get(pairKey(A[0].ids[0], A[1].ids[0])) ?? 0)
    variety += PARTNER * (counts.partner.get(pairKey(B[0].ids[0], B[1].ids[0])) ?? 0)
    variety += SKILL_REPEAT_PARTNER_PENALTY * repeatedPartners(ctx.prevPartner, A, B)
  }
  const aIds = A.flatMap((u) => u.ids)
  const bIds = B.flatMap((u) => u.ids)
  for (const x of aIds) for (const y of bIds) variety += OPP * (counts.opp.get(pairKey(x, y)) ?? 0)
  const la = A.reduce((n, u) => n + u.level, 0)
  const lb = B.reduce((n, u) => n + u.level, 0)
  // Balance first. Variety is squeezed into [0, MAX_VARIETY) instead of cut off at a ceiling, so it can still tell two splits apart (a hard
  // ceiling made every split look equally repeated once a small group had played a while) but can never outweigh half a rating point.
  const squeezed = MAX_VARIETY * (1 - 1 / (1 + variety / MAX_VARIETY))
  return SKILL * Math.abs(la - lb) + squeezed + jitter(ctx, aIds, bIds)
}
