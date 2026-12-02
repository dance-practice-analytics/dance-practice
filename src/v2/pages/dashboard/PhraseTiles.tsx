// Dashboard, phrase focus: "Key measures" (parallel feet, knees over toes in plié, head use,
// distal expansion) and the other phrase themes. Each card: the mean of the latest phrase
// session's attempts with a clear camera view, its single lowest and highest attempt, and the
// mean over every phrase attempt of the same view (model and rules: ./kpi.ts). Values only:
// "lowest" and "highest" carry no colour and no verdict. Phrase values are never mixed with
// relevé or pirouette values.

import { useMemo } from 'react'
import type { AttemptView } from '../../data'
import type { SessionSummary } from '../../../data/repo'
import { href } from '../../router'
import { useFocusThemes } from '../../focus'
import { ValueUnit } from '../../components/ValueUnit'
import type { ThemeKey } from '../phrase/model'
import { buildKpis, type KpiCard, type KpiExtreme, type KpiView } from './kpi'

export function PhraseTiles({ sessions, attempts, prefix, narrow }: { sessions: SessionSummary[]; attempts: AttemptView[]; prefix: string; narrow: boolean }) {
  const focus = useFocusThemes()
  const kpis = useMemo(() => buildKpis(sessions, attempts, focus.themes), [sessions, attempts, focus.themes])
  return <KeyMeasures kpis={kpis} focus={focus.themes} prefix={prefix} narrow={narrow} />
}

/** The section itself, without hooks (rendered in the tests). */
export function KeyMeasures({ kpis, focus, prefix, narrow }: { kpis: KpiView; focus: readonly ThemeKey[]; prefix: string; narrow: boolean }) {
  const grid = (min: number) =>
    narrow ? { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 10 } : { display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(min(${min}px, 100%), 1fr))`, gap: 12 }
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }} aria-labelledby="phr-kpi-h">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
          <h2 className="t-h3" id="phr-kpi-h">
            {prefix}Key measures
          </h2>
          <span className="t-small muted">Phrase · {kpis.sessionLine}</span>
        </div>
        <a href={href({ name: 'progress' })} className="t-small">
          Open Progress
        </a>
      </div>
      <div style={grid(230)}>
        {kpis.key.map((c) => (
          <Card key={c.key} card={c} focus={focus.includes(c.key)} narrow={narrow} />
        ))}
      </div>
      {kpis.other.length > 0 && (
        <>
          <h3 className="t-label" style={{ marginTop: 4 }}>
            Other themes
          </h3>
          <div style={grid(260)}>
            {kpis.other.map((c) => (
              <Card key={c.key} card={c} focus={focus.includes(c.key)} narrow={narrow} compact />
            ))}
          </div>
        </>
      )}
      <p className="t-caption">{kpis.caption}</p>
    </section>
  )
}

function Extreme({ label, x }: { label: string; x: KpiExtreme }) {
  return (
    <span title={`${label} value among the attempts averaged: a single attempt. It describes the value only.`}>
      {label}:{' '}
      <a href={href({ name: 'review', attemptId: x.attemptId })} style={{ color: 'inherit' }}>
        {x.text}
      </a>
    </span>
  )
}

function Card({ card, focus, narrow, compact }: { card: KpiCard; focus: boolean; narrow: boolean; compact?: boolean }) {
  const small = compact || narrow
  return (
    <div className={card.none ? 'metric is-none' : 'metric'} style={small ? { padding: 12, gap: 6 } : undefined} role="group" aria-label={card.title}>
      <span className="metric-top">
        <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <span className="metric-name" style={card.subtitle ? { color: 'var(--text)' } : undefined}>
            {card.title}
          </span>
          {card.subtitle && <span className="t-caption">{card.subtitle}</span>}
        </span>
        {focus && <span className="tag">My focus</span>}
      </span>

      <span style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <span
          className="metric-value"
          style={{ fontSize: compact ? 20 : narrow ? 24 : 28, lineHeight: compact ? '24px' : '32px', whiteSpace: 'nowrap' }}
          title={card.averageTitle}
        >
          {card.averageText}
          {!card.none && <ValueUnit unit={card.unit} />}
        </span>
        {card.signText && <span className="t-small muted">{card.signText}</span>}
      </span>
      <span className="t-small muted" title={card.averageTitle}>
        {card.averageLabel}
      </span>

      {card.reason && (
        <span className="reason hatch" style={{ display: 'block', ...(small ? { fontSize: 12, lineHeight: '16px' } : {}) }}>
          {card.reason} Not shown as 0.
        </span>
      )}

      {(card.lowest || card.highest) && (
        <span className="metric-delta" style={{ display: 'flex', flexDirection: compact && !narrow ? 'row' : 'column', flexWrap: 'wrap', columnGap: 12 }}>
          {card.lowest && <Extreme label="Lowest" x={card.lowest} />}
          {card.highest && <Extreme label="Highest" x={card.highest} />}
        </span>
      )}

      {card.mixedSigns && <span className="t-caption">{card.mixedSigns}</span>}
      {card.leftOut.map((l) => (
        <span key={l.text} className="t-caption" title={l.title}>
          {l.text}
        </span>
      ))}

      {/* Pinned to the bottom so the cards of one row line up. */}
      <span style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 4, paddingTop: 6, borderTop: '1px solid var(--line)' }}>
        <span className="metric-delta" title={card.allSessionsTitle}>
          {card.allSessions}
        </span>
        {card.rough && <span className="t-caption">{card.rough}</span>}
      </span>
    </div>
  )
}
