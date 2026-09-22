import { EPS, rectHeight, rectWidth } from '../area'
import type { Polyline, Rect, Vec2 } from '../types'

/**
 * The bifilar spiral (Schnecke) over one rectangle of floor.
 *
 * Two square spirals, one pitch apart, wound into each other: the Vorlauf
 * spirals in from the connection corner on the outer lane, turns round in the
 * middle, and the Rücklauf spirals back out on the lanes the Vorlauf skipped.
 * Every run therefore has a warm neighbour on one side and a cooler one on the
 * other, which is what evens out the floor temperature and why a Schnecke is
 * laid in living spaces.
 *
 *        ┌────────────────┐        ─── Vorlauf, lanes 0, 2, 4 …
 *        │ ┌────────────┐ │        ─ ─  Rücklauf, lanes 1, 3, 5 …
 *        │ │ ┌────────┐ │ │
 *        │ │ │ ┌────┐ │ │ │        The only turn is in the middle; both
 *        │ │ │ └──┐ │ │ │ │        ends come out side by side at the
 *        │ │ └────┘ │ │ │ │        corner, one pitch apart.
 *        │ └────────┘ │ │ │
 *        └────────────┘ │ │
 *                       ▲ ▼
 *
 * Each spiral is walked from the bottom-left with each of its sides stepping in
 * by two pitches a lap, so the other spiral's lanes land exactly between them.
 * The steps happen at the corners, one per side, as they do on a hand-laid
 * Schnecke — there are no diagonals and nothing crosses.
 *
 * The pitch is chosen so that the lanes fill the shorter side exactly: an even
 * number of runs across it, at or just under the asked spacing. A strip only
 * two lanes wide has no room for a second winding and comes out as the single
 * hairpin it has to be, folded along its length.
 */
export function concentricSpiral(rect: Rect, spacing: number): Polyline {
  const short = Math.min(rectWidth(rect), rectHeight(rect))
  if (short <= EPS || spacing <= EPS) return []

  const lanes = 2 * Math.max(1, Math.ceil(short / (2 * spacing) - EPS))
  const pitch = short / lanes

  // Walked with the long side up, so that the first leg — and the hairpin a
  // two-lane strip comes down to — runs along the room's length.
  const flip = rectWidth(rect) > rectHeight(rect)
  const box = flip ? transposeRect(rect) : rect

  // The Vorlauf takes the outermost lane, the Rücklauf the one inside it; both
  // step by two pitches a lap, so they interleave at one pitch. The Vorlauf is
  // walked first and keeps the middle: the Rücklauf winds in only as far as it
  // can without meeting it, and the two are joined there.
  const flow = spiralIn(inset(box, 0.5 * pitch), 2 * pitch)
  const back = spiralIn(inset(box, 1.5 * pitch), 2 * pitch, (from, to) => !hits(flow, from, to))

  // Walked backwards the Rücklauf runs from the middle out to its own corner;
  // from there it drops onto the Vorlauf's lane, beside where the Vorlauf went
  // in. The Vorlauf's bottom run stops two pitches further along, so the lane
  // down is clear.
  const exit: Vec2 = { u: box.u0 + 1.5 * pitch, v: box.v0 + 0.5 * pitch }
  const points = dedupe(back.length === 0 ? flow : [...flow, ...back.reverse(), exit])

  return flip ? points.map(transposePoint) : points
}

type Box = { l: number; r: number; b: number; t: number }

const transposeRect = (rect: Rect): Rect => ({ u0: rect.v0, v0: rect.u0, u1: rect.v1, v1: rect.u1 })

const transposePoint = (p: Vec2): Vec2 => ({ u: p.v, v: p.u })

const inset = (rect: Rect, by: number): Box => ({
  l: rect.u0 + by,
  r: rect.u1 - by,
  b: rect.v0 + by,
  t: rect.v1 - by,
})

/**
 * One square spiral, clockwise from the bottom-left corner of `box` inwards.
 *
 * Up the left side, along the top, down the right, back along the bottom, and
 * round again — each side pulled in by `step` once the walk has left it, which
 * is what turns the loop into a spiral. The walk stops as soon as the next side
 * would double back on itself, or where `allow` refuses it, so the last run may
 * be a stub — the little hook a Schnecke ends on.
 */
function spiralIn(box: Box, step: number, allow?: (from: Vec2, to: Vec2) => boolean): Vec2[] {
  let { l, r, b, t } = box
  if (r - l < -EPS || t - b < -EPS) return []

  let at: Vec2 = { u: l, v: b }
  const points: Vec2[] = [at]
  for (let side = 0; ; side = (side + 1) % 4) {
    // Where this side ends, and how much of it is still ahead of the walk.
    const to: Vec2 =
      side === 0
        ? { u: l, v: t }
        : side === 1
          ? { u: r, v: t }
          : side === 2
            ? { u: r, v: b }
            : { u: l, v: b }
    const ahead = side === 0 ? t - at.v : side === 1 ? r - at.u : side === 2 ? at.v - b : at.u - l
    if (ahead <= EPS) break
    if (allow && !allow(at, to)) break

    points.push((at = to))
    if (side === 0) l += step
    else if (side === 1) t -= step
    else if (side === 2) r -= step
    else b += step
  }
  return points
}

/** Whether the axis-aligned segment `a`–`b` meets `polyline` anywhere but at a shared end. */
function hits(polyline: Vec2[], a: Vec2, b: Vec2): boolean {
  for (let i = 1; i < polyline.length; i++) {
    if (segmentsMeet(a, b, polyline[i - 1] as Vec2, polyline[i] as Vec2)) return true
  }
  return false
}

/**
 * Whether two axis-aligned segments share anything but an end.
 *
 * Touching end to end is how the spiral's own corners meet and how the Rücklauf
 * is joined to the Vorlauf, so it is allowed; a crossing, a T, and two runs
 * lying along each other are not.
 */
function segmentsMeet(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const overlapU = Math.min(Math.max(a.u, b.u), Math.max(c.u, d.u)) - Math.max(Math.min(a.u, b.u), Math.min(c.u, d.u))
  const overlapV = Math.min(Math.max(a.v, b.v), Math.max(c.v, d.v)) - Math.max(Math.min(a.v, b.v), Math.min(c.v, d.v))
  if (overlapU < -EPS || overlapV < -EPS) return false
  // A stretch in common: two runs along the same line.
  if (overlapU > EPS || overlapV > EPS) return true
  // One point in common: fine only where both segments end.
  const u = Math.max(Math.min(a.u, b.u), Math.min(c.u, d.u))
  const v = Math.max(Math.min(a.v, b.v), Math.min(c.v, d.v))
  const ends = (p: Vec2, q: Vec2) =>
    (Math.abs(p.u - u) <= EPS && Math.abs(p.v - v) <= EPS) ||
    (Math.abs(q.u - u) <= EPS && Math.abs(q.v - v) <= EPS)
  return !(ends(a, b) && ends(c, d))
}

function dedupe(points: Vec2[]): Polyline {
  const out: Vec2[] = []
  for (const p of points) {
    const last = out[out.length - 1]
    if (!last || Math.abs(last.u - p.u) > EPS || Math.abs(last.v - p.v) > EPS) out.push(p)
  }
  return out
}
