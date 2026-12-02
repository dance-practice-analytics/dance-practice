// The skeleton drawn over the video (mentor change 10: "it cannot be delayed").
//
// Stored keypoints are smoothed by a causal One-Euro filter (smoothSeries). For the image
// landmarks it runs with the SDD values (min cutoff 1 Hz, beta 0.007 per frame-width/s),
// which is in practice a fixed 1 Hz first-order low-pass: a causal filter of that kind
// trails the body by ~1/(2π·1 Hz) ≈ 160 ms on slow movement (125 ms at 1 Hz, 90 ms at
// 2 Hz) and shrinks fast movement (to ~45 % at 2 Hz). Drawn over the video, the skeleton
// visibly follows the dancer instead of sitting on her (see display.test.ts).
//
// The metrics engine keeps reading the stored series unchanged; only what is DRAWN
// changes. `displaySeries`:
//   1. undoes the stored image smoothing (OneEuroInverse: the filter is a known,
//      deterministic recursion, so the raw MediaPipe image landmarks come back up to the
//      0.0001 rounding of the keypoints file), then
//   2. smooths them again with a zero-phase filter: a 2nd-order Butterworth low-pass run
//      forwards and backwards (no lag at any frequency), per gap-free run of frames.
// This works for every clip already processed; nothing has to be re-processed.
// World landmarks (metres, what the measurements and the guide values use) are untouched.

import { ONE_EURO_DEFAULTS, OneEuroInverse } from './oneEuro'
import type { Landmark, PoseSeries } from './types'

/**
 * Cutoff of the zero-phase display filter, in Hz. 6 Hz is the usual cutoff for human
 * movement in biomechanics (Winter); run twice it keeps a 3 Hz movement at ~94 % of its
 * size while frame-to-frame tracker jitter (up to 15 Hz at 30 fps) is roughly halved.
 */
export const DISPLAY_CUTOFF_HZ = 6

/** Shorter runs of tracked frames are drawn as MediaPipe gave them. */
const MIN_RUN = 4

interface Biquad {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
}

/** 2nd-order Butterworth low-pass (bilinear transform with pre-warping). */
export function butterworth(cutoffHz: number, fps: number): Biquad {
  const k = Math.tan((Math.PI * Math.min(cutoffHz, fps * 0.49)) / fps)
  const norm = 1 / (1 + Math.SQRT2 * k + k * k)
  const b0 = k * k * norm
  return { b0, b1: 2 * b0, b2: b0, a1: 2 * (k * k - 1) * norm, a2: (1 - Math.SQRT2 * k + k * k) * norm }
}

/** One causal pass, started in the steady state of its first value (no start-up transient). */
function pass(x: number[], f: Biquad): number[] {
  const x0 = x[0]
  let z1 = (1 - f.b0) * x0
  let z2 = (f.b2 - f.a2) * x0
  return x.map((v) => {
    const y = f.b0 * v + z1
    z1 = f.b1 * v - f.a1 * y + z2
    z2 = f.b2 * v - f.a2 * y
    return y
  })
}

/**
 * Zero-phase low-pass of a gap-free signal (like scipy's filtfilt): the ends are padded
 * with an odd reflection, the filter runs forwards, then backwards over the result, so
 * the phase shifts cancel and nothing is delayed. Signals under MIN_RUN samples are
 * returned unchanged.
 */
export function zeroPhaseLowPass(values: readonly number[], fps: number, cutoffHz = DISPLAY_CUTOFF_HZ): number[] {
  const n = values.length
  if (n < MIN_RUN || !(fps > 0) || !(cutoffHz > 0)) return [...values]
  const f = butterworth(cutoffHz, fps)
  const pad = Math.min(n - 1, 3 * Math.ceil(fps / cutoffHz))
  const first = values[0]
  const last = values[n - 1]
  const padded: number[] = []
  for (let i = pad; i >= 1; i--) padded.push(2 * first - values[i])
  padded.push(...values)
  for (let i = n - 2; i >= n - 1 - pad; i--) padded.push(2 * last - values[i])
  const forward = pass(padded, f)
  const backward = pass(forward.reverse(), f).reverse()
  return backward.slice(pad, pad + n)
}

/** Frame times snapped back onto the sampling grid the filter saw (the file rounds them to 0.1 ms). */
const gridTime = (t: number, fps: number) => {
  const i = Math.round(t * fps)
  return Math.abs(t * fps - i) < 0.01 ? i / fps : t
}

/** Raw image landmarks of a series stored after smoothSeries (same resets at gaps). */
export function unsmoothImage(series: PoseSeries): (Landmark[] | null)[] {
  let inverses: OneEuroInverse[] = []
  return series.frames.map((frame) => {
    const lms = frame.image
    if (!lms) {
      for (const inv of inverses) inv.reset()
      return null
    }
    if (inverses.length !== lms.length * 3) {
      inverses = Array.from({ length: lms.length * 3 }, () => new OneEuroInverse(ONE_EURO_DEFAULTS))
    }
    const t = gridTime(frame.t, series.fps)
    return lms.map((lm, i) => ({
      x: inverses[i * 3].unfilter(lm.x, t),
      y: inverses[i * 3 + 1].unfilter(lm.y, t),
      z: inverses[i * 3 + 2].unfilter(lm.z, t),
      visibility: lm.visibility,
    }))
  })
}

/** Zero-phase smoothing of an image track, run by run between gaps. */
function zeroPhaseTrack(track: (Landmark[] | null)[], fps: number): (Landmark[] | null)[] {
  const out = track.slice()
  let i = 0
  while (i < track.length) {
    if (!track[i]) {
      i++
      continue
    }
    let j = i
    while (j < track.length && track[j] && track[j]!.length === track[i]!.length) j++
    const run = track.slice(i, j) as Landmark[][]
    const count = run[0].length
    const smooth = Array.from({ length: count }, (_, k) => ({
      x: zeroPhaseLowPass(run.map((f) => f[k].x), fps),
      y: zeroPhaseLowPass(run.map((f) => f[k].y), fps),
      z: zeroPhaseLowPass(run.map((f) => f[k].z), fps),
    }))
    for (let r = 0; r < run.length; r++) {
      out[i + r] = run[r].map((lm, k) => ({ x: smooth[k].x[r], y: smooth[k].y[r], z: smooth[k].z[r], visibility: lm.visibility }))
    }
    i = j
  }
  return out
}

const cache = new WeakMap<PoseSeries, PoseSeries>()

/**
 * The series to DRAW: same frames, times, world landmarks and visibility; image
 * landmarks without the stored filter's lag (see the top of this file). Never use it for
 * measurements. Cached per series object, so Review and Compare stages share one copy.
 */
export function displaySeries(series: PoseSeries): PoseSeries {
  const hit = cache.get(series)
  if (hit) return hit
  const raw = series.smoothed ? unsmoothImage(series) : series.frames.map((f) => f.image)
  const image = zeroPhaseTrack(raw, series.fps)
  const out: PoseSeries = { ...series, frames: series.frames.map((f, i) => ({ ...f, image: image[i] })) }
  cache.set(series, out)
  return out
}
