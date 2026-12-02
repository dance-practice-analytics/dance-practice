// "Re-run metrics": computes an attempt's metrics again from the keypoints that are
// already saved (no video needed) and replaces its metrics row. Same steps as the end
// of the pipeline in ../../pipeline.ts.

import { downloadKeypoints, saveMetrics } from '../../../data/repo'
import { computeAttempt } from '../../../metrics/attempt'
import { decodeSeries } from '../../../pose/codec'
import { client } from '../../auth'
import type { AttemptView } from '../../data'
import { getCachedSeries } from '../../pipeline'

export async function rerunMetrics(attempt: AttemptView): Promise<void> {
  const db = client()
  const series = getCachedSeries(attempt.id) ?? (await decodeSeries(await downloadKeypoints(db, attempt.id)))
  // computeAttempt, as the pipeline: the phrase engine runs for movement 'phrase' and its result is kept.
  const { movement, algorithm_version, phases, confidence, phrase, ...values } = computeAttempt(series, attempt.session.movement_type)
  await saveMetrics(db, attempt.id, { movement, algorithm_version, phases, confidence, phrase, ...values })
}
