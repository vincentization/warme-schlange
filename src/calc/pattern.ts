import { EPS, freeRects, isRealRect, rectWidth } from './area'
import { type Corridor, returnCorridor } from './corridor'
import { passPositions, positionsForCount } from './meander'
import { type LooseJoin, type Run, traverseCells } from './traverse'
import type { PipePattern, Polyline, Rect, Vec2, Warning } from './types'

export type LaidPattern = {
  /** The pipe centreline, starting and ending at the connection corner. */
  polyline: Polyline
  /** The fields the pattern was laid in — the circuit's, less the return lane. */
  patternFields: Rect[]
  /**
   * Fields the pipe could not reach without crossing an opening — the wall
   * beyond a keep-out zone that runs the full height, say. They get no pipe; the
   * caller takes them out of the circuit's area and reports them, and lays the
   * rest again without them.
   */
  leftover: Rect[]
  /**
   * What was given up to keep the raster: the rest of a lane a part run only
   * laid some of, and a lane the way home could not sweep without doubling back.
   * Unheated like `leftover`, but laying the room again without it would change
   * nothing — the pipe was there and went past.
   */
  givenUp: Rect[]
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
 * Walk a sequence of runs into a polyline. Each run says where it starts and
 * where it ends — `traverse.ts` works that out, run by run, from the level the
 * pipe came into the rectangle at.
 */
function layRuns(order: Run[]): Polyline {
  return order.flatMap((run) => [
    { u: run.u, v: run.from },
    { u: run.u, v: run.to },
  ])
}

/** One run of a spiral before it is known which way round it goes. */
type Pass = { u: number; field: Rect }

/**
 * Turn an order of runs into runs proper: the pipe alternates, so a run that
 * started at the bottom ends at the top and the next one is picked up there.
 * Used where the order comes from the pattern rather than from the traverse.
 */
const alternating = (order: Pass[]): Run[] =>
  order.map(({ u, field }, i) =>
    i % 2 === 0
      ? { u, field, from: field.v0, to: field.v1 }
      : { u, field, from: field.v1, to: field.v0 },
  )

const flatten = (entries: FieldRuns[]): Pass[] =>
  entries.flatMap((entry) => entry.runs.map((u) => ({ u, field: entry.field })))

/**
 * Bifilar order: out over every other run, back over the ones that were
 * skipped. Runs 0 and 1 are the two ends, so flow and return leave side by side
 * at the connection corner, and every pair of neighbouring runs carries one of
 * each — which is what evens the surface temperature out across the field.
 */
function bifilarOrder(runs: Pass[]): Pass[] {
  const out: Pass[] = []
  const back: Pass[] = []
  runs.forEach((run, i) => (i % 2 === 0 ? out : back).push(run))
  return [...out, ...back.reverse()]
}

/** One run of a sweep: where it sits and how far up it reaches. */
type Sweep = { u: number; top: number }

/**
 * Sweep a group of fields from the return lane: up and down across them, right
 * to left, starting and finishing at the lane.
 *
 * The fields are pattern fields, which start a spacing above the lane; the
 * sweep reaches down to the lane itself, because here the lane *is* the pipe —
 * there is no separate return pipe under it. Each run goes up as far as its own
 * field, so a group stepping down along the edge of a keep-out zone is followed
 * rather than levelled off.
 *
 * An even number of runs is what brings the pipe back down at the far side,
 * where the lane carries on. Where the count is odd, one more run is put in at
 * a tighter pitch — or, with the raster fixed, the last lane of the group is
 * given up instead and handed back as `skipped`, because a run put in there
 * would sit half a spacing from its neighbour.
 */
function sweepGroup(
  group: Rect[],
  base: number,
  spacing: number,
  fixedPitch: boolean,
): { points: Vec2[]; skipped: Rect[] } {
  // Right to left: the way home.
  const ordered = [...group].sort((a, b) => b.u0 - a.u0)
  let runs: Sweep[] = ordered.flatMap((field) =>
    passPositions(field, spacing)
      .map((u) => ({ u, top: field.v1 }))
      .reverse(),
  )
  const skipped: Rect[] = []

  if (runs.length % 2 === 1) {
    const last = ordered[ordered.length - 1] as Rect
    if (fixedPitch) {
      runs = runs.slice(0, runs.length - passPositions(last, spacing).length)
      skipped.push(last)
    } else {
      const bumped = positionsForCount(last, passPositions(last, spacing).length + 1)
      runs = [
        ...runs.slice(0, runs.length - passPositions(last, spacing).length),
        ...bumped.map((u) => ({ u, top: last.v1 })).reverse(),
      ]
    }
  }

  const points = runs.flatMap(({ u, top }, i) =>
    i % 2 === 0 ? [{ u, v: base }, { u, v: top }] : [{ u, v: top }, { u, v: base }],
  )
  return { points, skipped }
}

/**
 * The fields of `pickUp` that lie under one stretch of lane, gathered into
 * groups the sweep can take in one go: neighbours whose join at the top is a
 * bend the pipe can make. Every group is ordered left to right, the groups
 * themselves right to left — the order the way home passes them in.
 */
function sweepGroups(pickUp: Rect[], from: Vec2, to: Vec2, looseJoin: LooseJoin | null): Rect[][] {
  const under = pickUp
    .filter((field) => field.u0 >= to.u - EPS && field.u1 <= from.u + EPS)
    .sort((a, b) => a.u0 - b.u0)

  const groups: Rect[][] = []
  for (const field of under) {
    const group = groups[groups.length - 1]
    const last = group?.[group.length - 1]
    const joins =
      last !== undefined &&
      Math.abs(last.u1 - field.u0) <= EPS &&
      (Math.abs(last.v1 - field.v1) <= EPS || (looseJoin?.(last, field, false) ?? false))
    if (group && joins) group.push(field)
    else groups.push([field])
  }
  return groups.reverse()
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
  looseJoin: LooseJoin | null,
  fixedPitch: boolean,
): { polyline: Polyline; skipped: Rect[] } | null {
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

  return withSweeps(tail, corridor.base, pickUp, spacing, looseJoin, fixedPitch)
}

/**
 * Splice a sweep into every stretch of the way home that passes under fields to
 * pick up. The tail runs right to left, so the groups are taken in that order
 * too; the lane between two of them is the bend that joins them.
 */
function withSweeps(
  tail: Vec2[],
  base: number,
  pickUp: Rect[],
  spacing: number,
  looseJoin: LooseJoin | null,
  fixedPitch: boolean,
): { polyline: Polyline; skipped: Rect[] } {
  if (pickUp.length === 0) return { polyline: tail, skipped: [] }

  const skipped: Rect[] = []
  const out: Vec2[] = [tail[0] as Vec2]
  for (let i = 1; i < tail.length; i++) {
    const from = tail[i - 1] as Vec2
    const to = tail[i] as Vec2
    if (Math.abs(from.v - base) <= EPS && Math.abs(to.v - base) <= EPS) {
      for (const group of sweepGroups(pickUp, from, to, looseJoin)) {
        const swept = sweepGroup(group, base, spacing, fixedPitch)
        out.push(...swept.points)
        skipped.push(...swept.skipped)
      }
    }
    out.push(to)
  }
  return { polyline: dedupe(out), skipped }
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
    polyline: layRuns(alternating(bifilarOrder(flatten(entries)))),
    patternFields: entries.map((entry) => entry.field),
    leftover: [],
    givenUp: [],
    warnings: [],
  }
}

