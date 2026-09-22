import { EPS, freeRects, isRealRect, rectWidth } from './area'
import { type Corridor, returnCorridor } from './corridor'
import { passPositions, positionsForCount } from './meander'
import { type LooseTop, type Run, traverseCells } from './traverse'
import type { PipePattern, Polyline, Rect, Vec2, Warning } from './types'

export type LaidPattern = {
  /** The pipe centreline, starting and ending at the connection corner. */
  polyline: Polyline
  /** The fields the pattern was laid in — the circuit's, less the return lane. */
  patternFields: Rect[]
  /**
   * Fields the pipe could not reach without crossing an opening — the wall
   * beyond a keep-out zone that runs the full height, say. They get no pipe; the
   * caller takes them out of the circuit's area and reports them.
   */
  leftover: Rect[]
  warnings: Warning[]
}

/** The runs of one field, kept together so the count can be adjusted per field. */
type FieldRuns = { field: Rect; runs: number[] }

const RETURN_BLOCKED: Warning = {
  code: 'return-leg-blocked',
  message:
    'Rückführung nicht möglich — es bleibt kein durchgehender Weg zurück zur Anschlussecke ' +
    'frei. Verlegeart „Schnecke" wählen, die Anschlussecke wechseln oder Rand- und ' +
    'Verlegeabstand verringern.',
}

const SPIRAL_SPLIT: Warning = {
  code: 'spiral-not-possible',
  message:
    'Schnecke über mehrere Teilflächen nicht möglich — eine Öffnung teilt die Fläche. ' +
    'Es wurde ein Mäander mit Rückführung verlegt.',
}

/** Runs across every field, left to right and bottom to top. */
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
 * the pipe is back at the edge it started from — which is what the spiral needs:
 * both its ends at the connection corner. An odd count is fixed by giving the
 * widest field one run more, where the tighter pitch shows least.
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
 * next one is picked up at the top. `traverse.ts` is what makes that hold across
 * a field boundary as well — it only ever hands the pipe on at an edge the next
 * field shares, so the join stays a bend on that edge instead of a diagonal.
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
 * Sweep a field from the return lane: up and down across it, right to left,
 * starting and finishing at the lane.
 *
 * The field is the pattern field, which starts a spacing above the lane; the
 * sweep reaches down to the lane itself, because here the lane *is* the pipe —
 * there is no separate return pipe under it. An even run count brings it back
 * down at the far side, where the lane carries on.
 */
function sweepFromLane(field: Rect, base: number, spacing: number): Vec2[] {
  const runs = passPositions(field, spacing)
  const even = runs.length % 2 === 0 ? runs : positionsForCount(field, runs.length + 1)

  return [...even].reverse().flatMap((u, i) =>
    i % 2 === 0
      ? [{ u, v: base }, { u, v: field.v1 }]
      : [{ u, v: field.v1 }, { u, v: base }],
  )
}

/**
 * Whether the return leg could sweep `field` on its way past: it sits right on
 * top of the lane, and the lane under it is a straight stretch on the connection
 * edge rather than a detour over a door.
 */
const onStraightLane = (corridor: Corridor, spacing: number) => (field: Rect): boolean =>
  Math.abs(field.v0 - (corridor.base + spacing)) <= EPS &&
  corridor.rects.some(
    (lane) =>
      Math.abs(lane.v0 - corridor.base) <= EPS &&
      Math.abs(lane.v1 - (corridor.base + spacing)) <= EPS &&
      lane.u0 <= field.u0 + EPS &&
      lane.u1 >= field.u1 - EPS,
  )

/**
 * The way home from the far end of a meander: drop into the return lane, then
 * follow it back to the connection corner — sweeping, on the way, every field
 * in `pickUp` that the meander left behind.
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
  pickUp: Rect[],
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

  return withSweeps(tail, corridor.base, pickUp, spacing)
}

/**
 * Splice a sweep into every stretch of the way home that passes under a field
 * to pick up. The tail runs right to left, so the fields are taken in that order
 * too; the lane between two of them is the bend that joins them.
 */
