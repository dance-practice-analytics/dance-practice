import { describe, expect, it } from 'vitest'
import { decodeSeries, encodeSeries } from './codec'
import { displaySeries, unsmoothImage, zeroPhaseLowPass } from './display'
import { ONE_EURO_DEFAULTS, OneEuroFilter, OneEuroInverse, smoothSeries } from './oneEuro'
import { LANDMARK_COUNT, type Landmark, type PoseFrame, type PoseSeries } from './types'

// Mentor change 10: the skeleton must not trail the body. Everything here is synthetic.

const FPS = 30
const WRIST = 15

function rng(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Gaussian noise (Box–Muller) from a seeded PRNG. */
function gauss(seed: number) {
  const r = rng(seed)
  return () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r())
}

type Motion = (t: number) => number

/** A pose whose image landmarks all move along x by `motion(t)` (+ noise); world landmarks still. */
function series(seconds: number, motion: Motion, noise = 0, gaps: number[] = [], seed = 3): { truth: number[]; series: PoseSeries } {
  const n = Math.round(seconds * FPS)
  const g = gauss(seed)
  const truth: number[] = []
  const frames: PoseFrame[] = []
  for (let f = 0; f < n; f++) {
    const t = f / FPS
    truth.push(0.5 + motion(t))
    if (gaps.includes(f)) {
      frames.push({ t, image: null, world: null })
      continue
    }
    const image: Landmark[] = Array.from({ length: LANDMARK_COUNT }, (_, i) => ({
      x: 0.5 + motion(t) + (i - 16) * 0.004 + noise * g(),
      y: 0.2 + i * 0.02 + noise * g(),
      z: -0.1 + noise * g(),
      visibility: 0.9,
    }))
    const world: Landmark[] = Array.from({ length: LANDMARK_COUNT }, (_, i) => ({ x: -0.3 + i * 0.02, y: -0.8 + i * 0.05, z: 0.01 * i, visibility: 0.9 }))
    frames.push({ t, image, world })
  }
  return { truth, series: { fps: FPS, durationS: n / FPS, width: 1080, height: 1920, model: 'pose_landmarker_full', smoothed: false, frames } }
}

/** x of the drawn wrist, minus its fixed offset, so it compares with `truth`. */
const wristX = (s: PoseSeries) => s.frames.map((f) => (f.image ? f.image[WRIST].x - (WRIST - 16) * 0.004 : NaN))

/** Cross-correlation peak of `est` against `truth`, in ms (parabolic sub-frame). */
function peakMs(truth: number[], est: number[], maxLag: number): number {
  const from = 45
  const to = truth.length - 45
  const mean = (a: number[]) => a.slice(from, to).reduce((s, v) => s + v, 0) / (to - from)
  const mt = mean(truth)
  const me = mean(est)
  const corr = (lag: number) => {
    let s = 0
    for (let i = from; i < to; i++) s += (truth[i - lag] - mt) * (est[i] - me)
    return s
  }
  let best = -maxLag
  for (let l = -maxLag; l <= maxLag; l++) if (corr(l) > corr(best)) best = l
  const [a, b, c] = [corr(best - 1), corr(best), corr(best + 1)]
  const sub = a - 2 * b + c === 0 ? 0 : (0.5 * (a - c)) / (a - 2 * b + c)
  return ((best + sub) / FPS) * 1000
}

/**
 * Lag of `est` behind `truth` in ms. Positive = trails. The peak of the truth against
 * itself is subtracted: over a finite window it is not exactly at 0 for a signal with
 * several tempos.
 */
const lagMs = (truth: number[], est: number[], maxLag: number) => peakMs(truth, est, maxLag) - peakMs(truth, truth, maxLag)

/** Size of `est`'s movement against the truth's (1 = full size). */
function gain(truth: number[], est: number[]): number {
  const w = (a: number[]) => a.slice(45, -45)
  const sd = (a: number[]) => {
    const m = a.reduce((s, v) => s + v, 0) / a.length
    return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length)
  }
  return sd(w(est)) / sd(w(truth))
}

