import { EPS, isRealRect, rectArea, rectWidth } from './area'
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
 * A room laid on a raster (`floor/fields`) does not have that knob: a run put
 * in to flip an edge would sit half a spacing from its neighbour, which is the
 * one thing the raster is there to prevent. What it has instead is the part
 * run. Where the pipe arrives at a rectangle at a level somewhere up its side —
 * the step between the long leg of an L-shaped room and its short one, the edge
 * of a keep-out zone — it may step across at that level and run from there to
 * whichever end it needs, laying part of that lane instead of all of it. The
 * rest of the lane stays unheated and is handed back with everything else the
 * walk could not reach. That is how a raster keeps its pitch exactly where it
 * was set and still gets round what is in the way: it gives up a piece of one
 * lane, never the distance between two of them.
 *
 * Rectangles no walk reaches are handed back — but not all of them are lost. A
 * rectangle sitting straight on the return lane (the sill face under a window)
 * can be picked up on the way home: the return leg meanders over it as it passes
 * underneath, so the walk only has to leave it behind, not reach it. Such
 * rectangles come back as `pickedUp`, and a walk that leaves one for the return
 * leg is scored as if it had covered it. Only what neither of the two reaches is
 * `leftover`, and stays unheated.
 */


/**
 * One run of pipe: where it sits, the rectangle it crosses, and the two ends it
 * runs between. Those are the rectangle's own ends for a full run, and the
 * level the pipe arrived at and one end for a part run.
 */
export type Run = { u: number; field: Rect; from: number; to: number }

export type Traversal = {
  /** The runs in the order the pipe lays them. */
  runs: Run[]
  /** What the walk covered, in visiting order — a part of a rectangle where it laid part of one. */
  covered: Rect[]
  /** Rectangles left for the return leg to sweep on its way home, right to left. */
  pickedUp: Rect[]
  /** Rectangles neither the walk nor the return leg reaches — they stay unheated. */
  leftover: Rect[]
  /** The rest of the lanes a part run only laid some of: unheated, but not out of reach. */
  givenUp: Rect[]
  /** True when the pipe finishes at the bottom edge of a rectangle on the lane. */
  endsOnLane: boolean
}

/** A rectangle of the pattern area, and the runs a plain layout puts across it. */
type Cell = { rect: Rect; runs: number[] }

/** How good a walk is: reaching the lane first, then covering the most face. */
type Score = { endsOnLane: boolean; area: number; extraRuns: number }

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
 * Whether the pipe may go from one rectangle to the next along an edge the two
 * do not share — a slanted join, at the bottom or at the top. See
 * `traverseCells`.
 */
export type LooseJoin = (from: Rect, to: Rect, atBottom: boolean) => boolean

/**
 * One crossing into a rectangle: the level the pipe arrives at, the runs it
 * lays there, the edge it comes out at, and how much floor that covers.
 */
type Move = {
  to: number
  /** The state this leaves the walk in: the rectangle, and the level it is left at. */
  state: number
  entry: number
  runs: number[]
  /** The stretch of the rectangle this lays — all of it, or the part a part run reaches. */
  low: number
  high: number
  area: number
  extra: number
}

const better = (a: Score, b: Score | null): boolean => {
  if (b === null) return true
  if (a.endsOnLane !== b.endsOnLane) return a.endsOnLane
  if (Math.abs(a.area - b.area) > EPS) return a.area > b.area
  return a.extraRuns < b.extraRuns
}

/**
 * A walk, at any moment, has finished a rectangle and sits on one of its two
 * edges — and it only ever moves on to a later one. So the states form a graph
 * without cycles, and the best walk to every one of them can be worked out in a
 * single pass over the rectangles, left to right, instead of by trying every
 * walk there is.
 *
 * That matters on a floor. A slanted wall or a turned keep-out zone comes out
 * of `floor/fields` as a staircase of narrow columns, and every one of them is
 * a fork for a search that tries all walks — a room with a zone in the middle
 * of it runs into tens of thousands of walks and, with a cut-off, would keep
 * whichever half-covering one it stumbled on first. That is the pipe laid down
 * one side of a zone with nothing behind it.
 */
/** How a state was arrived at: the state before it, and the crossing that led here. */
type Step = { state: number; move: Move }

