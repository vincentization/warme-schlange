import { describe, expect, test } from 'vitest'
import { type LooseJoin, traverseCells } from './traverse'
import type { Rect } from './types'

const R = (u0: number, v0: number, u1: number, v1: number): Rect => ({ u0, v0, u1, v1 })

/** How many runs the walk put across one rectangle. */
const countOn = (runs: Array<{ field: Rect }>, field: Rect) =>
  runs.filter((run) => run.field === field).length

describe('traverseCells', () => {
  test('a single rectangle is swept from the connection corner outwards', () => {
    const field = R(0, 0, 0.6, 2)
    const walk = traverseCells([field], 0.15, null)

    expect(walk.covered).toEqual([field])
    expect(walk.leftover).toEqual([])
    expect(walk.runs.map((run) => run.u)).toHaveLength(4)
    walk.runs.forEach((run, i) => expect(run.u).toBeCloseTo(0.075 + i * 0.15, 9))
  })

  test('rectangles that meet along an edge are walked as one sweep', () => {
    const left = R(0, 0, 0.3, 2)
    const right = R(0.3, 0, 0.6, 2)
    const walk = traverseCells([left, right], 0.15, null)

    expect(walk.covered).toEqual([left, right])
    expect(walk.runs).toHaveLength(4)
    walk.runs.forEach((run, i) => expect(run.u).toBeCloseTo(0.075 + i * 0.15, 9))
    // Which is a run every 0.15 m straight across the join, not two patterns
    // butted together with a doubled run on the line between them.
  })

  test('a run count is bumped to hand the pipe over at the edge the next one shares', () => {
    // The lintel only reaches down to v 1.8, so the only edge the two have in
    // common is the top one: the pipe has to arrive there, which takes an odd
    // number of runs across the field below.
    const face = R(0, 0, 0.6, 2)
    const lintel = R(0.6, 1.8, 1.2, 2)
    const walk = traverseCells([face, lintel], 0.15, null)

    expect(walk.covered).toEqual([face, lintel])
    expect(countOn(walk.runs, face) % 2).toBe(1)
    // 4 runs at the plain spacing, bumped to 5 at a pitch of 0.12 m.
    expect(countOn(walk.runs, face)).toBe(5)
    expect(walk.runs[0]?.u).toBeCloseTo(0.06, 9)
  })

  test('a rectangle sharing no edge with its neighbour is handed back', () => {
    // Neither its floor nor its ceiling lines up, so the pipe could only get
    // onto it by stepping up over whatever separates them.
    const face = R(0, 0, 1, 2)
    const island = R(1, 0.5, 2, 1.5)
    const walk = traverseCells([face, island], 0.15, null)

    expect(walk.covered).toEqual([face])
    expect(walk.leftover).toEqual([island])
  })

  test('the face over a window is handed back rather than doubled back to', () => {
    // Piers left and right, the sill strip between them, and the face over the
    // window. The walk sweeps one way only, so whichever of the two faces in
    // the middle it takes, the other stays out of reach.
    const left = R(0.1, 0.1, 1.9, 2.4)
    const sill = R(1.9, 0.1, 3.1, 0.9)
    const over = R(1.9, 2.1, 3.1, 2.4)
    const right = R(3.1, 0.1, 4.9, 2.4)
    const walk = traverseCells([left, sill, over, right], 0.15, 0.1)

    expect(walk.leftover).toEqual([over])
    expect(walk.covered).toEqual([left, sill, right])
    expect(walk.endsOnLane).toBe(true)
  })

  test('a face on the lane is left for the return leg rather than lost', () => {
    // Same window. The face under it sits on the lane, so the return leg can
    // sweep it on the way home: the walk takes the face over the window, and
    // nothing is left over at all.
    const left = R(0.1, 0.25, 1.9, 2.4)
    const sill = R(1.9, 0.25, 3.1, 0.9)
    const over = R(1.9, 2.1, 3.1, 2.4)
    const right = R(3.1, 0.25, 4.9, 2.4)
    const walk = traverseCells([left, sill, over, right], 0.15, 0.25, (rect) => rect === sill)

    expect(walk.covered).toEqual([left, over, right])
    expect(walk.pickedUp).toEqual([sill])
    expect(walk.leftover).toEqual([])
    expect(walk.endsOnLane).toBe(true)
  })

  test('only what lies behind the end of the walk can be picked up', () => {
    // The return leg starts where the walk ends and heads for the corner, so a
    // face beyond that end is never passed.
    const face = R(0, 0.15, 1, 2)
    const beyond = R(1, 0.15, 2, 1)
    const walk = traverseCells([face, beyond], 0.15, 0.15, (rect) => rect === beyond)

    expect(walk.covered).toEqual([face, beyond])
    expect(walk.pickedUp).toEqual([])
  })

  test('reaching the lane beats covering more face', () => {
    // The lintel is the last thing on the wall, so a walk that takes it in ends
    // up stranded over the door with no way home. Better to leave it unheated
    // than to lose the return leg for the whole wall.
    const face = R(0, 0.15, 1, 2)
    const lintel = R(1, 1.8, 2, 2)
    const walk = traverseCells([face, lintel], 0.15, 0.15)

    expect(walk.covered).toEqual([face])
    expect(walk.leftover).toEqual([lintel])
    expect(walk.endsOnLane).toBe(true)
    expect(countOn(walk.runs, face) % 2).toBe(0)
  })

  test('with no lane to reach, the longest walk wins', () => {
    const face = R(0, 0.15, 1, 2)
    const lintel = R(1, 1.8, 2, 2)
    expect(traverseCells([face, lintel], 0.15, null).covered).toEqual([face, lintel])
  })

  test('a keep-out zone in the middle does not cost the face behind it', () => {
    // What `floor/fields` makes of a zone lying at an angle in the middle of a
    // room: a staircase of narrow strips under it and another over it, between
    // two full-height columns. The strips under it all sit on the lane, so
    // their tops step along the zone's edge and the pipe may either carry on
    // across the bottom or follow that edge — two ways on out of every single
    // strip. Trying every walk means trying two dozen forks, which is past
    // anything a search can enumerate: it would lay the pipe down one side of
    // the zone and leave the floor behind it cold.
    const top = 3
    const left = R(0, 0.15, 0.4, top)
    const under: Rect[] = []
    const over: Rect[] = []
    for (let i = 0; i < 24; i++) {
      const u0 = 0.4 + i * 0.1
      const edge = Math.abs(12 - i) * 0.05
      under.push(R(u0, 0.15, u0 + 0.1, 1 + edge))
      over.push(R(u0, 2 - edge, u0 + 0.1, top))
    }
    const right = R(2.8, 0.15, 3.2, top)
    // The join along the zone's edge, as `floor/plan` allows it: a step from
    // one strip to the next, never a dive across the room.
    const alongTheEdge: LooseJoin = (from, to, atBottom) =>
      !atBottom && Math.abs(from.v1 - to.v1) < 0.3

    const walk = traverseCells(
      [left, ...under, ...over, right],
      0.15,
      0.15,
      (rect) => under.includes(rect),
      alongTheEdge,
    )

    // Over the zone on the way out, under it on the way home: the whole room.
    expect(walk.covered).toEqual([left, ...over, right])
    expect(walk.pickedUp).toEqual(under)
    expect(walk.leftover).toEqual([])
    expect(walk.endsOnLane).toBe(true)
  })

  test('a lane the pipe comes in partway up is laid as far as it goes', () => {
    // The step between the short leg of an L-shaped room and its long one. The
    // pipe comes out of the short lane at the top, which is halfway up the long
    // one, and turns there: it lays the long lane from that level upwards and
    // leaves the piece below it. Moving the lane to meet the pipe instead would
    // put it at half a spacing from its neighbour.
    const short = R(0, 0, 0.15, 1)
    const tall = R(0.15, 0, 0.3, 3)
    const walk = traverseCells([short, tall], 0.15, null, undefined, null, true)

    expect(walk.runs.map((run) => ({ from: run.from, to: run.to }))).toEqual([
      { from: 0, to: 1 },
      { from: 1, to: 3 },
    ])
    expect(walk.covered).toEqual([short, { u0: 0.15, v0: 1, u1: 0.3, v1: 3 }])
    expect(walk.givenUp).toEqual([{ u0: 0.15, v0: 0, u1: 0.3, v1: 1 }])
    expect(walk.leftover).toEqual([])
  })

  test('nothing to walk over is not an error', () => {
    expect(traverseCells([], 0.15, null)).toEqual({
      runs: [],
      covered: [],
      pickedUp: [],
      leftover: [],
      givenUp: [],
      endsOnLane: false,
    })
    expect(traverseCells([R(1, 0, 1, 2)], 0.15, null).runs).toEqual([])
  })
})
