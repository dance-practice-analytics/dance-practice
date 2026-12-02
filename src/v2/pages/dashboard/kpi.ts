// Dashboard, phrase focus: "Key measures" (mentor review, items 8, 9 and 15). For each phrase
// theme, the arithmetic mean of the attempts of the dancer's latest phrase session, the single
// lowest and highest attempt, and the mean over every phrase attempt filmed from the same view.
// Pure; values and plain counts only. "Lowest" and "highest" describe the number, never a verdict.
//
// Which attempts count: an attempt is averaged only when it has a value AND the body was seen
// clearly in that clip. Attempts with low camera visibility, no value, failed processing or not
// processed yet are left out and counted on the card, never averaged in as 0.
//
// Depth-limited themes (parallel feet, knees over toes, circle completion): the phrase engine caps
// their confidence at low on every clip (`DEPTH_LIMITED` in src/metrics/phrase.ts), so "low" says
// nothing about a given clip. For those themes the clip's camera visibility is read from the
// confidence score the engine computed before the cap (same thresholds, same one-step lowering
// for swapped left/right labels). The card says they are rough. Otherwise these KPIs could never
// show a value.
//
// Signed themes (parallel feet: + toes apart; knees over toes: + inside the foot line; head leads
// the arms: + head first): the average is the mean of the SIGNED values, the same values Review,
// Compare and Progress show (Progress takes medians of the signed values). A mean of magnitudes
// would read as "distance from 0°", which turns 0° into a target and drops the direction the
// dancer sees on every other screen. The cost of the signed mean is that attempts on both sides
// of 0 partly cancel, so the card says so whenever the attempts it averages lie on both sides.

import type { SessionSummary } from '../../../data/repo'
import type { CameraView } from '../../../data/schema'
import { DEPTH_LIMITED } from '../../../metrics/phrase'
import type { AttemptView } from '../../data'
import { formatNumber, NO_VALUE, VIEW_LABELS } from '../../format'
import { COMPACT_REASONS, COMPACT_TEXT, orderThemes, phraseOf, readTheme, THEME_KEYS, THEMES, type ThemeInfo, type ThemeKey } from '../phrase/model'
import { buildPhraseProgress, clipVisibility, ROUGH_TEXT } from '../progress/phraseModel'

export { clipVisibility }


/** 'Foot alignment (parallel)' → title 'Foot alignment', subtitle 'Parallel': the theme label is the one source. */
function split(key: ThemeKey): { key: ThemeKey; title: string; subtitle: string | null } {
  const m = /^(.*?)\s*\((.*)\)\s*$/.exec(THEMES[key].label)
  return m ? { key, title: m[1], subtitle: m[2].charAt(0).toUpperCase() + m[2].slice(1) } : { key, title: THEMES[key].label, subtitle: null }
}

/** The four key measures, in the mentor's order (items 11 and 15); titles from the theme labels. The rest follow as "Other themes". */
export const KEY_MEASURES: readonly { key: ThemeKey; title: string; subtitle: string | null }[] = (
  ['parallel_feet', 'knee_over_toes', 'neck_range', 'arm_reach'] as const
).map(split)

export const OTHER_THEMES: readonly ThemeKey[] = THEME_KEYS.filter((k) => !KEY_MEASURES.some((m) => m.key === k))

export interface KpiExtreme {
  attemptId: string
  number: number
  value: number
  /** 'Attempt 2 · 12°'. */
  text: string
}

export interface KpiCard {
  key: ThemeKey
  title: string
  subtitle: string | null
  /** Unit after the big number (ValueUnit). */
  unit: string
  /** Mean of the latest session's clear attempts (unrounded); null when there are none. */
  average: number | null
  /** '3.2', or '—' when there is no average. */
  averageText: string
  /** 'Average of 4 attempts' · 'Only 1 attempt with a clear camera view' · 'No average'. */
  averageLabel: string
  /** What the sign of the average means ('toes apart'); null for unsigned themes. */
  signText: string | null
  /** Single lowest / highest attempt; null with fewer than two clear attempts. */
  lowest: KpiExtreme | null
  highest: KpiExtreme | null
  /** Why there is no average (reason text); null when there is one. */
  reason: string | null
  /** 'One attempt with low camera visibility left out' etc. */
  leftOut: { text: string; title: string }[]
  /** Signed theme whose averaged attempts lie on both sides of 0; null otherwise. */
  mixedSigns: string | null
  /** 'All sessions: 15° average (23 attempts, 5 sessions)'. */
  allSessions: string
  /** Depth-limited theme: read as rough. */
  rough: string | null
  /** Hover titles. */
  averageTitle: string
  allSessionsTitle: string
  none: boolean
}

