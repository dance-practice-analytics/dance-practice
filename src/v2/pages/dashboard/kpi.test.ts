// Key measures of phrase attempts (Dashboard): mean of the latest session's clear attempts,
// lowest / highest attempt, mean over every session of the same view, what is left out and why.
// Synthetic values only; no participant data.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { THEME_KEYS, type PhraseResult, type ThemeKey, type ThemeResult } from '../../../metrics/phrase'
import { attempt, session } from '../notes/fixtures'
import { buildKpis, clipVisibility, KEY_MEASURES, OTHER_THEMES } from './kpi'

const NOW = new Date('2026-11-30T12:00:00')
const JUDGEMENT = /\b(better|worse|good|bad|correct|incorrect|improv|score|grade|great|poor|best|worst)/i

type Spec = number | null | { value: number | null; level?: 'high' | 'medium' | 'low'; score?: number; notes?: ThemeResult['confidence']['notes']; reason?: string }

/** A stored phrase result; depth-limited themes are capped at low as the engine does. */
function phrase(values: Partial<Record<ThemeKey, Spec>>): PhraseResult {
  const depth = new Set<ThemeKey>(['knee_over_toes', 'circle_completion', 'parallel_feet'])
  const themes = Object.fromEntries(
    THEME_KEYS.map((k) => {
      const raw = values[k] ?? null
      const s = typeof raw === 'object' && raw !== null ? raw : { value: raw }
      if (s.value === null)
        return [k, { value: null, parts: {}, confidence: { level: 'low', score: 0, reason: s.reason ?? (k === 'knee_over_toes' ? 'no_plie_detected' : 'no_valid_frames') } }]
      const score = s.score ?? 0.9
      const level = depth.has(k) ? 'low' : (s.level ?? 'high')
      return [k, { value: s.value, parts: {}, confidence: { level, score, ...(s.notes ? { notes: s.notes } : {}) } }]
    }),
  ) as PhraseResult['themes']
  return { version: 'mt2-phrase-0.5.0', duration_s: 20, tracked_share: 1, label_doubt_share: 0, leg_length_m: 0.9, events: [], anchor: null, circles: [], themes }
}

const s1 = session('s1', '2026-11-01', { movement: 'phrase', view: 'diagonal' })
const s2 = session('s2', '2026-11-08', { movement: 'phrase', view: 'diagonal' })
const s3 = session('s3', '2026-11-15', { movement: 'phrase', view: 'diagonal' })
const sf = session('sf', '2026-11-20', { movement: 'phrase', view: 'front' })
const rel = session('r1', '2026-11-21', { movement: 'releve_balance', view: 'diagonal' })

function att(id: string, s: ReturnType<typeof session>, n: number, values: Partial<Record<ThemeKey, Spec>> | null, status?: 'failed' | 'queued') {
  const a = attempt(id, s, n, values ? {} : undefined, status)
  if (values) a.metrics = { ...a.metrics!, phrase: phrase(values) }
  return a
}

const attempts = [
  // Session 1: neck 10, 20 · feet 2, 4
  att('a1', s1, 1, { neck_range: 10, parallel_feet: 2, arm_reach: 1.2 }),
  att('a2', s1, 2, { neck_range: 20, parallel_feet: 4, arm_reach: 1.4 }),
  // Session 2: no clear neck value (low camera visibility)
  att('b1', s2, 1, { neck_range: { value: 30, level: 'low' }, parallel_feet: 6 }),
  // Session 3 (latest diagonal): neck 12, 18, 14, 20, one low (99), one no value
  att('c1', s3, 1, { neck_range: 12, parallel_feet: -3, knee_over_toes: 4 }),
  att('c2', s3, 2, { neck_range: 18, parallel_feet: 5, knee_over_toes: { value: 2, score: 0.3 } }),
  att('c3', s3, 3, { neck_range: 14, parallel_feet: 1, knee_over_toes: 6 }),
  att('c4', s3, 4, { neck_range: 20, parallel_feet: { value: 9, score: 0.2 } }),
  att('c5', s3, 5, { neck_range: { value: 99, level: 'low' } }),
  att('c6', s3, 6, { neck_range: { value: null, reason: 'no_valid_frames' } }),
  // Another view and another movement: never mixed in.
  att('f1', sf, 1, { neck_range: 500 }),
  attempt('r', rel, 1, { trunk_inclination_deg: 5 }),
]
const kpis = buildKpis([sf, s3, rel, s2, s1], attempts, [], NOW)
const byKey = (k: ThemeKey) => [...kpis.key, ...kpis.other].find((c) => c.key === k)!

