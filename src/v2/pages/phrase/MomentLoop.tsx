// While a theme's moment is watched ("Watch this moment"), the clock repeats that window.
// Moving the playhead outside it (timeline, events, frame steps) ends the loop, so it never
// holds the dancer somewhere she didn't ask for. Shared by Review and Compare (where the
// clock runs on attempt A's time, so the window is A's).

import { useEffect } from 'react'
import type { Clock } from '../review/clock'
import { useClockValue } from '../review/useClock'
import { leftMoment } from './moments'

export function MomentLoop({ clock, start, end, onLeave }: { clock: Clock; start: number; end: number; onLeave(): void }) {
  useEffect(() => {
    clock.setLoop({ start, end })
    return () => clock.setLoop(null)
  }, [clock, start, end])
  const outside = (t: number) => leftMoment(t, { start, end }, clock.get().fps)
  const left = useClockValue(clock, (s) => outside(s.time))
  useEffect(() => {
    if (left && outside(clock.get().time)) onLeave()
  })
  return null
}
