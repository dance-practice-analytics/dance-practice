import { describe, expect, it } from 'vitest'
import { SEEK_OFFSET_S } from '../../../pose/frames'
import { createClock, frameIndex, lastFrameIndex, poseSeekTime, presentedPoseIndex, snapToFrame, type Scheduler } from './clock'

/** A scheduler the test advances by hand. */
function fakeScheduler() {
  let now = 0
  let next = 1
  const queue = new Map<number, (now: number) => void>()
  const scheduler: Scheduler = {
    now: () => now,
    request(cb) {
      queue.set(next, cb)
      return next++
    },
    cancel(id) {
      queue.delete(id)
    },
  }
  /** Runs the pending animation frames `ms` later. */
  const tick = (ms: number) => {
    now += ms
    const due = [...queue.entries()]
    queue.clear()
    for (const [, cb] of due) cb(now)
  }
  return { scheduler, tick, pending: () => queue.size }
}

describe('frame grid', () => {
  it('maps a time to the frame that contains it', () => {
    expect(frameIndex(0, 30)).toBe(0)
    expect(frameIndex(1 / 30, 30)).toBe(1)
    expect(frameIndex(0.0499, 30)).toBe(1)
    // 3 / 30 is 0.1 in floating point, a hair under frame 3 without the epsilon.
    expect(frameIndex(3 / 30, 30)).toBe(3)
    expect(frameIndex(-1, 30)).toBe(0)
  })

  it('snaps down to the start of the frame and knows the last frame', () => {
    expect(snapToFrame(0.049, 30)).toBeCloseTo(1 / 30, 9)
    expect(snapToFrame(1.234, 0)).toBe(1.234)
    expect(lastFrameIndex(39, 30)).toBe(1169)
    expect(lastFrameIndex(0.01, 30)).toBe(0)
  })
})

/**
 * Simulated playback of a clip at `videoFps` whose pose was sampled at 30 fps
 * (planFrames: sample i is the picture shown at i/30 + SEEK_OFFSET_S). For every
 * presented frame, how far (ms) the picture the drawn sample was estimated on is from
 * the picture on screen: negative = the skeleton shows an older picture (it trails).
 */
function pictureOffsets(videoFps: number, pick: (mediaTime: number) => number, rounding: 'exact' | 'ms-floor' | 'ms-ceil' = 'exact') {
  const POSE_FPS = 30
  const pts = (k: number) => {
    const t = k / videoFps
    return rounding === 'ms-floor' ? Math.floor(t * 1000) / 1000 : rounding === 'ms-ceil' ? Math.ceil(t * 1000) / 1000 : t
  }
  const frames = Math.round(videoFps * 10)
  /** Video frame shown at time s: the last one whose timestamp is <= s. */
  const shownAt = (s: number) => {
    let k = Math.floor(s * videoFps) + 1
    while (k > 0 && pts(k) > s + 1e-12) k--
    return k
  }
  const offsets: number[] = []
  const best: number[] = []
  const samples = Math.floor((frames / videoFps) * POSE_FPS) - 1
  for (let k = 1; k < frames - 2; k++) {
    const i = Math.min(samples, pick(pts(k)))
    offsets.push(((shownAt(i / POSE_FPS + SEEK_OFFSET_S) - k) / videoFps) * 1000)
    let b = Infinity
    for (let j = Math.max(0, i - 3); j <= Math.min(samples, i + 3); j++) {
      const o = ((shownAt(j / POSE_FPS + SEEK_OFFSET_S) - k) / videoFps) * 1000
      if (Math.abs(o) < Math.abs(b)) b = o
    }
    best.push(b)
  }
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length
  return {
    meanMs: mean(offsets),
    meanAbsMs: mean(offsets.map(Math.abs)),
    /** Frames where a closer sample existed. */
    worse: offsets.filter((o, n) => Math.abs(o) > Math.abs(best[n]) + 1e-6).length / offsets.length,
    bestMeanAbsMs: mean(best.map(Math.abs)),
  }
}