describe('Key measures: which cards, in which order', () => {
  it('four key measures in the mentor’s order, then the other themes', () => {
    expect(kpis.key.map((c) => c.key)).toEqual(['parallel_feet', 'knee_over_toes', 'neck_range', 'arm_reach'])
    expect(kpis.key.map((c) => c.title)).toEqual(['Foot alignment', 'Knee tracking', 'Head use', 'Distal expansion'])
    expect(kpis.key.map((c) => c.subtitle)).toEqual(['Parallel', 'Over toes', 'Release & flow', 'Dancing bigger'])
    expect(byKey('neck_range').subtitle).toBe('Release & flow')
    expect(kpis.other.map((c) => c.key)).toEqual(['head_lead', 'upper_body_curve', 'circle_completion'])
    expect(new Set([...KEY_MEASURES.map((m) => m.key), ...OTHER_THEMES])).toEqual(new Set(THEME_KEYS))
  })

  it('other themes put the dancer’s focus first', () => {
    expect(buildKpis([s3], attempts, ['circle_completion'], NOW).other.map((c) => c.key)).toEqual(['circle_completion', 'head_lead', 'upper_body_curve'])
  })

  it('uses the busiest view and the latest session in it', () => {
    expect(kpis.cameraView).toBe('diagonal')
    expect(kpis.sessionId).toBe('s3')
    expect(kpis.sessionLine).toBe('Session 3 · Nov 15 · Diagonal view')
  })
})

describe('Key measures: latest session', () => {
  const neck = byKey('neck_range')

  it('averages the clear attempts with their lowest and highest', () => {
    expect(neck.average).toBe(16)
    expect(neck.averageText).toBe('16')
    expect(neck.unit).toBe('°')
    expect(neck.averageLabel).toBe('Average of 4 attempts')
    expect(neck.lowest).toMatchObject({ attemptId: 'c1', number: 1, text: 'Attempt 1 · 12°' })
    expect(neck.highest).toMatchObject({ attemptId: 'c4', number: 4, text: 'Attempt 4 · 20°' })
    expect(neck.averageTitle).toMatch(/Mean of 4 attempts in Session 3, diagonal view: Attempt 1 12°, Attempt 2 18°, Attempt 3 14°, Attempt 4 20°/)
  })

  it('leaves out low camera visibility and missing values, and says so', () => {
    expect(neck.leftOut.map((l) => l.text)).toEqual(['1 attempt with low camera visibility left out', '1 attempt without a value left out'])
    expect(neck.leftOut[0].title).toMatch(/Attempt 5/)
    expect(neck.leftOut[1].title).toMatch(/Attempt 6: The landmarks this needs weren’t tracked well enough/)
    expect(neck.reason).toBeNull()
  })

  it('every session of the same view, counted per attempt', () => {
    // 10, 20 (S1) + 12, 18, 14, 20 (S3); S2's only value has low camera visibility; front view left out.
    expect(neck.allSessions).toBe('All sessions: 16° average (6 attempts, 2 sessions)')
    expect(neck.allSessionsTitle).toMatch(/diagonal view/)
  })

  it('signed themes: the mean keeps the sign and says when attempts lie on both sides of 0', () => {
    const feet = byKey('parallel_feet')
    // −3, 5, 1 (attempt 4 had low camera visibility in that clip)
    expect(feet.average).toBeCloseTo(1)
    expect(feet.averageText).toBe('1.0')
    expect(feet.signText).toBe('toes apart')
    expect(feet.lowest?.text).toBe('Attempt 1 · −3.0°')
    expect(feet.highest?.text).toBe('Attempt 2 · 5.0°')
    expect(feet.mixedSigns).toBe('Attempts lie on both sides of 0° (toes apart; toes towards each other), so they partly cancel in the average.')
    expect(feet.leftOut.map((l) => l.text)).toEqual(['1 attempt with low camera visibility left out', '2 attempts without a value left out'])
    expect(feet.allSessions).toBe('All sessions: 2.5° average (6 attempts, 3 sessions)')
    expect(feet.rough).toMatch(/depends on depth/)
  })

  it('depth-limited themes are averaged from the clip’s own visibility, not the design cap', () => {
    expect(clipVisibility('parallel_feet', { level: 'low', score: 0.9 })).toBe('high')
    expect(clipVisibility('parallel_feet', { level: 'low', score: 0.3 })).toBe('low')
    expect(clipVisibility('knee_over_toes', { level: 'low', score: 0.6, notes: ['left_right_labels_uncertain'] })).toBe('low')
    expect(clipVisibility('neck_range', { level: 'low', score: 0.9 })).toBe('low')
    expect(clipVisibility('arm_reach', undefined)).toBe('low')
    const knee = byKey('knee_over_toes')
    expect(knee.average).toBe(5)
    expect(knee.signText).toBe('knee inside the foot line')
    expect(knee.mixedSigns).toBeNull()
    expect(knee.leftOut.map((l) => l.text)).toEqual([
      '1 attempt with low camera visibility left out',
      '3 attempts without a value left out (no plié in this clip)',
    ])
  })

  it('no value at all: the reason, never 0', () => {
    const reach = byKey('arm_reach')
    expect(reach.none).toBe(true)
    expect(reach.average).toBeNull()
    expect(reach.averageText).toBe('—')
    expect(reach.lowest).toBeNull()
    expect(reach.reason).toBe('The landmarks this needs weren’t tracked well enough in this clip.')
    expect(reach.allSessions).toBe('All sessions: 1.30 leg lengths average (2 attempts, 1 session)')
    const circle = byKey('circle_completion')
    expect(circle.allSessions).toBe('All sessions: no attempt with a clear camera view yet.')
  })

  it('every attempt with low camera visibility: says why there is no average', () => {
    const k = buildKpis([s2], [att('b1', s2, 1, { neck_range: { value: 30, level: 'low' } })], [], NOW)
    const neck = k.key.find((c) => c.key === 'neck_range')!
    expect(neck.reason).toBe('Every attempt in Session 1 had low camera visibility for this, so there is no average.')
    expect(neck.averageLabel).toBe('No average')
  })

  it('one clear attempt: its value, no lowest or highest, and the all-sessions line says so', () => {
    const k = buildKpis([s1], [att('x', s1, 1, { neck_range: 12 })], [], NOW)
    const neck = k.key.find((c) => c.key === 'neck_range')!
    expect(neck.averageText).toBe('12')
    expect(neck.averageLabel).toBe('Only 1 attempt with a clear camera view')
    expect(neck.lowest).toBeNull()
    expect(neck.highest).toBeNull()
    expect(neck.allSessions).toBe('All sessions: only this session has a value so far.')
  })

  it('a newest session still processing: the latest processed session is used', () => {
    const s4 = session('s4', '2026-11-25', { movement: 'phrase', view: 'diagonal' })
    const k = buildKpis([s4, s3, s2, s1], [...attempts, att('d1', s4, 1, null, 'queued')], [], NOW)
    expect(k.sessionId).toBe('s3')
  })

  it('failed and unprocessed attempts are left out with their own words', () => {
    const k = buildKpis([s1], [att('x1', s1, 1, { neck_range: 12 }), att('x2', s1, 2, null, 'failed'), att('x3', s1, 3, null, 'queued')], [], NOW)
    const neck = k.key.find((c) => c.key === 'neck_range')!
    expect(neck.leftOut.map((l) => l.text)).toEqual(['1 attempt without a value left out (processing failed)', '1 attempt not processed yet'])
  })

  it('no phrase session: empty, nothing invented', () => {
    const k = buildKpis([rel], [attempt('r', rel, 1, { trunk_inclination_deg: 5 })], [], NOW)
    expect(k.empty).toBe(true)
    expect(k.key.every((c) => c.none && c.averageText === '—')).toBe(true)
  })
})

