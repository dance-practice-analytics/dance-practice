// Angle guides on the stage (mentor review, change 4): optional lines and values drawn over
// the skeleton for the frame on screen, one toggle each. Every value uses the same formula as
// the measurement it belongs to, on the world landmarks; the lines are drawn on the picture
// landmarks. The measurements summarise these per-frame values over a phase or the clip.
// Values only: no target, no colour for better or worse.

import { distalSize, neckAngleDeg, signedKneeDev } from '../../../metrics/expressive'
import { feetAngleDeg } from '../../../metrics/feet'
import { median, norm, seen, sub } from '../../../metrics/signals'
import { LM, type PoseFrame, type PoseSeries } from '../../../pose/types'
import { trunkAt } from './timeline'

export const GUIDE_KEYS = ['trunk', 'head', 'knees', 'arms', 'feet'] as const
export type GuideKey = (typeof GUIDE_KEYS)[number]

export const GUIDE_LABELS: Record<GuideKey, string> = {
  trunk: 'Torso lean',
  head: 'Head use',
  knees: 'Knee tracking',
  arms: 'Distal expansion',
  feet: 'Foot alignment',
}

/** What each guide shows, for its tooltip. */
export const GUIDE_ABOUT: Record<GuideKey, string> = {
  trunk: 'Angle of the hips-to-shoulders line from the vertical.',
  head: 'Angle of the head (ears) against the hips-to-shoulders line.',
  knees: 'On a bent knee: where the knee points against the foot line, seen from above (inside or outside). Depends on depth.',
  arms: 'How far both hands and both feet are from the centre of the pelvis in this frame, in your leg lengths: the per-frame value behind distal expansion (dancing bigger).',
  feet: 'Angle between the two feet seen from above (0° parallel). Depends on depth.',
}

/** Guides whose value comes mostly from the pose model's depth estimate: drawn dashed, read as rough. */
export const DEPTH_GUIDES: ReadonlySet<GuideKey> = new Set(['knees', 'feet'])

export interface GuideReadings {
  trunk: number | null
  head: number | null
  knees: { left: number | null; right: number | null }
  /** Distal size of this frame (hands and feet from the pelvis centre, in leg lengths). */
  arms: number | null
  feet: number | null
}

const LEGS = [
  [LM.leftHip, LM.leftKnee, LM.leftAnkle],
  [LM.rightHip, LM.rightKnee, LM.rightAnkle],
] as const

/** The clip's leg length (median over both legs and every frame), as the phrase engine scales distal expansion. */
export function clipLegLength(series: PoseSeries | null): number | null {
  if (!series) return null
  const lengths: number[] = []
  for (const f of series.frames) {
    for (const [hip, knee, ankle] of LEGS) {
      if (seen(f.world, [hip, knee, ankle])) lengths.push(norm(sub(f.world[hip], f.world[knee])) + norm(sub(f.world[knee], f.world[ankle])))
    }
  }
  const m = median(lengths)
  return m !== null && m > 0 ? m : null
}

/** Every guide's value for one frame; null where its landmarks aren't seen (or, for knees, the knee is straight). */
export function guideReadings(frame: PoseFrame | null | undefined, leg: number | null): GuideReadings {
  const w = frame?.world ?? null
  return {
    trunk: frame ? (trunkAt(frame)?.v ?? null) : null,
    head: neckAngleDeg(w),
    knees: { left: w ? signedKneeDev(w, 'left') : null, right: w ? signedKneeDev(w, 'right') : null },
    arms: distalSize(w, leg),
    feet: feetAngleDeg(w),
  }
}

// ---------- labels ----------

export const degText = (v: number) => `${Math.round(Math.abs(v))}°`

/** Knee: '8° inside', '5° outside', 'in line' (+ = inside, as the theme). */
export function kneeText(v: number): string {
  if (Math.round(Math.abs(v)) === 0) return 'in line'
  return `${degText(v)} ${v > 0 ? 'inside' : 'outside'}`
}

/** Feet: 'parallel', '12° apart', '4° towards each other' (+ = toes apart, as the measurement). */
export function feetText(v: number): string {
  if (Math.round(Math.abs(v)) === 0) return 'parallel'
  return `${degText(v)} ${v > 0 ? 'apart' : 'towards each other'}`
}

/** '0.82× leg': distal size in leg lengths. */
export const reachText = (v: number) => `${v.toFixed(2)}× leg`
