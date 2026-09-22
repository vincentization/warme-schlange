import { EPS, isRealRect, rectArea } from './area'
import { passPositions, positionsForCount } from './meander'
import type { Rect } from './types'

/**
 * Ordering the pipe's runs so that the joins between them are real pipe.
 *
 * A run crosses one rectangle of the pattern area from edge to edge, and the
 * pipe gets from one run to the next along a straight move at whichever edge it
 * has arrived at. Inside a rectangle that move is the 180° bend at top or
 * bottom. Between two rectangles it is only still a bend if the two touch along
 * `u` *and* the edge the pipe is on is an edge of both — otherwise the join cuts
 * across whatever lies between them, which for a window, a door or a keep-out
 * zone is a pipe laid straight over the opening.
 *
 * So the order is not "every rectangle, left to right" any more. It is a walk,
 * and a step of the walk is only allowed when the join it implies is a bend:
 *
 *   - the next rectangle starts where this one ends, and
 *   - the edge the pipe is on — bottom or top — is an edge of both.
 *
 * The walk only ever goes right. That is not a simplification but the shape of a
 * serpentine: it sweeps from the end it was entered at to the far end, laying
 * runs as it goes, so it can never turn round and come back through the runs it
 * has just laid. With the circuit connected at the bottom-left (the working
 * frame `frame.ts` sets up), rightward is the only direction there is.
 *
 * Which edge the pipe comes out of a rectangle at is the one thing that is free:
 * an even number of runs hands it back at the edge it took it at, an odd number
 * hands it over at the other one. So the run count is a knob the walk can turn —
 * one run more, at a slightly tighter pitch — and turning it is how the pipe
 * climbs from the connection edge onto a lintel and comes back down.
 *
 * Rectangles no walk reaches are handed back — but not all of them are lost. A
 * rectangle sitting straight on the return lane (the sill face under a window)
 * can be picked up on the way home: the return leg meanders over it as it passes
 * underneath, so the walk only has to leave it behind, not reach it. Such
 * rectangles come back as `pickedUp`, and a walk that leaves one for the return
 * leg is scored as if it had covered it. Only what neither of the two reaches is
 * `leftover`, and stays unheated.
 */

/** One run of pipe: where it sits, and the rectangle whose full height it crosses. */
export type Run = { u: number; field: Rect }

export type Traversal = {
  /** The runs in the order the pipe lays them. */
  runs: Run[]
  /** The rectangles the walk covered, in visiting order. */
  covered: Rect[]
  /** Rectangles left for the return leg to sweep on its way home, right to left. */
  pickedUp: Rect[]
  /** Rectangles neither the walk nor the return leg reaches — they stay unheated. */
  leftover: Rect[]
  /** True when the pipe finishes at the bottom edge of a rectangle on the lane. */
  endsOnLane: boolean
}

/** A rectangle of the pattern area, and the runs a plain layout puts across it. */
type Cell = { rect: Rect; runs: number[] }

/** Where a walk has got to: which cell it is in, and which edge the pipe is on. */
type State = { cell: number; atBottom: boolean }

/** How good a walk is: reaching the lane first, then covering the most face. */
type Score = { endsOnLane: boolean; area: number; extraRuns: number }

type Walk = { runs: Run[]; covered: Rect[]; pickedUp: Rect[]; score: Score }

const near = (a: number, b: number) => Math.abs(a - b) <= EPS

/** The `v` of the edge the pipe is on. */
const edgeOf = (rect: Rect, atBottom: boolean) => (atBottom ? rect.v0 : rect.v1)

/**
 * The runs to put across `cell` so the pipe leaves at the wanted edge.
 *
 * The count is only ever raised. One run more is one run more heat at a pitch
 * below the asked spacing, which is the safe direction to be wrong in; one run
 * less would open a cold gap.
 */
function runsFor(cell: Cell, enterAtBottom: boolean, exitAtBottom: boolean): number[] {
  const wantOdd = enterAtBottom !== exitAtBottom
  if (cell.runs.length % 2 === (wantOdd ? 1 : 0)) return cell.runs
  return positionsForCount(cell.rect, cell.runs.length + 1)
}

/**
 * Whether the pipe may go from the top of one rectangle to the top of the next
 * although the two tops are not level — a slanted join. See `traverseCells`.
 */
export type LooseTop = (from: Rect, to: Rect) => boolean

/** The cells the pipe can be handed on to, given the edge it has come out at. */
function nextStates(
  cells: Cell[],
  from: Cell,
  exitAtBottom: boolean,
  looseTop: LooseTop | null,
): State[] {
  const level = edgeOf(from.rect, exitAtBottom)
  const out: State[] = []

  cells.forEach((cell, index) => {
    if (!near(from.rect.u1, cell.rect.u0)) return
    // A bend only if the edge the pipe is on is an edge of the next rectangle
    // too. Anything else would be a step up or down over what separates them.
    if (near(cell.rect.v0, level)) out.push({ cell: index, atBottom: true })
    else if (near(cell.rect.v1, level)) out.push({ cell: index, atBottom: false })
    else if (!exitAtBottom && looseTop?.(from.rect, cell.rect)) {
      out.push({ cell: index, atBottom: false })
    }
  })

  return out
}

