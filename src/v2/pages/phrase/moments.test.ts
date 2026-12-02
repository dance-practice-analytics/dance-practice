// "Watch this moment" windows (moments.ts) on the synthetic phrase dancer. Every number is
// made up: no footage, no participant data.

import { describe, expect, it } from 'vitest'
import { computePhrase, type PhraseResult } from '../../../metrics/phrase'
import { bump, phraseSeries, STAND, type PhrasePose } from '../../../metrics/testing/phraseDancer'
import { HEAD_MOVE_SPAN_S, LEAD_FOLLOW_S, leftMoment, MOMENT_MAX_S, MOMENT_MIN_S, MOMENT_PAD_S, momentCaption, runsWhere, shapeWindow, themeMoments } from './moments'

const at = (over: Partial<PhrasePose>): PhrasePose => ({ ...STAND, ...over })

/** Plié, right leg to the side, fold with the head curled, right-arm circle, head-led arm raise, arms overhead. */
function phrase(t: number): PhrasePose {
  if (t >= 1 && t < 2.2) return at({ plieDeg: 60 * bump(t, 1, 2.2, 0.3), turnoutDeg: 30, kneeDevDeg: 10 })
  if (t >= 2.6 && t < 4) return at({ gesture: { side: 'right', elevDeg: 90 * bump(t, 2.6, 4, 0.4), azDeg: 90 } })
  if (t >= 4.4 && t < 6) return at({ trunkDeg: 85 * bump(t, 4.4, 6, 0.4), headFlexDeg: 40 * bump(t, 4.4, 6, 0.4) })
  if (t >= 6.4 && t < 8.4) {
    const a = (-90 + 360 * Math.min(1, Math.max(0, (t - 6.5) / 1.8))) * (Math.PI / 180)
    return at({ arms: { left: { dir: [0, 0.2, -1] }, right: { dir: [0, Math.cos(a), Math.sin(a)] } } })
  }
  if (t >= 9 && t < 11) {
    const a = bump(t, 9.3, 10.8, 0.4)
    return at({ headFlexDeg: 30 * bump(t, 9, 10.5, 0.4), arms: { left: { dir: [0, 0.2 + a, -1 + 1.8 * a] }, right: { dir: [0, 0.2 + a, -1 + 1.8 * a] } } })
  }
  if (t >= 11.5 && t < 13.5) {
    const a = bump(t, 11.5, 13.5, 0.4)
    return at({ arms: { left: { dir: [0, 0.3, -1 + 2.2 * a] }, right: { dir: [0, 0.3, -1 + 2.2 * a] } } })
  }
  return STAND
}

const series = phraseSeries(phrase, 14.5)
const result = computePhrase(series)
const moments = themeMoments(result, series)

const overlaps = (w: { start: number; end: number }, a: number, b: number) => w.start < b && w.end > a
const length = (w: { start: number; end: number }) => w.end - w.start

describe('shapeWindow', () => {
  const clip = { start: 0, end: 20 }

  it('pads the movement on both sides', () => {
    expect(shapeWindow({ start: 5, end: 8 }, clip)).toEqual({ start: 5 - MOMENT_PAD_S, end: 8 + MOMENT_PAD_S })
  })

  it('widens a short movement to the minimum around its middle', () => {
    const w = shapeWindow({ start: 5, end: 5.1 }, clip) as { start: number; end: number }
    expect(length(w)).toBeCloseTo(MOMENT_MIN_S, 6)
    expect((w.start + w.end) / 2).toBeCloseTo(5.05, 6)
  })

  it('cuts a long movement to the maximum, keeping its focus inside', () => {
    const w = shapeWindow({ start: 1, end: 15, focus: 12 }, clip) as { start: number; end: number }
    expect(length(w)).toBeCloseTo(MOMENT_MAX_S, 6)
    expect(w.start).toBeLessThanOrEqual(12)
    expect(w.end).toBeGreaterThanOrEqual(12)
  })

  it('stays inside the clip, shifted rather than shortened', () => {
    expect(shapeWindow({ start: 0, end: 0.2 }, clip)).toEqual({ start: 0, end: MOMENT_MIN_S })
    expect(shapeWindow({ start: 19.9, end: 20 }, clip)).toEqual({ start: 20 - MOMENT_MIN_S, end: 20 })
    // A clip shorter than the minimum: the whole clip.
    expect(shapeWindow({ start: 0.2, end: 0.3 }, { start: 0, end: 1 })).toEqual({ start: 0, end: 1 })
    expect(shapeWindow({ start: 1, end: 2 }, { start: 3, end: 3 })).toBeNull()
  })
})

describe('leftMoment', () => {
  it('ends the loop only when the playhead is moved clearly outside the window', () => {
    const w = { start: 2, end: 4 }
    expect(leftMoment(3, w, 30)).toBe(false)
    // A seek to the start snaps to the frame before it.
    expect(leftMoment(2 - 1 / 30, w, 30)).toBe(false)
    expect(leftMoment(4.05, w, 30)).toBe(false)
    expect(leftMoment(1, w, 30)).toBe(true)
    expect(leftMoment(4.5, w, 30)).toBe(true)
    // A low frame rate widens the margin to two frames.
    expect(leftMoment(1.8, w, 8)).toBe(false)
  })
})

describe('runsWhere', () => {
  it('returns half-open runs, including one that reaches the end', () => {
    const v = [0, 1, 1, 0, 1]
    expect(runsWhere(v.length, (i) => v[i] === 1)).toEqual([
      [1, 3],
      [4, 5],
    ])
  })
})

