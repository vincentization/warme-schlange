import { EPS, freeRects, isRealRect, rectWidth } from './area'
import { type Corridor, returnCorridor } from './corridor'
import { passPositions, positionsForCount } from './meander'
import type { PipePattern, Polyline, Rect, Vec2, Warning } from './types'

export type LaidPattern = {
  /** The pipe centreline, starting and ending at the connection corner. */
  polyline: Polyline
  /** The fields the pattern was laid in — the circuit's, less the return lane. */
  patternFields: Rect[]
  warnings: Warning[]
}

/** One run of pipe: where it sits, and the field whose full height it crosses. */
type Run = { u: number; field: Rect }

/** The runs of one field, kept together so the count can be adjusted per field. */
type FieldRuns = { field: Rect; runs: number[] }

const RETURN_BLOCKED: Warning = {
  code: 'return-leg-blocked',
  message:
    'Rückführung nicht möglich — am Anschlussrand ist kein durchgehender Weg frei. ' +
    'Verlegeart „Schnecke" wählen, die Anschlussecke wechseln oder die Kreise links und ' +
    'rechts der Öffnung trennen.',
}

/** Runs across every field, left to right and bottom to top, as `meanderFields` orders them. */
function fieldRuns(fields: Rect[], spacing: number): FieldRuns[] {
  return fields
    .filter(isRealRect)
    .sort((a, b) => a.u0 - b.u0 || a.v0 - b.v0)
    .map((field) => ({ field, runs: passPositions(field, spacing) }))
    .filter((entry) => entry.runs.length > 0)
}

/**
 * Make the total run count even.
 *
 * Every run crosses its field from end to end, so every run puts the pipe on
 * the opposite edge from where it picked it up. After an even number of runs
 * the pipe is back at the edge it started from — which is the whole point, for
 * both patterns: the meander needs to finish over its return lane, and the
 * spiral needs both its ends at the connection corner. An odd count is fixed by
 * giving the widest field one run more, where the tighter pitch shows least.
 */
function withEvenRunCount(entries: FieldRuns[]): FieldRuns[] {
  const total = entries.reduce((sum, entry) => sum + entry.runs.length, 0)
  if (total === 0 || total % 2 === 0) return entries

  let widest = 0
  for (let i = 1; i < entries.length; i++) {
    if (rectWidth((entries[i] as FieldRuns).field) > rectWidth((entries[widest] as FieldRuns).field)) {
      widest = i
    }
  }

  return entries.map((entry, i) =>
    i === widest
      ? { field: entry.field, runs: positionsForCount(entry.field, entry.runs.length + 1) }
      : entry,
  )
}

/**
 * Walk a sequence of runs into a polyline.
 *
 * The pipe alternates: a run that started at the bottom ends at the top, so the
 * next one is picked up at the top. That holds across field boundaries too —
 * the pipe simply carries on from where it is, which is the shortest join and
 * the reason the parity argument above works. The order of the runs is what
 * separates the two patterns; the folding is the same.
 */
function layRuns(order: Run[]): Polyline {
  const points: Vec2[] = []
  let atBottom = true

  for (const { u, field } of order) {
    const first = atBottom ? field.v0 : field.v1
    const second = atBottom ? field.v1 : field.v0
    points.push({ u, v: first }, { u, v: second })
    atBottom = !atBottom
  }

  return points
}

const flatten = (entries: FieldRuns[]): Run[] =>
  entries.flatMap((entry) => entry.runs.map((u) => ({ u, field: entry.field })))

/**
 * Bifilar order: out over every other run, back over the ones that were
 * skipped. Runs 0 and 1 are the two ends, so flow and return leave side by side
 * at the connection corner, and every pair of neighbouring runs carries one of
 * each — which is what evens the surface temperature out across the field.
 */
function bifilarOrder(runs: Run[]): Run[] {
  const out: Run[] = []
  const back: Run[] = []
  runs.forEach((run, i) => (i % 2 === 0 ? out : back).push(run))
  return [...out, ...back.reverse()]
}

/**
 * The way home from the far end of a meander: drop into the return lane, then
 * follow it back to the connection corner.
 *
 * Returns `null` when the meander did not finish over the lane — a field that
 * never reaches the connection edge (the face above a window, say) leaves the
 * pipe stranded, and a return leg crossing the pattern to reach it would be
 * worse than none.
 */
function returnLeg(
  corridor: Corridor,
  end: Vec2,
  startU: number,
  spacing: number,
): Polyline | null {
  const line = corridor.centreline

  // The last horizontal stretch of lane lying under the end of the meander —
  // last, because that is the one furthest from the corner we are heading back to.
  let joinAt: number | null = null
  let join: Vec2 | null = null
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i] as Vec2
    const b = line[i + 1] as Vec2
    if (Math.abs(b.u - a.u) <= EPS) continue
    if (end.u < Math.min(a.u, b.u) - EPS || end.u > Math.max(a.u, b.u) + EPS) continue
    joinAt = i
    join = { u: end.u, v: a.v }
  }
  if (join === null || joinAt === null) return null

  // The drop has to be the reserved spacing, straight down. Anything longer
  // means the pipe ended somewhere the lane does not run underneath.
  const drop = end.v - join.v
  if (drop < -EPS || drop > spacing + EPS) return null

  const tail: Vec2[] = [join]
  for (let i = joinAt; i >= 0; i--) tail.push(line[i] as Vec2)

  // Finish under where the meander started, rather than at the corner of the
  // usable area, so the two ends come out one spacing apart on the same run.
  const last = tail[tail.length - 1] as Vec2
  const previous = tail[tail.length - 2]
  if (
    previous &&
    Math.abs(previous.v - last.v) <= EPS &&
    startU >= Math.min(last.u, previous.u) - EPS &&
    startU <= Math.max(last.u, previous.u) + EPS
  ) {
    tail[tail.length - 1] = { u: startU, v: last.v }
  }

  return tail
}

/**
 * Lay one circuit's pipe across its fields.
 *
 * Works in the frame `frame.ts` sets up: runs go up, the circuit is connected at
 * the bottom-left corner. Both patterns start there and both end there — the
 * spiral by construction, the meander by way of a reserved return lane.
 */
export function layPattern(fields: Rect[], spacing: number, pattern: PipePattern): LaidPattern {
  if (pattern === 'spiral') {
    const entries = withEvenRunCount(fieldRuns(fields, spacing))
    return {
      polyline: layRuns(bifilarOrder(flatten(entries))),
      patternFields: entries.map((entry) => entry.field),
      warnings: [],
    }
  }

  const corridor = returnCorridor(fields, spacing)
  const patternFields = corridor
    ? fields.flatMap((field) => freeRects(field, corridor.rects))
    : fields
  const entries = withEvenRunCount(fieldRuns(patternFields, spacing))
  const polyline = layRuns(flatten(entries))

  const start = polyline[0]
  const end = polyline[polyline.length - 1]
  if (!corridor || !start || !end) {
    return { polyline, patternFields, warnings: fields.length ? [RETURN_BLOCKED] : [] }
  }

  const tail = returnLeg(corridor, end, start.u, spacing)
  return tail
    ? { polyline: [...polyline, ...tail], patternFields, warnings: [] }
    : { polyline, patternFields, warnings: [RETURN_BLOCKED] }
}