/** The meander: a walk over the fields, brought home in a reserved lane. */
function layMeander(
  fields: Rect[],
  spacing: number,
  extra: Warning[],
  looseJoin: LooseJoin | null,
  fixedPitch: boolean,
): LaidPattern {
  const corridor = returnCorridor(fields, spacing, fixedPitch)
  const patternFields = corridor
    ? fields.flatMap((field) => freeRects(field, corridor.rects))
    : fields

  const walk = corridor
    ? traverseCells(
        patternFields,
        spacing,
        corridor.base + spacing,
        onStraightLane(corridor, spacing),
        looseJoin,
        fixedPitch,
      )
    : traverseCells(patternFields, spacing, null, undefined, looseJoin, fixedPitch)
  const polyline = layRuns(walk.runs)
  // Until the way home is known to exist, nothing is picked up by it.
  const laid: LaidPattern = {
    polyline,
    patternFields,
    leftover: [...walk.leftover, ...walk.pickedUp],
    givenUp: walk.givenUp,
    warnings: extra,
  }

  const start = polyline[0]
  const end = polyline[polyline.length - 1]
  if (!corridor || !start || !end) {
    return { ...laid, warnings: [...extra, ...(fields.length ? [RETURN_BLOCKED] : [])] }
  }

  const tail = returnLeg(corridor, end, start.u, spacing, walk.pickedUp, looseJoin, fixedPitch)
  return tail
    ? {
        ...laid,
        polyline: [...polyline, ...tail.polyline],
        leftover: walk.leftover,
        givenUp: [...walk.givenUp, ...tail.skipped],
      }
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
 * `looseJoin` and `fixedPitch` are handed to the traverse — see
 * `traverseCells`. Only the floor planner passes them: its fields are the
 * columns of the room's raster, one run each, and both the joins along a
 * keep-out zone's edge and the raster itself come with that.
 */
export function layPattern(
  fields: Rect[],
  spacing: number,
  pattern: PipePattern,
  looseJoin: LooseJoin | null = null,
  fixedPitch = false,
): LaidPattern {
  const real = fields.filter(isRealRect)
  if (real.length === 0) {
    return { polyline: [], patternFields: [], leftover: [], givenUp: [], warnings: [] }
  }

  if (pattern === 'spiral') {
    if (real.length === 1) return laySpiral(real, spacing)
    return layMeander(fields, spacing, [SPIRAL_SPLIT], looseJoin, fixedPitch)
  }

  return layMeander(fields, spacing, [], looseJoin, fixedPitch)
}
