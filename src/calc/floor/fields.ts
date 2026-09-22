import { isRealRect } from '../area'
import { EPS } from '../area'
import { boundsOf, type Shape } from '../geom/polygon'
import { freeIntervals, stripIntervals } from '../geom/scan'
import type { Rect } from '../types'

/**
 * The lanes the runs of a room are laid on.
 *
 * One raster for the whole room, worked out once from its width: every run of
 * the circuit sits on a lane of this raster, whatever it has to go round on the
 * way. That is the point of it. Laying each part of a room on a raster of its
 * own — the piece left of a keep-out zone, the piece under it, the piece right
 * of it — is what lets the distance between two neighbouring runs drift: two
 * rasters that meet at the edge of a zone have nothing to do with each other,
 * and the runs either side of that edge end up anywhere between a few
 * millimetres and a full spacing apart.
 *
 * The lane pitch is the room's width divided into equal parts, as many as it
 * takes to stay at or under the asked spacing — a room 4.80 m wide at 150 mm
 * gets 32 lanes at exactly 150 mm, one 4.75 m wide gets 32 at 148 mm. It is
 * never wider than what was asked, which is the safe direction to be wrong in,
 * and it is the same everywhere in the room.
 *
 * The count is made even. Every lane turns the pipe round, so an even number of
 * them hands it back at the edge it set off from — the connection edge, where
 * the return lane is waiting for it (see `corridor.ts`). An odd count would
 * strand a room with nothing in it to go round.
 */
export type Raster = {
  /** Distance between two neighbouring lanes, m — at or under the spacing. */
  pitch: number
  /** How many lanes the room is divided into. */
  count: number
  /** The `u` the first lane's column starts at. */
  start: number
}

/** How many lines a first sweep looks along, hunting for one with room on it. */
const SEEDS = 64

/** How finely the edge of the room is then pinned down — well past a millimetre. */
const BISECTIONS = 40

/**
 * How far the pipe may reach along `u`: from the first line of the room with
 * room on it to the last.
 *
 * Not the bounding box pulled in by the margin, which is what it would be if
 * the room were a rectangle and nothing else. A slab is drawn under its walls
 * and the wall footprints are cut out of it, so the floor starts a wall
 * thickness inside the box — and a raster measured off the box would waste its
 * outermost lane on the wall and sit a hand's breadth off the room all the way
 * across.
 *
 * Found by sweeping for a line with room on it and then closing in on either
 * end of the stretch it lies in.
 */
function usableSpan(shape: Shape, clearance: number): [number, number] | null {
  const box = boundsOf(shape.outer)
  const roomOn = (u: number) => freeIntervals(shape, u, clearance).length > 0

  let seed: number | null = null
  let widest = 0
  for (let i = 0; i <= SEEDS; i++) {
    const u = box.u0 + ((box.u1 - box.u0) * i) / SEEDS
    const room = freeIntervals(shape, u, clearance).reduce((sum, [lo, hi]) => sum + hi - lo, 0)
    if (room > widest) {
      widest = room
      seed = u
    }
  }
  if (seed === null) return null

  const edge = (towards: number): number => {
    let inside = seed as number
    let outside = towards
    for (let i = 0; i < BISECTIONS; i++) {
      const mid = (inside + outside) / 2
      if (roomOn(mid)) inside = mid
      else outside = mid
    }
    return inside
  }

  return [edge(box.u0), edge(box.u1)]
}

export function roomRaster(shape: Shape, spacing: number, clearance: number): Raster | null {
  if (shape.outer.length < 3 || spacing <= EPS) return null

  const span = usableSpan(shape, clearance)
  if (!span) return null
  const [start, end] = span
  const width = end - start
  if (width <= EPS) return null

  const wanted = Math.max(1, Math.ceil(width / spacing - EPS))
  const count = wanted > 1 && wanted % 2 === 1 ? wanted + 1 : wanted

  return { pitch: width / count, count, start }
}

/**
 * The part of a room that may carry pipe, as the rectangles the wall planner
 * works in: one column per lane of the room's raster (`roomRaster`), cut where
 * the room, a shaft or a keep-out zone is in the way.
 *
 * The room — already turned so the runs go up, see `frame.ts` — is swept lane
 * by lane. A column keeps what `stripIntervals` says is clear along its whole
 * width, so a column that only just clips the corner of a zone is held back to
 * where the run may really go, and a column split by a zone comes back as two:
 * the piece under it and the piece over it, each a column of its own. From here
 * on a room is a wall face: `layPattern`, the traverse and the return lane take
 * it as it is.
 *
 * The columns are never merged, and that is deliberate. A column is exactly one
 * lane wide, so the one run it carries sits in its middle — on the raster,
 * whatever the traverse does with it. A wider rectangle would have its runs
 * spread over its own width again, which is the drift this is here to stop.
 */
export function roomFields(shape: Shape, spacing: number, clearance: number): Rect[] {
  const raster = roomRaster(shape, spacing, clearance)
  if (!raster) return []

  const out: Rect[] = []
  for (let lane = 0; lane < raster.count; lane++) {
    const u0 = raster.start + lane * raster.pitch
    const u1 = u0 + raster.pitch
    for (const [v0, v1] of stripIntervals(shape, u0, u1, clearance)) out.push({ u0, v0, u1, v1 })
  }

  return out.filter(isRealRect).sort((p, q) => p.u0 - q.u0 || p.v0 - q.v0)
}