describe('which pose sample is drawn over the presented video frame', () => {
  const OLD = (m: number) => Math.floor(m * 30 + 0.25)

  it('30 fps clips: the exact picture, whatever the timestamp rounding', () => {
    for (const r of ['exact', 'ms-floor', 'ms-ceil'] as const) {
      expect(pictureOffsets(30, (m) => presentedPoseIndex(m, 30), r).meanAbsMs).toBe(0)
      expect(pictureOffsets(30, OLD, r).meanAbsMs).toBe(0)
    }
  })

  it('other frame rates: the nearest picture, where the old rule drew an older one', () => {
    const rows: string[] = []
    for (const vfps of [24, 25, 29.97, 50, 60]) {
      const before = pictureOffsets(vfps, OLD, 'ms-floor')
      const after = pictureOffsets(vfps, (m) => presentedPoseIndex(m, 30, 1 / vfps), 'ms-floor')
      const unknownRate = pictureOffsets(vfps, (m) => presentedPoseIndex(m, 30), 'ms-floor')
      rows.push(
        `${vfps} fps: old mean ${before.meanMs.toFixed(1)} ms (|${before.meanAbsMs.toFixed(1)}|, ${(before.worse * 100).toFixed(0)} % frames not nearest) → ` +
          `new ${after.meanMs.toFixed(1)} ms (|${after.meanAbsMs.toFixed(1)}|, ${(after.worse * 100).toFixed(0)} %), before the rate is known ${unknownRate.meanAbsMs.toFixed(1)}`,
      )
      expect(after.worse).toBe(0)
      expect(after.meanAbsMs).toBeLessThanOrEqual(before.meanAbsMs + 1e-9)
      expect(after.meanAbsMs).toBeCloseTo(after.bestMeanAbsMs, 6)
      // At 24/25 fps every presented frame holds a sample: the exact picture. (At 29.97 a
      // frame whose millisecond timestamps make it 33 ms long can fall between two samples.)
      if (vfps <= 25) expect(after.meanAbsMs).toBe(0)
    }
    console.info(rows.join('\n'))
    // The old rule trailed by a whole video frame on most frames of 29.97/24/25 fps clips.
    for (const vfps of [24, 25, 29.97]) expect(pictureOffsets(vfps, OLD).meanMs).toBeLessThan(-20)
  })

  it('pauses on the instant the pose was estimated on', () => {
    expect(poseSeekTime(0, 30)).toBeCloseTo(SEEK_OFFSET_S, 12)
    expect(poseSeekTime(45, 30)).toBeCloseTo(1.5 + SEEK_OFFSET_S, 12)
    // Drawing that paused picture picks the same sample back.
    for (let i = 0; i < 300; i++) expect(presentedPoseIndex(Math.floor(i / 30 * 1000) / 1000, 30)).toBe(i)
  })
})