describe('Key measures: copy', () => {
  it('neutral words only', () => {
    expect(JSON.stringify(kpis)).not.toMatch(JUDGEMENT)
  })

  it('defines average, lowest/highest and all sessions', () => {
    expect(kpis.caption).toMatch(/^Average = mean of the attempts with a clear camera view in your latest phrase session \(Session 3\)\./)
    expect(kpis.caption).toMatch(/Lowest and highest are single attempts/)
    expect(kpis.caption).toMatch(/All sessions = mean of every phrase attempt filmed from the same view \(diagonal\)/)
    expect(kpis.caption).toMatch(/never counted as 0/)
  })

  it('renders the cards with hover titles and links to the lowest and highest attempts', async () => {
    const { KeyMeasures } = await import('./PhraseTiles')
    const html = renderToStaticMarkup(createElement(KeyMeasures, { kpis, focus: ['head_lead'], prefix: '', narrow: true }))
    expect(html).toContain('Key measures')
    expect(html).toContain('Head use')
    expect(html).toContain('Average of 4 attempts')
    expect(html).toContain('Lowest: <a')
    expect(html).toContain('Attempt 1 · 12°')
    expect(html).toContain('Other themes')
    expect(html).toMatch(/title="Mean of 4 attempts in Session 3/)
    expect(html).toContain('My focus')
    expect(html).toContain('Not shown as 0.')
    expect(html).not.toMatch(JUDGEMENT)
  })
})