describe('themeMoments', () => {
  it('gives every measured theme a window inside the clip, at least the minimum long', () => {
    const measured = Object.entries(result.themes).filter(([, r]) => r.value !== null).map(([k]) => k)
    expect(measured.length).toBeGreaterThanOrEqual(6)
    for (const k of measured) {
      const m = moments[k as keyof typeof moments]
      expect(m, k).toBeDefined()
      expect(m!.start).toBeGreaterThanOrEqual(0)
      expect(m!.end).toBeLessThanOrEqual(series.frames[series.frames.length - 1].t + 1e-9)
      expect(length(m!)).toBeGreaterThanOrEqual(MOMENT_MIN_S - 1e-6)
      expect(length(m!)).toBeLessThanOrEqual(MOMENT_MAX_S + 1e-6)
    }
  })

  it('knee tracking: the plié, with its padding', () => {
    const plie = result.events.find((e) => e.kind === 'plie')!
    const m = moments.knee_over_toes!
    expect(m.what).toBe('The plié')
    expect(m.start).toBeCloseTo(plie.start - MOMENT_PAD_S, 6)
    expect(m.end).toBeCloseTo(plie.end + MOMENT_PAD_S, 6)
  })

  it('circle completion: the largest circle', () => {
    const c = result.circles.reduce((a, b) => (b.swept_deg > a.swept_deg ? b : a))
    const m = moments.circle_completion!
    expect(m.start).toBeLessThanOrEqual(c.start)
    expect(m.end).toBeGreaterThanOrEqual(c.end)
    expect(m.what).toMatch(/^Largest circle \(right arm\)$/)
  })

  it('spinal alignment & contraction: the fold with the head curled', () => {
    const fold = result.events.find((e) => e.kind === 'tilt')!
    const m = moments.upper_body_curve!
    expect(m.what).toBe('Largest curl, in a fold')
    expect(m.start).toBeCloseTo(fold.start - MOMENT_PAD_S, 6)
    expect(m.end).toBeCloseTo(fold.end + MOMENT_PAD_S, 6)
  })

  it('head use: a stretch where the head moves, no longer than the search span plus padding', () => {
    const m = moments.neck_range!
    expect(m.what).toBe('Largest head movement')
    // Only the fold (40°) and the nod (30°) move the head relative to the trunk: the fold is larger.
    expect(overlaps(m, 4.4, 6)).toBe(true)
    expect(length(m)).toBeLessThanOrEqual(HEAD_MOVE_SPAN_S + 2 * MOMENT_PAD_S + 1e-6)
  })

  it('head leads the arms: one paired start of the head-led arm raise (going up or coming down)', () => {
    const m = moments.head_lead
    expect(result.themes.head_lead.value).not.toBeNull()
    expect(m).toBeDefined()
    expect(m!.what).toBe('A typical head and arm start')
    // The raise (9–11 s) has two paired starts, out and back; the window holds one of them.
    expect(m!.start).toBeGreaterThanOrEqual(9 - MOMENT_PAD_S - 1e-6)
    expect(m!.end).toBeLessThanOrEqual(11 + LEAD_FOLLOW_S + MOMENT_PAD_S + 1e-6)
  })

  it('distal expansion: the arms overhead', () => {
    const m = moments.arm_reach!
    expect(m.what).toBe('Hands and feet furthest out')
    expect(overlaps(m, 12, 13)).toBe(true)
  })

  it('foot alignment: a stretch with both feet down, never the lifted leg', () => {
    const m = moments.parallel_feet!
    expect(m.what).toBe('Both feet on the floor')
    // The leg gesture (2.6–4 s) is the only time a foot leaves the floor; the window is cut to the maximum elsewhere.
    expect(overlaps(m, 2.9, 3.7)).toBe(false)
  })

  it('caption: what and when, in neutral words', () => {
    expect(momentCaption({ key: 'neck_range', start: 3.2, end: 5, what: 'Largest head movement' })).toBe('Largest head movement · 3.2–5.0 s')
  })

  it('no window for a theme without a value, and only stored times without keypoints', () => {
    const still = phraseSeries(() => STAND, 3)
    const r = computePhrase(still)
    const m = themeMoments(r, still)
    expect(r.themes.knee_over_toes.value).toBeNull()
    expect(m.knee_over_toes).toBeUndefined()
    expect(m.circle_completion).toBeUndefined()
    expect(m.head_lead).toBeUndefined()

    const stored = themeMoments(result, null)
    expect(Object.keys(stored).sort()).toEqual(['circle_completion', 'knee_over_toes'])
    expect(themeMoments(null, series)).toEqual({})
  })

  it('a theme measured with an earlier definition gets no window', () => {
    const old: PhraseResult = { ...result, version: 'mt2-phrase-0.4.0' }
    expect(themeMoments(old, series).arm_reach).toBeUndefined()
  })

  it('a trimmed series keeps the window inside the processed frames', () => {
    const trimmed = { ...series, trim: { startS: 1, endS: 14 }, frames: series.frames.filter((f) => f.t >= 1 && f.t < 14) }
    const m = themeMoments(computePhrase(trimmed), trimmed)
    for (const w of Object.values(m)) {
      expect(w.start).toBeGreaterThanOrEqual(1 - 1e-9)
      expect(w.end).toBeLessThan(14)
    }
  })
})
