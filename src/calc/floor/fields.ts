import { EPS, isRealRect } from '../area'
import { boundsOf, type Shape } from '../geom/polygon'
import { freeIntervals, stripIntervals } from '../geom/scan'
import type { Rect } from '../types'

/** Interval ends are rounded to this, m, so strips that agree merge. */
const SNAP = 1e-6

const snap = (value: number) => Math.round(value / SNAP) * SNAP

type Interval = [number, number]

const sameIntervals = (a: Interval[], b: Interval[]) =>
  a.length === b.length &&
  a.every(([lo, hi], i) => {
    const [lo2, hi2] = b[i] as Interval
    return Math.abs(lo - lo2) <= SNAP && Math.abs(hi - hi2) <= SNAP
  })

/**
 * The stretches of `u` over which the free part of the room keeps one shape.
 *
 * Along `u` the free part can only change where a vertex is, or a clearance
 * away from one — where an edge starts, or a capsule round a corner begins or
 * ends. Between two such places it is either the same all the way across (a
 * room square to the runs) or slides steadily (under a slanted wall). The
 * pieces between them that look the same at their middle are joined, and the
 * pieces with nothing free are dropped, so what is left starts and ends exactly
 * where the pipe may start and end.
 */
function spans(shape: Shape, clearance: number): Interval[] {
  const box = boundsOf(shape.outer)
  const cuts = new Set<number>([box.u0, box.u1])
  for (const ring of [shape.outer, ...shape.holes]) {
    for (const p of ring) {
      for (const u of [p.u - clearance, p.u, p.u + clearance]) {
        if (u > box.u0 && u < box.u1) cuts.add(u)
      }
    }
  }
  const sorted = [...cuts].sort((a, b) => a - b)

  const out: Interval[] = []
  let current: { from: number; to: number; free: Interval[] } | null = null
  for (let i = 0; i + 1 < sorted.length; i++) {
    const a = sorted[i] as number
    const b = sorted[i + 1] as number
    if (b - a <= EPS / 10) continue
    const free = freeIntervals(shape, (a + b) / 2, clearance)
    if (free.length === 0) {
      if (current) out.push([current.from, current.to])
      current = null
      continue
    }
    if (current && Math.abs(current.to - a) <= EPS / 10 && sameIntervals(current.free, free)) {
      current.to = b
    } else {
      if (current) out.push([current.from, current.to])
      current = { from: a, to: b, free }
    }
  }
  if (current) out.push([current.from, current.to])
  return out
}

/**
 * The part of a room that may carry pipe, as the rectangles the wall planner
 * works in.
 *
 * The room — already turned so the runs go up, see `frame.ts` — is cut into
 * stretches where its free part keeps one shape (`spans`), and each stretch
 * into strips at most one spacing wide, the way `passPositions` spaces runs
 * across a wall field. Each strip keeps what `stripIntervals` says is clear
 * along its whole width, and neighbouring strips that agree on it are merged
 * into one rectangle. From here on a room is a wall face: `layPattern`, the
 * traverse and the return lane take it as it is.
 *
 * For a room square to its runs — nearly every room, since the runs are lined
 * up with its walls — the result is exact. A slanted edge comes out as a
 * staircase, each step held back to where the whole strip is clear, so the pipe
 * keeps its margin there too and gives up a sliver of floor for it.
 */
export function roomFields(shape: Shape, spacing: number, clearance: number): Rect[] {
  if (shape.outer.length < 3 || spacing <= EPS) return []

  const done: Rect[] = []
  let open = new Map<string, Rect>()
  for (const [from, to] of spans(shape, clearance)) {
    const width = to - from
    if (width <= EPS) continue
    const count = Math.max(1, Math.ceil(width / spacing - EPS))
    const step = width / count

    for (let k = 0; k < count; k++) {
      const a = from + k * step
      const b = k === count - 1 ? to : a + step
      const next = new Map<string, Rect>()
      for (const [lo, hi] of stripIntervals(shape, a, b, clearance)) {
        const v0 = snap(lo)
        const v1 = snap(hi)
        const key = `${v0}:${v1}`
        const running = open.get(key)
        if (running && Math.abs(running.u1 - a) <= SNAP) {
          running.u1 = b
          next.set(key, running)
          open.delete(key)
        } else {
          next.set(key, { u0: a, v0, u1: b, v1 })
        }
      }
      done.push(...open.values())
      open = next
    }
  }
  done.push(...open.values())

  return done.filter(isRealRect).sort((p, q) => p.u0 - q.u0 || p.v0 - q.v0)
}