const better = (a: Score, b: Score | null): boolean => {
  if (b === null) return true
  if (a.endsOnLane !== b.endsOnLane) return a.endsOnLane
  if (Math.abs(a.area - b.area) > EPS) return a.area > b.area
  return a.extraRuns < b.extraRuns
}

/** Keeps a wall chopped into an absurd number of pieces from hanging the search. */
const MAX_STEPS = 200_000

/**
 * Walk the pattern rectangles, best walk first.
 *
 * `laneTop` is the `v` a meander has to finish on for its return leg to pick the
 * pipe up — the top of the reserved lane. Pass `null` when there is no lane (the
 * bifilar spiral needs none) and walks are judged on coverage alone.
 *
 * `canPickUp` says which rectangles the return leg could sweep if the walk left
 * them behind — see `pattern.ts`. It is only consulted for a walk that ends on
 * the lane, and only for rectangles left of where that walk ends, because the
 * return leg starts there and runs back towards the connection corner.
 *
 * `looseTop` lets the pipe cross from the top of one rectangle to the top of the
 * next when the two are not level, as a short slanted join. On a wall that is
 * never wanted — a step in the top edge is an opening's reveal. Under a slanted
 * room wall it is exactly right: the rectangles are the staircase `floor/fields`
 * approximates the slant with, and the join follows the wall. The caller says
 * when the join stays clear. Only tops: the bottom is the connection edge, where
 * the return lane runs.
 */
export function traverseCells(
  fields: Rect[],
  spacing: number,
  laneTop: number | null,
  canPickUp: (rect: Rect) => boolean = () => false,
  looseTop: LooseTop | null = null,
): Traversal {
  const nothing: Traversal = { runs: [], covered: [], pickedUp: [], leftover: [], endsOnLane: false }

  // Sorted left to right, so the first cell is the one at the connection corner
  // and every step of the walk moves to a later one — which is also why no walk
  // can ever come back to a cell it has already laid.
  const cells: Cell[] = fields
    .filter(isRealRect)
    .sort((a, b) => a.u0 - b.u0 || a.v0 - b.v0)
    .map((rect) => ({ rect, runs: passPositions(rect, spacing) }))
    .filter((cell) => cell.runs.length > 0)

  if (cells.length === 0) return nothing

  const onLane = (cell: Cell, exitAtBottom: boolean) =>
    laneTop !== null && exitAtBottom && near(cell.rect.v0, laneTop)

  const pickable = laneTop === null ? [] : cells.filter((cell) => canPickUp(cell.rect))
  const onPath = new Set<Cell>()

  /** What the return leg would sweep after a walk that ends in `last`. */
  const leftForReturn = (last: Cell): Cell[] =>
    pickable.filter((cell) => !onPath.has(cell) && cell.rect.u1 <= last.rect.u0 + EPS)

  // A box rather than a plain `let`: it is only ever written from inside the
  // walk, and the compiler would otherwise still read it as unset afterwards.
  const best: { found: Walk | null } = { found: null }
  const path: Array<{ cell: Cell; runs: number[] }> = []
  let steps = 0

  const walk = (state: State, area: number, extraRuns: number) => {
    if (steps++ > MAX_STEPS) return
    const cell = cells[state.cell] as Cell
    const covered = area + rectArea(cell.rect)
    onPath.add(cell)

    for (const exitAtBottom of [true, false]) {
      const runs = runsFor(cell, state.atBottom, exitAtBottom)
      const cost = extraRuns + (runs.length - cell.runs.length)
      path.push({ cell, runs })

      const endsOnLane = onLane(cell, exitAtBottom)
      const swept = endsOnLane ? leftForReturn(cell) : []
      const reach = covered + swept.reduce((sum, c) => sum + rectArea(c.rect), 0)
      const score: Score = { endsOnLane, area: reach, extraRuns: cost }
      if (better(score, best.found?.score ?? null)) {
        best.found = {
          runs: path.flatMap((step) => step.runs.map((u) => ({ u, field: step.cell.rect }))),
          covered: path.map((step) => step.cell.rect),
          pickedUp: swept.map((c) => c.rect),
          score,
        }
      }

      for (const next of nextStates(cells, cell, exitAtBottom, looseTop)) walk(next, covered, cost)
      path.pop()
    }

    onPath.delete(cell)
  }

  walk({ cell: 0, atBottom: true }, 0, 0)

  const found = best.found
  if (found === null) return nothing

  const reached = new Set([...found.covered, ...found.pickedUp])
  return {
    runs: found.runs,
    covered: found.covered,
    pickedUp: found.pickedUp,
    leftover: cells.map((cell) => cell.rect).filter((rect) => !reached.has(rect)),
    endsOnLane: found.score.endsOnLane,
  }
}