/** Stands in for the state before the first rectangle — there is none. */
const START = -1

/** The best walk to every state: what it covers, what it costs, where it came from. */
type Reach = { area: Float64Array; extra: Float64Array; from: Array<Step | null> }

/** The walk that was picked, and what the return leg is left to sweep. */
type End = { state: number; score: Score; reach: Reach; swept: number[] }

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
 * `looseJoin` lets the pipe cross from one rectangle to the next along an edge
 * the two do not share, as a short slanted join. On a wall that is never wanted
 * — a step in an edge is an opening's reveal. In a room it is what laying round
 * an obstacle is made of: the columns beside a keep-out zone step up and down
 * along its edge, and the pipe follows that edge, over the zone on the way out
 * and under it on the way back. The caller says when the join stays clear.
 *
 * `fixedPitch` says the run counts are not the traverse's to change: every
 * rectangle is laid with the runs it came with. The walk then flips the edge it
 * is on with a part run rather than with a run more — see the note at the top.
 *
 * The best walk is the one that ends over the lane, then covers the most, then
 * adds the fewest extra runs — and it is found exactly, never approximated.
 * Where the pipe ends decides what the return leg can sweep, so the pass is run
 * once per candidate end: a rectangle the leg would sweep anyway is worth
 * nothing extra to a walk that goes over it, and is weighted zero, which is
 * what keeps the walk from taking a detour to pick up what it gets for free.
 */