const rmsError = (truth: number[], est: number[]) => {
  const d = truth.slice(45, -45).map((v, i) => est[i + 45] - v)
  return Math.sqrt(d.reduce((s, v) => s + v * v, 0) / d.length)
}

const sine = (hz: number, amp = 0.08): Motion => (t) => amp * Math.sin(2 * Math.PI * hz * t)
/** Several incommensurate tempos, like a phrase: no single period to lock onto. */
const phrase: Motion = (t) => 0.05 * Math.sin(2 * Math.PI * 0.4 * t) + 0.04 * Math.sin(2 * Math.PI * 1.1 * t + 1) + 0.025 * Math.sin(2 * Math.PI * 2.3 * t + 2)

const stored = async (s: PoseSeries) => decodeSeries(await encodeSeries(smoothSeries(s)))

describe('skeleton lag (mentor change 10)', () => {
  it('the stored, causally smoothed image landmarks trail the body by 50–150 ms', async () => {
    const rows: string[] = []
    for (const hz of [0.5, 1, 2, 3]) {
      const { truth, series: s } = series(12, sine(hz))
      const st = wristX(await stored(s))
      const maxLag = Math.min(10, Math.floor(FPS / hz / 2) - 1)
      const lag = lagMs(truth, st, maxLag)
      rows.push(`${hz} Hz: stored lag ${lag.toFixed(0)} ms, size ${(gain(truth, st) * 100).toFixed(0)} %`)
      // Close to a first-order 1 Hz low-pass: atan(f / 1 Hz) / (2πf) of delay.
      expect(Math.abs(lag - (Math.atan(hz / ONE_EURO_DEFAULTS.minCutoff) / (2 * Math.PI * hz)) * 1000)).toBeLessThan(15)
      expect(lag).toBeGreaterThan(45)
    }
    const { truth, series: s } = series(12, phrase)
    const lag = lagMs(truth, wristX(await stored(s)), 10)
    rows.push(`phrase: stored lag ${lag.toFixed(0)} ms`)
    expect(lag).toBeGreaterThan(80)
    console.info(rows.join('\n'))
  })

  it('the drawn (display) skeleton has no lag and keeps the size of the movement', async () => {
    const rows: string[] = []
    for (const hz of [0.5, 1, 2, 3]) {
      const { truth, series: s } = series(12, sine(hz))
      const shown = wristX(displaySeries(await stored(s)))
      const maxLag = Math.min(10, Math.floor(FPS / hz / 2) - 1)
      const lag = lagMs(truth, shown, maxLag)
      rows.push(`${hz} Hz: display lag ${lag.toFixed(1)} ms, size ${(gain(truth, shown) * 100).toFixed(0)} %`)
      expect(Math.abs(lag)).toBeLessThan(2)
      expect(gain(truth, shown)).toBeGreaterThan(hz <= 2 ? 0.98 : 0.9)
    }
    const { truth, series: s } = series(12, phrase)
    const shown = wristX(displaySeries(await stored(s)))
    expect(Math.abs(lagMs(truth, shown, 10))).toBeLessThan(2)
    console.info(rows.join('\n'))
  })

  it('stays closer to the body than the stored track, with tracker noise', async () => {
    const { truth, series: s } = series(12, phrase, 0.003)
    const st = await stored(s)
    const errStored = rmsError(truth, wristX(st))
    const errShown = rmsError(truth, wristX(displaySeries(st)))
    const errRaw = rmsError(truth, wristX(s))
    console.info(`phrase + noise: rms error raw ${(errRaw * 1e3).toFixed(2)}, stored ${(errStored * 1e3).toFixed(2)}, display ${(errShown * 1e3).toFixed(2)} (thousandths of the frame)`)
    expect(errShown).toBeLessThan(errStored / 3)
    expect(errShown).toBeLessThan(errRaw * 0.8)
  })

  it('still smooths tracker jitter on a still pose', async () => {
    const { truth, series: s } = series(10, () => 0, 0.003)
    const st = await stored(s)
    const shown = wristX(displaySeries(st))
    const raw = wristX(s)
    const jitter = (a: number[]) => rmsError(truth, a)
    console.info(`still: jitter raw ${(jitter(raw) * 1e3).toFixed(2)}, stored ${(jitter(wristX(st)) * 1e3).toFixed(2)}, display ${(jitter(shown) * 1e3).toFixed(2)}`)
    expect(jitter(shown)).toBeLessThan(jitter(raw) * 0.7)
  })
})