export interface KpiView {
  /** No phrase session with attempts in the chosen view. */
  empty: boolean
  cameraView: CameraView | 'unknown' | null
  sessionId: string | null
  /** 'Session 4 · Nov 20 · Diagonal view'. */
  sessionLine: string
  key: KpiCard[]
  other: KpiCard[]
  /** Definition caption under the section. */
  caption: string
}

type Reading =
  | { kind: 'clear'; value: number }
  | { kind: 'low'; value: number }
  | { kind: 'none'; reason: string; short: string | null }
  | { kind: 'pending' }

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const mean = (v: readonly number[]) => v.reduce((s, x) => s + x, 0) / v.length

function readAttempt(a: AttemptView, key: ThemeKey): Reading {
  if (a.status === 'failed') return { kind: 'none', reason: 'Processing failed for this clip.', short: 'processing failed' }
  if (!a.metrics) return { kind: 'pending' }
  const phrase = phraseOf(a.metrics)
  const r = readTheme(phrase, key)
  if (r.value === null) {
    const short = r.reasonCode && COMPACT_REASONS.has(r.reasonCode) ? (COMPACT_TEXT[r.reasonCode] ?? null) : null
    return { kind: 'none', reason: r.reason ?? 'Not measured in this clip.', short }
  }
  return clipVisibility(key, phrase?.themes?.[key]?.confidence) === 'low' ? { kind: 'low', value: r.value } : { kind: 'clear', value: r.value }
}

export function valueText(info: ThemeInfo, v: number): string {
  return `${formatNumber(v, info.decimals)}${info.unitShort}`
}

const roundTo = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d

function card(
  key: ThemeKey,
  title: string,
  subtitle: string | null,
  latest: { name: string; own: AttemptView[] } | null,
  all: { sessionId: string; own: AttemptView[] }[],
  latestId: string | null,
  viewWords: string,
): KpiCard {
  const info = THEMES[key]
  const unit = info.unitShort.trim() || info.unit
  const rough = DEPTH_LIMITED.has(key) ? ROUGH_TEXT : null

  // ----- latest session -----
  const rows = (latest?.own ?? []).map((a) => ({ a, r: readAttempt(a, key) }))
  const clear = rows.flatMap(({ a, r }) => (r.kind === 'clear' ? [{ attemptId: a.id, number: a.number, value: r.value }] : []))
  const low = rows.filter(({ r }) => r.kind === 'low')
  const none = rows.flatMap(({ a, r }) => (r.kind === 'none' ? [{ a, r }] : []))
  const pending = rows.filter(({ r }) => r.kind === 'pending')

  const average = clear.length ? mean(clear.map((c) => c.value)) : null
  const ext = (pick: (a: number, b: number) => boolean): KpiExtreme | null => {
    if (clear.length < 2) return null
    // Ties: the earlier attempt.
    const c = clear.reduce((best, x) => (pick(x.value, best.value) ? x : best))
    return { ...c, text: `Attempt ${c.number} · ${valueText(info, c.value)}` }
  }

  const leftOut: KpiCard['leftOut'] = []
  if (low.length)
    leftOut.push({
      text: `${plural(low.length, 'attempt')} with low camera visibility left out`,
      title: `Attempt ${low.map(({ a }) => a.number).join(', ')}: the body wasn’t seen clearly enough in the clip, so the value isn’t averaged.`,
    })
  if (none.length) {
    const shorts = [...new Set(none.map(({ r }) => r.short))]
    const short = shorts.length === 1 && shorts[0] ? ` (${shorts[0]})` : ''
    leftOut.push({
      text: `${plural(none.length, 'attempt')} without a value left out${short}`,
      title: none.map(({ a, r }) => `Attempt ${a.number}: ${r.reason}`).join(' '),
    })
  }
  if (pending.length)
    leftOut.push({ text: `${plural(pending.length, 'attempt')} not processed yet`, title: `Attempt ${pending.map(({ a }) => a.number).join(', ')}: not processed yet.` })

  let reason: string | null = null
  if (average === null) {
    if (!latest || !rows.length) reason = 'No phrase attempts in this view yet.'
    else if (low.length && !none.length && !pending.length)
      reason = `Every attempt in ${latest.name} had low camera visibility for this, so there is no average.`
    else if (none.length && !low.length && !pending.length) {
      const reasons = [...new Set(none.map(({ r }) => r.reason))]
      reason = reasons.length === 1 ? reasons[0] : `No attempt in ${latest.name} has a value with a clear camera view.`
    } else if (pending.length === rows.length) reason = `The attempts of ${latest.name} aren’t processed yet.`
    else reason = `No attempt in ${latest.name} has a value with a clear camera view.`
  }

  let mixedSigns: string | null = null
  if (info.sign && clear.length >= 2) {
    const shown = clear.map((c) => roundTo(c.value, info.decimals))
    const pos = shown.find((v) => v > 0)
    const neg = shown.find((v) => v < 0)
    if (pos !== undefined && neg !== undefined)
      mixedSigns = `Attempts lie on both sides of 0${info.unitShort.trim() === '°' ? '°' : ''} (${info.sign(pos)}; ${info.sign(neg)}), so they partly cancel in the average.`
  }

  const averageLabel = clear.length >= 2 ? `Average of ${clear.length} attempts` : clear.length === 1 ? 'Only 1 attempt with a clear camera view' : 'No average'
  const averageTitle =
    average === null
      ? (reason ?? 'No average.')
      : `Mean of ${plural(clear.length, 'attempt')} in ${latest!.name}${viewWords}: ${clear.map((c) => `Attempt ${c.number} ${valueText(info, c.value)}`).join(', ')}. Attempts with low camera visibility or no value are left out.`

  // ----- every session of this view -----
  const pooled = all.flatMap(({ sessionId, own }) =>
    own.flatMap((a) => {
      const r = readAttempt(a, key)
      return r.kind === 'clear' ? [{ sessionId, value: r.value }] : []
    }),
  )
  const sessionsWith = new Set(pooled.map((p) => p.sessionId))
  let allSessions: string
  let allSessionsTitle: string
  if (!pooled.length) {
    allSessions = 'All sessions: no attempt with a clear camera view yet.'
    allSessionsTitle = `No phrase attempt${viewWords} has a value with a clear camera view yet.`
  } else if (sessionsWith.size === 1 && latestId !== null && sessionsWith.has(latestId)) {
    allSessions = 'All sessions: only this session has a value so far.'
    allSessionsTitle = 'The other phrase sessions in this view have no value with a clear camera view.'
  } else {
    const avg = mean(pooled.map((p) => p.value))
    allSessions = `All sessions: ${valueText(info, avg)} average (${plural(pooled.length, 'attempt')}, ${plural(sessionsWith.size, 'session')})`
    allSessionsTitle = `Mean of every phrase attempt${viewWords} with a value and a clear camera view: ${plural(pooled.length, 'attempt')} from ${plural(sessionsWith.size, 'session')}, each attempt counted once.`
  }

  return {
    key,
    title,
    subtitle,
    unit,
    average,
    averageText: average === null ? NO_VALUE : formatNumber(average, info.decimals),
    averageLabel,
    signText: average !== null && info.sign ? info.sign(roundTo(average, info.decimals)) : null,
    lowest: ext((a, b) => a < b),
    highest: ext((a, b) => a > b),
    reason,
    leftOut,
    mixedSigns,
    allSessions,
    rough,
    averageTitle,
    allSessionsTitle,
    none: average === null,
  }
}

