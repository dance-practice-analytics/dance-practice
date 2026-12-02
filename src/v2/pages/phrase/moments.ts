// "Watch this moment" (mentor request): for each theme card of a phrase attempt, the part of
// THIS attempt where that movement happens, as a time window the Review stage loops.
//
// Windows come from the stored phrase result where it already holds times (pliés, folds,
// circles) and otherwise from the keypoints the stage has loaded, through the same helpers
// the engine uses (headTrunk, headLead, distalSize, bodySignals) on the same relabel-capped
// series (capRelabeled), so the window matches what the value was computed on.
//
// A window says where to look; it is never a judgement. Descriptions name the value
// ("largest head movement"), never good or bad. A theme without a value, or whose moment
// can't be placed, gets no window (the card shows no button).

import { bodySignals, BOTH_DOWN_MAX } from '../../../metrics/events'
import { distalSize, headLead, headTrunk, quantile } from '../../../metrics/expressive'
import { themeOutdated, type PhraseResult, type ThemeKey } from '../../../metrics/phrase'
import { capRelabeled } from '../../../pose/swaps'
import type { PoseSeries } from '../../../pose/types'

/** Added before and after the movement itself, s. */
export const MOMENT_PAD_S = 0.5
/** A shorter window is widened around its middle, s. */
export const MOMENT_MIN_S = 1.5
/** A longer window is cut to this around its focus, s. */
export const MOMENT_MAX_S = 5
/** Head use: the largest change of the neck angle within this span, s. */
export const HEAD_MOVE_SPAN_S = 2
/** Head leads the arms: shown up to this long after the later of the two starts, s. */
export const LEAD_FOLLOW_S = 0.7

export interface ThemeMoment {
  key: ThemeKey
  /** Clip time, s (the clock's time in Review). */
  start: number
  end: number
  /** What is shown, in neutral words: "Largest head movement". */
  what: string
}

interface Core {
  start: number
  end: number
  /** Time to keep inside when the window has to be cut. */
  focus: number
  what: string
}

const nn = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

/** Runs [i0, i1) of consecutive indices where `pred` holds. */
export function runsWhere(n: number, pred: (i: number) => boolean): [number, number][] {
  const out: [number, number][] = []
  let s = -1
  for (let i = 0; i <= n; i++) {
    const on = i < n && pred(i)
    if (on && s < 0) s = i
    else if (!on && s >= 0) {
      out.push([s, i])
      s = -1
    }
  }
  return out
}

/** Longest run; on a tie, the one with the larger `score` (then the earlier). */
function longest(runs: [number, number][], score: (r: [number, number]) => number = () => 0): [number, number] | null {
  let best: [number, number] | null = null
  for (const r of runs) {
    if (!best) best = r
    else {
      const d = r[1] - r[0] - (best[1] - best[0])
      if (d > 0 || (d === 0 && score(r) > score(best))) best = r
    }
  }
  return best
}

/**
 * Pads a movement by MOMENT_PAD_S, cuts it to MOMENT_MAX_S around its focus, widens it to
 * MOMENT_MIN_S around its middle and keeps it inside `bounds` (shifted rather than shortened
 * where the clip allows). Null when the bounds are empty.
 */
export function shapeWindow(core: { start: number; end: number; focus?: number }, bounds: { start: number; end: number }): { start: number; end: number } | null {
  const span = bounds.end - bounds.start
  if (!(span > 0) || !nn(core.start) || !nn(core.end)) return null
  let a = Math.min(core.start, core.end) - MOMENT_PAD_S
  let b = Math.max(core.start, core.end) + MOMENT_PAD_S
  if (b - a > MOMENT_MAX_S) {
    const f = nn(core.focus) ? Math.min(b, Math.max(a, core.focus)) : (a + b) / 2
    a = Math.min(Math.max(a, f - MOMENT_MAX_S / 2), b - MOMENT_MAX_S)
    b = a + MOMENT_MAX_S
  }
  if (b - a < MOMENT_MIN_S) {
    const m = (a + b) / 2
    a = m - MOMENT_MIN_S / 2
    b = m + MOMENT_MIN_S / 2
  }
  const len = Math.min(b - a, span)
  if (a < bounds.start) a = bounds.start
  if (a + len > bounds.end) a = bounds.end - len
  const r = (x: number) => Math.round(x * 1000) / 1000
  return { start: r(a), end: r(a + len) }
}