export function traverseCells(
  fields: Rect[],
  spacing: number,
  laneTop: number | null,
  canPickUp: (rect: Rect) => boolean = () => false,
  looseJoin: LooseJoin | null = null,
  fixedPitch = false,
): Traversal {
  const nothing: Traversal = {
    runs: [],
    covered: [],
    pickedUp: [],
    leftover: [],
    givenUp: [],
    endsOnLane: false,
  }

  // Sorted left to right, so the first cell is the one at the connection corner
  // and every step of the walk moves to a later one — which is also why no walk
  // can ever come back to a cell it has already laid.
  const cells: Cell[] = fields
    .filter(isRealRect)
    .sort((a, b) => a.u0 - b.u0 || a.v0 - b.v0)
    .map((rect) => ({ rect, runs: passPositions(rect, spacing) }))
    .filter((cell) => cell.runs.length > 0)

  if (cells.length === 0) return nothing

  const count = cells.length

  /** The rectangles of the next column along, which the pipe can be handed on to. */
  const neighbours: number[][] = cells.map((cell, i) =>
    cells.reduce<number[]>((out, next, j) => {
      if (j > i && near(cell.rect.u1, next.rect.u0)) out.push(j)
      return out
    }, []),
  )

  /**
   * The levels the pipe can leave a rectangle at.
   *
   * Its own two ends, and — where the next rectangle along only reaches part
   * way past them — the ends of the stretch the two have in common. That is
   * where the pipe turns to cross over: at a level both of them are clear at,
   * so the bend is a straight piece of pipe over the join and nothing else.
   * Getting there costs the run the rest of its lane, which is the price of
   * laying round something without shifting the raster.
   *
   * A rectangle with more than one run in it is not cut short: its runs are a
   * pattern of their own, and the pipe crosses it end to end.
   */
  const levelsOf = (cell: number): number[] => {
    const { rect, runs } = cells[cell] as Cell
    const out = [rect.v0, rect.v1]
    if (runs.length === 1) {
      for (const j of neighbours[cell] as number[]) {
        const next = (cells[j] as Cell).rect
        const lo = Math.max(rect.v0, next.v0)
        const hi = Math.min(rect.v1, next.v1)
        if (hi - lo > EPS) out.push(lo, hi)
      }
    }
    return out
      .sort((a, b) => a - b)
      .filter((v, i, all) => i === 0 || v - (all[i - 1] as number) > EPS)
  }

  const levels = cells.map((_, cell) => levelsOf(cell))
  // States are numbered cell by cell, one per level that cell can be left at.
  const base: number[] = []
  let states = 0
  for (const own of levels) {
    base.push(states)
    states += own.length
  }
  const cellOfState = new Int32Array(states)
  levels.forEach((own, cell) => {
    for (let i = 0; i < own.length; i++) cellOfState[(base[cell] as number) + i] = cell
  })
  const levelOf = (state: number): number => {
    const cell = cellOfState[state] as number
    return (levels[cell] as number[])[state - (base[cell] as number)] as number
  }

  const atEnd = (v: number, rect: Rect) => near(v, rect.v0) || near(v, rect.v1)

  /**
   * The ways of laying `cell` for a pipe that comes in at `entry`: end to end
   * with the runs the rectangle carries, or — where it comes in or leaves part
   * way up the side, and the lane is a single run — as much of that lane as
   * lies between the two levels.
   */
  const waysThrough = (cell: number, entry: number): Move[] => {
    const { rect, runs } = cells[cell] as Cell
    const out: Move[] = []
    if (entry < rect.v0 - EPS || entry > rect.v1 + EPS) return out

    ;(levels[cell] as number[]).forEach((exit, index) => {
      const whole = atEnd(entry, rect) && atEnd(exit, rect)
      const reach = Math.abs(exit - entry)
      let laid = runs
      if (whole) {
        laid = runsFor(cells[cell] as Cell, near(entry, rect.v0), near(exit, rect.v0))
        if (fixedPitch && laid.length !== runs.length) return
      } else if (runs.length !== 1 || reach <= EPS) {
        return
      }
      out.push({
        to: cell,
        state: (base[cell] as number) + index,
        entry,
        runs: laid,
        low: whole ? rect.v0 : Math.min(entry, exit),
        high: whole ? rect.v1 : Math.max(entry, exit),
        area: whole ? rectArea(rect) : rectWidth(rect) * reach,
        extra: laid.length - runs.length,
      })
    })

    return out
  }

  /** Every crossing out of one state: which rectangle next, and where into it. */
  const movesFrom = (state: number): Move[] => {
    const cell = cellOfState[state] as number
    const from = (cells[cell] as Cell).rect
    const level = levelOf(state)
    const out: Move[] = []

    for (const to of neighbours[cell] as number[]) {
      const next = (cells[to] as Cell).rect
      const entries: number[] = []
      // Straight across, where the next rectangle is clear at the level the
      // pipe is on. Both are clear along their whole width at that level, so
      // the bend over the join is clear too — no more needs checking.
      if (level >= next.v0 - EPS && level <= next.v1 + EPS) entries.push(level)
      // Otherwise along the edge, up or down to where the next one lies: a
      // slanted join, which the caller has to say stays clear.
      for (const atBottom of [true, false]) {
        const edge = edgeOf(next, atBottom)
        if (near(level, edgeOf(from, atBottom)) && !near(edge, level)) {
          if (looseJoin?.(from, next, atBottom)) entries.push(edge)
        }
      }
      for (const entry of entries) out.push(...waysThrough(to, entry))
    }

    return out
  }

  const onward: Move[][] = []
  for (let state = 0; state < states; state++) onward.push(movesFrom(state))

  /**
   * The best walk from the connection corner to every state, for one way of
   * counting what a rectangle is worth — see `traverseCells`.
   */
  const reachAll = (worth: (cell: number, area: number) => number): Reach => {
    const area = new Float64Array(states).fill(Number.NEGATIVE_INFINITY)
    const extra = new Float64Array(states).fill(Number.POSITIVE_INFINITY)
    const from: Array<Step | null> = new Array(states).fill(null)

    // The pipe starts at the bottom of the first rectangle, where its
    // connection comes up.
    for (const move of waysThrough(0, (cells[0] as Cell).rect.v0)) {
      const covered = worth(0, move.area)
      if (covered > (area[move.state] as number)) {
        area[move.state] = covered
        extra[move.state] = move.extra
        from[move.state] = { state: START, move }
      }
    }

    for (let state = 0; state < states; state++) {
      const covered = area[state] as number
      if (covered === Number.NEGATIVE_INFINITY) continue

      for (const move of onward[state] as Move[]) {
        const reached = covered + worth(move.to, move.area)
        const cost = (extra[state] as number) + move.extra
        const best = area[move.state] as number
        if (reached > best + EPS || (reached > best - EPS && cost < (extra[move.state] as number))) {
          area[move.state] = reached
          extra[move.state] = cost
          from[move.state] = { state, move }
        }
      }
    }

    return { area, extra, from }
  }

  /** A walk in this state has the pipe down on the lane, ready for the way home. */
  const onLane = (state: number) => {
    if (laneTop === null) return false
    const rect = (cells[cellOfState[state] as number] as Cell).rect
    return near(rect.v0, laneTop) && near(levelOf(state), rect.v0)
  }

  const pickable =
    laneTop === null ? [] : cells.map((_, i) => i).filter((i) => canPickUp((cells[i] as Cell).rect))

  /** What the return leg would sweep after a walk that ends in `cell`. */
  const sweptAfter = (cell: number): number[] =>
    pickable.filter((i) => (cells[i] as Cell).rect.u1 <= (cells[cell] as Cell).rect.u0 + EPS)

  // A box rather than a plain `let`: it is only written from inside the helper
  // below, which the compiler would otherwise still read as never having run.
  const best: { found: End | null } = { found: null }

  const consider = (state: number, reach: Reach, swept: number[]) => {
    const covered = reach.area[state] as number
    if (covered === Number.NEGATIVE_INFINITY) return
    const score: Score = {
      endsOnLane: onLane(state),
      area: covered + swept.reduce((sum, i) => sum + rectArea((cells[i] as Cell).rect), 0),
      extraRuns: reach.extra[state] as number,
    }
    if (better(score, best.found?.score ?? null)) best.found = { state, score, reach, swept }
  }

  const plain = reachAll((_, area) => area)

  // A walk that ends over the lane beats every walk that does not, so the ends
  // on the lane are tried first and the rest only if none of them is reachable.
  if (laneTop !== null) {
    for (let state = 0; state < states; state++) {
      if (!onLane(state)) continue
      const swept = sweptAfter(cellOfState[state] as number)
      const free = new Set(swept)
      const reach = free.size === 0 ? plain : reachAll((c, area) => (free.has(c) ? 0 : area))
      consider(state, reach, swept)
    }
  }
  if (best.found === null) {
    for (let state = 0; state < states; state++) consider(state, plain, [])
  }

  const found = best.found
  if (found === null) return nothing

  // Back along the walk: every state remembers the crossing that led into it,
  // so the runs of a rectangle are known from the level the pipe came in at.
  const path: Move[] = []
  let state = found.state
  for (;;) {
    const step = found.reach.from[state]
    if (!step) break
    path.push(step.move)
    if (step.state === START) break
    state = step.state
  }
  path.reverse()

  const onPath = new Set(path.map((move) => move.to))
  const covered: Rect[] = []
  const leftover: Rect[] = []
  const givenUp: Rect[] = []
  const runs: Run[] = []

  for (const move of path) {
    const rect = (cells[move.to] as Cell).rect
    covered.push({ u0: rect.u0, v0: move.low, u1: rect.u1, v1: move.high })
    // What a part run did not reach stays unheated, like anything else the walk
    // never got to.
    if (move.low > rect.v0 + EPS) {
      givenUp.push({ u0: rect.u0, v0: rect.v0, u1: rect.u1, v1: move.low })
    }
    if (move.high < rect.v1 - EPS) {
      givenUp.push({ u0: rect.u0, v0: move.high, u1: rect.u1, v1: rect.v1 })
    }

    // The runs alternate: one ends where the next one starts, and the first one
    // sets off from the level the pipe came in at.
    const upFirst = near(move.entry, move.low)
    move.runs.forEach((u, i) => {
      const up = i % 2 === 0 ? upFirst : !upFirst
      runs.push({
        u,
        field: rect,
        from: up ? move.low : move.high,
        to: up ? move.high : move.low,
      })
    })
  }

  const pickedUp = found.swept.filter((i) => !onPath.has(i)).map((i) => (cells[i] as Cell).rect)
  const reached = new Set(pickedUp)
  for (let cell = 0; cell < count; cell++) {
    if (!onPath.has(cell) && !reached.has((cells[cell] as Cell).rect)) {
      leftover.push((cells[cell] as Cell).rect)
    }
  }

  return { runs, covered, pickedUp, leftover, givenUp, endsOnLane: found.score.endsOnLane }
}