describe('clock without a video', () => {
  it('advances by elapsed time times the rate', () => {
    const { scheduler, tick } = fakeScheduler()
    const clock = createClock(scheduler)
    clock.load(10, 30)
    clock.play()
    tick(50)
    tick(50)
    expect(clock.get().time).toBeCloseTo(0.1, 6)
    clock.setRate(0.5)
    tick(100)
    expect(clock.get().time).toBeCloseTo(0.15, 6)
    expect(clock.get().playing).toBe(true)
  })

  it('does not play a long stall back as a jump', () => {
    const { scheduler, tick } = fakeScheduler()
    const clock = createClock(scheduler)
    clock.load(10, 30)
    clock.play()
    tick(5000)
    expect(clock.get().time).toBeCloseTo(0.1, 6)
  })

  it('stops at the end and starts over on the next play', () => {
    const { scheduler, tick, pending } = fakeScheduler()
    const clock = createClock(scheduler)
    clock.load(0.2, 30)
    clock.play()
    for (let i = 0; i < 5; i++) tick(100)
    expect(clock.get()).toMatchObject({ time: 0.2, playing: false })
    expect(pending()).toBe(0)
    clock.play()
    expect(clock.get()).toMatchObject({ time: 0, playing: true })
  })

  it('pauses on the frame grid and steps one frame at a time, inside the clip', () => {
    const { scheduler, tick } = fakeScheduler()
    const clock = createClock(scheduler)
    clock.load(1, 30)
    clock.play()
    tick(50)
    clock.pause()
    expect(clock.get().time).toBeCloseTo(1 / 30, 9)
    clock.step(1)
    expect(frameIndex(clock.get().time, 30)).toBe(2)
    clock.step(-5)
    expect(clock.get().time).toBe(0)
    clock.step(1000)
    expect(frameIndex(clock.get().time, 30)).toBe(29)
    expect(clock.get().playing).toBe(false)
  })

  it('seeks inside the clip, snapped to a frame, without changing play state', () => {
    const { scheduler } = fakeScheduler()
    const clock = createClock(scheduler)
    clock.load(2, 30)
    clock.seek(1.01)
    expect(clock.get().time).toBeCloseTo(30 / 30, 9)
    clock.seek(-3)
    expect(clock.get().time).toBe(0)
    clock.seek(99)
    expect(frameIndex(clock.get().time, 30)).toBe(59)
    expect(clock.get().playing).toBe(false)
    clock.seek(Number.NaN)
    expect(clock.get().time).toBe(0)
  })

  it('repeats a looped span while playing', () => {
    const { scheduler, tick } = fakeScheduler()
    const clock = createClock(scheduler)
    clock.load(10, 30)
    clock.seek(1.9)
    clock.setLoop({ start: 1, end: 2 })
    clock.play()
    tick(60)
    expect(clock.get().time).toBeGreaterThan(1.9)
    tick(60)
    expect(clock.get().time).toBeCloseTo(1, 9)
    expect(clock.get().playing).toBe(true)
    // A seek past the loop is not pulled back.
    clock.seek(5)
    tick(30)
    expect(clock.get().time).toBeGreaterThan(5)
  })

  it('notifies only when something changed', () => {
    const { scheduler } = fakeScheduler()
    const clock = createClock(scheduler)
    clock.load(2, 30)
    let calls = 0
    clock.subscribe(() => calls++)
    clock.seek(1)
    clock.seek(1)
    clock.setRate(1)
    clock.pause()
    expect(calls).toBe(1)
  })
})

describe('clock led by a video', () => {
  it('stands still while the video is the source and takes the times it reports', () => {
    const { scheduler, tick, pending } = fakeScheduler()
    const clock = createClock(scheduler)
    clock.load(10, 30)
    clock.setExternal(true)
    clock.play()
    expect(pending()).toBe(0)
    tick(500)
    expect(clock.get().time).toBe(0)
    clock.report(4 / 30)
    expect(clock.get().time).toBeCloseTo(4 / 30, 9)
    clock.report(5 / 30)
    expect(frameIndex(clock.get().time, 30)).toBe(5)
  })

  it('ignores reports while paused, so scrubbing is not overridden by an old frame', () => {
    const { scheduler } = fakeScheduler()
    const clock = createClock(scheduler)
    clock.load(10, 30)
    clock.setExternal(true)
    clock.seek(2)
    clock.report(7)
    expect(clock.get().time).toBeCloseTo(2, 9)
  })

  it('finishes when the video ends and falls back to the timer when the video goes away', () => {
    const { scheduler, tick } = fakeScheduler()
    const clock = createClock(scheduler)
    clock.load(10, 30)
    clock.setExternal(true)
    clock.play()
    clock.report(9.9)
    clock.finish()
    expect(clock.get()).toMatchObject({ time: 10, playing: false })

    clock.play()
    expect(clock.get().time).toBe(0)
    clock.setExternal(false)
    tick(100)
    expect(clock.get().time).toBeCloseTo(0.1, 6)
  })

  it('wraps a looped phase on a reported time', () => {
    const { scheduler } = fakeScheduler()
    const clock = createClock(scheduler)
    clock.load(10, 30)
    clock.setExternal(true)
    clock.seek(1.5)
    clock.setLoop({ start: 1, end: 2 })
    clock.play()
    clock.report(1.97)
    clock.report(2.0)
    expect(clock.get().time).toBeCloseTo(1, 9)
  })
})