/** Times a loop can cover: the first to the last frame with keypoints. */
export function seriesBounds(series: PoseSeries): { start: number; end: number } | null {
  const n = series.frames.length
  return n ? { start: series.frames[0].t, end: series.frames[n - 1].t } : null
}

const LIMB_WORDS: Record<string, string> = { left_arm: 'left arm', right_arm: 'right arm', left_leg: 'left leg', right_leg: 'right leg' }

/**
 * One window per theme that has a value and a moment that can be placed. `series` is the
 * attempt's own keypoints (needed for head use, head lead, spinal curve, expansion and feet);
 * without it only the themes with stored times (knee tracking, circles) get a window.
 */
export function themeMoments(phrase: PhraseResult | null, series: PoseSeries | null): Partial<Record<ThemeKey, ThemeMoment>> {
  const out: Partial<Record<ThemeKey, ThemeMoment>> = {}
  if (!phrase) return out
  const has = (k: ThemeKey) => nn(phrase.themes?.[k]?.value) && !themeOutdated(phrase.version, k)
  const s = series && series.frames.length ? capRelabeled(series) : null
  const bounds = s ? seriesBounds(s) : { start: 0, end: Math.max(0, ...phrase.events.map((e) => e.end), ...phrase.circles.map((c) => c.end)) }
  if (!bounds) return out
  const t = s ? s.frames.map((f) => f.t) : []
  const step = s && s.fps > 0 ? 1 / s.fps : 0
  /** Frames [i0, i1) as clip times. */
  const span = (i0: number, i1: number) => ({ start: t[i0], end: t[i1 - 1] + step })
  const put = (key: ThemeKey, core: Core | null) => {
    if (!core) return
    const w = shapeWindow(core, bounds)
    if (w) out[key] = { key, ...w, what: core.what }
  }

  // Knee tracking: the longest plié (it gives the most frames to the median).
  if (has('knee_over_toes')) {
    const plies = phrase.events.filter((e) => e.kind === 'plie')
    const best = plies.reduce<(typeof plies)[number] | null>((a, e) => (!a || e.end - e.start > a.end - a.start ? e : a), null)
    if (best) put('knee_over_toes', { start: best.start, end: best.end, focus: best.peak, what: plies.length > 1 ? 'Longest plié' : 'The plié' })
  }

  // Circle completion: the circle the value comes from (largest swept angle).
  if (has('circle_completion') && phrase.circles.length) {
    const c = phrase.circles.reduce((a, b) => (b.swept_deg > a.swept_deg ? b : a))
    put('circle_completion', { start: c.start, end: c.end, focus: (c.start + c.end) / 2, what: `Largest circle (${LIMB_WORDS[c.limb] ?? 'limb'})` })
  }

  if (!s) return out
  const n = s.frames.length
  const ht = has('neck_range') || has('upper_body_curve') ? headTrunk(s) : null

  // Head use: the largest change of the neck angle within HEAD_MOVE_SPAN_S. The value is the
  // spread of the angle over the whole clip (p5 to p95), but those two frames can be far
  // apart with other movement between them; one large change in a short span shows the head
  // itself moving.
  if (has('neck_range') && ht) {
    let best: [number, number] | null = null
    let bestD = 0
    for (let i = 0; i < n; i++) {
      const a = ht.neck[i]
      if (!nn(a)) continue
      for (let j = i + 1; j < n && t[j] - t[i] <= HEAD_MOVE_SPAN_S + 1e-9; j++) {
        const b = ht.neck[j]
        if (nn(b) && Math.abs(b - a) > bestD) {
          bestD = Math.abs(b - a)
          best = [i, j]
        }
      }
    }
    if (best) put('neck_range', { start: t[best[0]], end: t[best[1]], focus: (t[best[0]] + t[best[1]]) / 2, what: 'Largest head movement' })
  }

  // Spinal alignment & contraction: the longest stretch at or above the 95th percentile of the
  // head–trunk curve (the value); when it falls inside a fold (tilt event), the whole fold.
  if (has('upper_body_curve') && ht) {
    const vals = ht.curve.filter(nn)
    const thr = quantile(vals, 0.95)
    if (thr !== null) {
      const run = longest(
        runsWhere(n, (i) => nn(ht.curve[i]) && (ht.curve[i] as number) >= thr),
        ([i0, i1]) => Math.max(...(ht.curve.slice(i0, i1) as number[])),
      )
      if (run) {
        let peak = run[0]
        for (let i = run[0]; i < run[1]; i++) if ((ht.curve[i] as number) > (ht.curve[peak] as number)) peak = i
        const focus = t[peak]
        const fold = phrase.events.find((e) => e.kind === 'tilt' && focus >= e.start && focus < e.end)
        put('upper_body_curve', fold ? { start: fold.start, end: fold.end, focus, what: 'Largest curl, in a fold' } : { ...span(run[0], run[1]), focus, what: 'Largest curl' })
      }
    }
  }

  const leg = nn(phrase.leg_length_m) && phrase.leg_length_m > 0 ? phrase.leg_length_m : null

  // Distal expansion: the longest stretch at or above the 90th percentile of the per-frame size
  // (the "biggest moments" line of the card), focused on its largest frame.
  if (has('arm_reach') && leg) {
    const size = s.frames.map((f) => distalSize(f.world, leg))
    const thr = quantile(size.filter(nn), 0.9)
    if (thr !== null) {
      const run = longest(
        runsWhere(n, (i) => nn(size[i]) && (size[i] as number) >= thr),
        ([i0, i1]) => Math.max(...(size.slice(i0, i1) as number[])),
      )
      if (run) {
        let peak = run[0]
        for (let i = run[0]; i < run[1]; i++) if ((size[i] as number) > (size[peak] as number)) peak = i
        put('arm_reach', { ...span(run[0], run[1]), focus: t[peak], what: 'Hands and feet furthest out' })
      }
    }
  }

  // Head leads the arms: the paired start whose timing is closest to the value (the median),
  // from just before the earlier start to LEAD_FOLLOW_S after the later one.
  if (has('head_lead') && leg) {
    const value = phrase.themes.head_lead.value as number
    const pairs = headLead(s, leg).pairs
    const pair = pairs.reduce<(typeof pairs)[number] | null>((a, p) => (!a || Math.abs(p.latencyS - value) < Math.abs(a.latencyS - value) ? p : a), null)
    if (pair) {
      const a = Math.min(pair.armT, pair.headT)
      const b = Math.max(pair.armT, pair.headT)
      put('head_lead', { start: a, end: b + LEAD_FOLLOW_S, focus: a, what: 'A typical head and arm start' })
    }
  }

  // Foot alignment: the longest stretch with both feet on the floor (the frames the value is read on).
  if (has('parallel_feet')) {
    const raise = bodySignals(s).footRaise.left
    const run = longest(runsWhere(n, (i) => nn(raise[i]) && Math.abs(raise[i] as number) < BOTH_DOWN_MAX))
    if (run) {
      const w = span(run[0], run[1])
      put('parallel_feet', { ...w, focus: (w.start + w.end) / 2, what: 'Both feet on the floor' })
    }
  }

  return out
}

/**
 * True when the playhead has been moved out of a looping window (which ends the loop). Paused
 * seeks snap to the frame grid, so up to two frames (at least 0.1 s) around it still count as in.
 */
export function leftMoment(t: number, m: { start: number; end: number }, fps: number): boolean {
  const tol = Math.max(0.1, fps > 0 ? 2 / fps : 0)
  return t < m.start - tol || t > m.end + tol
}

/** "3.2–5.0 s" */
export function momentRange(m: { start: number; end: number }): string {
  return `${m.start.toFixed(1)}–${m.end.toFixed(1)} s`
}

/** "Largest head movement · 3.2–5.0 s" */
export function momentCaption(m: ThemeMoment): string {
  return `${m.what} · ${momentRange(m)}`
}