describe('OneEuroInverse', () => {
  it('recovers the input of a OneEuroFilter exactly', () => {
    const r = rng(9)
    const filter = new OneEuroFilter(ONE_EURO_DEFAULTS)
    const inverse = new OneEuroInverse(ONE_EURO_DEFAULTS)
    for (let f = 0; f < 300; f++) {
      const t = f / FPS
      const x = 0.5 + 0.2 * Math.sin(2 * Math.PI * 1.7 * t) + (r() - 0.5) * 0.05
      expect(inverse.unfilter(filter.filter(x, t), t)).toBeCloseTo(x, 10)
    }
  })

  it('recovers the raw image landmarks from a stored keypoints file, gaps included', async () => {
    const { series: s } = series(8, phrase, 0.003, [40, 41, 42, 100])
    const back = unsmoothImage(await stored(s))
    let worst = 0
    back.forEach((lms, f) => {
      const raw = s.frames[f].image
      if (!raw) return expect(lms).toBeNull()
      lms!.forEach((lm, i) => {
        worst = Math.max(worst, Math.abs(lm.x - raw[i].x), Math.abs(lm.y - raw[i].y))
        expect(lm.visibility).toBe(raw[i].visibility)
      })
    })
    // The file rounds to 1e-4 of the frame; undoing the filter magnifies that ~6×: about 1 px.
    expect(worst).toBeLessThan(1e-3)
  })
})

describe('displaySeries', () => {
  it('changes only the image landmarks: times, gaps, world, visibility and flags stay', async () => {
    const { series: s } = series(4, sine(1), 0.002, [10, 11, 50])
    const st = await stored(s)
    st.frames[20].relabeled = true
    const shown = displaySeries(st)
    expect(shown).not.toBe(st)
    expect(displaySeries(st)).toBe(shown) // cached
    expect(shown.smoothed).toBe(st.smoothed)
    expect(shown.frames).toHaveLength(st.frames.length)
    shown.frames.forEach((f, i) => {
      expect(f.t).toBe(st.frames[i].t)
      expect(f.world).toBe(st.frames[i].world)
      expect(f.image === null).toBe(st.frames[i].image === null)
      f.image?.forEach((lm, k) => expect(lm.visibility).toBe(st.frames[i].image![k].visibility))
    })
    expect(shown.frames[20].relabeled).toBe(true)
  })

  it('draws a raw (unsmoothed) series with the zero-phase filter only', () => {
    const { series: s } = series(4, () => 0.1)
    const shown = displaySeries(s)
    shown.frames.forEach((f, i) => f.image!.forEach((lm, k) => expect(lm.x).toBeCloseTo(s.frames[i].image![k].x, 9)))
  })
})

describe('zeroPhaseLowPass', () => {
  it('keeps constants and straight lines, and leaves very short runs alone', () => {
    expect(zeroPhaseLowPass(Array(20).fill(0.3), FPS).every((v) => Math.abs(v - 0.3) < 1e-12)).toBe(true)
    const ramp = Array.from({ length: 60 }, (_, i) => 0.1 + i * 0.01)
    zeroPhaseLowPass(ramp, FPS).forEach((v, i) => expect(v).toBeCloseTo(ramp[i], 6))
    expect(zeroPhaseLowPass([1, 2, 3], FPS)).toEqual([1, 2, 3])
  })
})