function withSweeps(tail: Vec2[], base: number, pickUp: Rect[], spacing: number): Polyline {
  if (pickUp.length === 0) return tail

  const out: Vec2[] = [tail[0] as Vec2]
  for (let i = 1; i < tail.length; i++) {
    const from = tail[i - 1] as Vec2
    const to = tail[i] as Vec2
    if (Math.abs(from.v - base) <= EPS && Math.abs(to.v - base) <= EPS) {
      const under = pickUp
        .filter((field) => field.u0 >= to.u - EPS && field.u1 <= from.u + EPS)
        .sort((a, b) => b.u0 - a.u0)
      for (const field of under) out.push(...sweepFromLane(field, base, spacing))
    }
    out.push(to)
  }
  return dedupe(out)
}

/** Drop points repeating the one before them — a zero-length step is no step. */
function dedupe(points: Vec2[]): Polyline {
  const out: Vec2[] = []
  for (const p of points) {
    const last = out[out.length - 1]
    if (!last || Math.abs(last.u - p.u) > EPS || Math.abs(last.v - p.v) > EPS) out.push(p)
  }
  return out
}

/** The bifilar spiral, which only works on a single uninterrupted field. */
function laySpiral(fields: Rect[], spacing: number): LaidPattern {
  const entries = withEvenRunCount(fieldRuns(fields, spacing))
  return {
    polyline: layRuns(bifilarOrder(flatten(entries))),
    patternFields: entries.map((entry) => entry.field),
    leftover: [],
    warnings: [],
  }
}

/** The meander: a walk over the fields, brought home in a reserved lane. */
function layMeander(
  fields: Rect[],
  spacing: number,
  extra: Warning[],
  looseTop: LooseTop | null,
): LaidPattern {
  const corridor = returnCorridor(fields, spacing)
  const patternFields = corridor
    ? fields.flatMap((field) => freeRects(field, corridor.rects))
    : fields

  const walk = corridor
    ? traverseCells(
        patternFields,
        spacing,
        corridor.base + spacing,
        onStraightLane(corridor, spacing),
        looseTop,
      )
    : traverseCells(patternFields, spacing, null, undefined, looseTop)
  const polyline = layRuns(walk.runs)
  // Until the way home is known to exist, nothing is picked up by it.
  const laid: LaidPattern = {
    polyline,
    patternFields,
    leftover: [...walk.leftover, ...walk.pickedUp],
    warnings: extra,
  }

  const start = polyline[0]
  const end = polyline[polyline.length - 1]
  if (!corridor || !start || !end) {
    return { ...laid, warnings: [...extra, ...(fields.length ? [RETURN_BLOCKED] : [])] }
  }

  const tail = returnLeg(corridor, end, start.u, spacing, walk.pickedUp)
  return tail
    ? { ...laid, polyline: [...polyline, ...tail], leftover: walk.leftover }
    : { ...laid, warnings: [...extra, RETURN_BLOCKED] }
}

/**
 * Lay one circuit's pipe across its fields.
 *
 * Works in the frame `frame.ts` sets up: runs go up, the circuit is connected at
 * the bottom-left corner. Both patterns start there and both end there — the
 * spiral by construction, the meander by way of a reserved return lane.
 *
 * The spiral needs the whole circuit to be one unbroken field: its two ends are
 * its first two runs, so it can neither reach onto a lintel nor come back off
 * one. Where an opening has split the circuit it is laid as a meander instead,
 * and says so.
 *
 * `looseTop` is handed to the traverse — see `traverseCells`. Only the floor
 * planner passes one.
 */
export function layPattern(
  fields: Rect[],
  spacing: number,
  pattern: PipePattern,
  looseTop: LooseTop | null = null,
): LaidPattern {
  const real = fields.filter(isRealRect)
  if (real.length === 0) return { polyline: [], patternFields: [], leftover: [], warnings: [] }

  if (pattern === 'spiral') {
    if (real.length === 1) return laySpiral(real, spacing)
    return layMeander(fields, spacing, [SPIRAL_SPLIT], looseTop)
  }

  return layMeander(fields, spacing, [], looseTop)
}