/**
 * Key measures of the dancer's phrase attempts. Same camera view logic as Progress (the view with
 * the most phrase sessions); the latest session is the newest one in that view with at least one
 * processed attempt (else simply the newest).
 */
export function buildKpis(sessions: readonly SessionSummary[], attempts: readonly AttemptView[], focus: readonly ThemeKey[] = [], now: Date = new Date()): KpiView {
  const progress = buildPhraseProgress(sessions, attempts, {}, now)
  const cols = progress.sessions
  const ownOf = (id: string) => attempts.filter((a) => a.session_id === id).sort((a, b) => a.created_at.localeCompare(b.created_at))
  const all = cols.map((c) => ({ sessionId: c.sessionId, own: ownOf(c.sessionId) }))
  const latestIdx = (() => {
    for (let i = all.length - 1; i >= 0; i--) if (all[i].own.some((a) => a.metrics)) return i
    return all.length - 1
  })()
  const col = latestIdx >= 0 ? cols[latestIdx] : null
  const latest = col ? { name: col.name, own: all[latestIdx].own } : null
  const view = progress.cameraView
  const viewWords = view && view !== 'unknown' ? `, ${view} view` : ''

  const key = KEY_MEASURES.map((m) => card(m.key, m.title, m.subtitle, latest, all, col?.sessionId ?? null, viewWords))
  const otherOrder = orderThemes(focus).filter((k) => OTHER_THEMES.includes(k))
  const other = otherOrder.map((k) => card(k, THEMES[k].label, null, latest, all, col?.sessionId ?? null, viewWords))

  const sessionLine = col ? [col.name, col.dateLabel, view && view !== 'unknown' ? VIEW_LABELS[view] : null].filter(Boolean).join(' · ') : 'No phrase session yet'
  const caption =
    `Average = mean of the attempts with a clear camera view in your latest phrase session${col ? ` (${col.name})` : ''}. ` +
    'Lowest and highest are single attempts and describe the value only. ' +
    `All sessions = mean of every phrase attempt filmed from the same view${view && view !== 'unknown' ? ` (${view})` : ''}. ` +
    'Attempts with low camera visibility or no value are left out, never counted as 0. ' +
    'Signed measures are averaged with their sign.'

  return { empty: !col, cameraView: view, sessionId: col?.sessionId ?? null, sessionLine, key, other, caption }
}
