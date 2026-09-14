import { describe, expect, test } from 'vitest'
import { totalArea } from './area'
import { DEFAULT_LAYOUT, DEFAULT_PROJECT, DEFAULT_THERMAL } from './defaults'
import { polylineLength } from './meander'
import { planProject, planWall, usableFields } from './plan'
import type { LayoutParams, Rect, WallInput } from './types'

const R = (u0: number, v0: number, u1: number, v1: number): Rect => ({ u0, v0, u1, v1 })

const wall = (over: Partial<WallInput> = {}): WallInput => ({
  id: 'wall_a',
  name: 'Wand A',
  length: 5,
  height: 2.5,
  openings: [],
  blocked: [],
  external: false,
  ...over,
})

const layout = (over: Partial<LayoutParams> = {}): LayoutParams => ({
  ...DEFAULT_LAYOUT,
  ...over,
})

describe('usableFields', () => {
  test('pulls the edge margin in on all four sides', () => {
    const fields = usableFields(wall(), layout({ edgeMargin: 0.1 }))
    expect(fields).toEqual([R(0.1, 0.1, 4.9, 2.4)])
    expect(totalArea(fields)).toBeCloseTo(4.8 * 2.3, 9)
  })

  test('openings are kept clear by the margin too, not just subtracted', () => {
    // A 1.0 × 1.0 window at u 2.5, v 1.5 blocks 1.2 × 1.2 once inflated by 0.1.
    const w = wall({ openings: [R(2, 1, 3, 2)] })
    const fields = usableFields(w, layout({ edgeMargin: 0.1 }))
    expect(totalArea(fields)).toBeCloseTo(4.8 * 2.3 - 1.2 * 1.2, 9)
  })

  test('manual keep-out zones are subtracted as drawn', () => {
    const w = wall({ blocked: [R(1, 0, 1.5, 2.5)] })
    const fields = usableFields(w, layout({ edgeMargin: 0.1 }))
    // The zone overlaps the margin band, so only its part inside counts.
    expect(totalArea(fields)).toBeCloseTo(4.8 * 2.3 - 0.5 * 2.3, 9)
  })
})

describe('planWall', () => {
  test('a plain wall becomes one circuit whose length matches the pattern', () => {
    const plan = planWall(wall(), layout(), DEFAULT_THERMAL)
    expect(plan.circuits).toHaveLength(1)

    const circuit = plan.circuits[0]!
    expect(circuit.layingLength).toBeCloseTo(polylineLength(circuit.polyline), 9)
    expect(circuit.area).toBeCloseTo(4.8 * 2.3, 9)

    // 4.8 × 2.3 m of usable face. The return lane takes the bottom 0.15 m of
    // it, so the meander itself is 2.15 m tall. 4.8 m at 0.15 m spacing is 32
    // runs, each half a pitch in from the end of the wall — an even count, so
    // the pipe finishes over the lane on its own. Then home: 0.15 m down into
    // the lane and 4.8 − 0.15 m back along it, to under where it started.
    expect(circuit.layingLength).toBeCloseTo(32 * 2.15 + 31 * 0.15 + 0.15 + 4.65, 6)
  })

  test('the connection to the manifold counts twice', () => {
    const withoutTail = planWall(wall(), layout({ connectionLength: 0 }), DEFAULT_THERMAL)
    const withTail = planWall(wall(), layout({ connectionLength: 4 }), DEFAULT_THERMAL)
    expect(withTail.circuits[0]!.pipeLength - withoutTail.circuits[0]!.pipeLength).toBeCloseTo(8, 9)
    // The tail is pipe, but it is not laid on the wall and heats nothing.
    expect(withTail.circuits[0]!.layingLength).toBeCloseTo(
      withoutTail.circuits[0]!.layingLength,
      9,
    )
    expect(withTail.circuits[0]!.area).toBeCloseTo(withoutTail.circuits[0]!.area, 9)
  })

  test('a long wall stays one circuit and says it is too long', () => {
    // Splitting is not the planner's call: a circuit node stands for its wall,
    // and a split that depended on the layout would leave nodes behind every
    // time the run direction changed.
    const plan = planWall(wall({ length: 20 }), layout({ maxCircuitLength: 100 }), DEFAULT_THERMAL)
    expect(plan.circuits).toHaveLength(1)
    expect(plan.circuits[0]!.pipeLength).toBeGreaterThan(100)
    expect(plan.circuits[0]!.warnings.map((w) => w.code)).toContain('circuit-too-long')
    expect(plan.circuits[0]!.area).toBeCloseTo(plan.usableArea, 9)
  })

  test('warns when the spacing is below the bend radius', () => {
    const tight = planWall(wall(), layout({ spacing: 0.1 }), DEFAULT_THERMAL)
    expect(tight.warnings.map((w) => w.code)).toContain('spacing-below-bend-radius')

    const relaxed = planWall(wall(), layout({ spacing: 0.2 }), DEFAULT_THERMAL)
    expect(relaxed.warnings.map((w) => w.code)).not.toContain('spacing-below-bend-radius')
  })

  test('warns when the surface would run too hot', () => {
    const hot = planWall(
      wall(),
      layout(),
      { ...DEFAULT_THERMAL, flowTemp: 70, returnTemp: 60 },
    )
    expect(hot.circuits[0]!.warnings.map((w) => w.code)).toContain('surface-too-warm')
  })

  test('a fully blocked wall yields no circuits and says why', () => {
    const plan = planWall(wall({ blocked: [R(0, 0, 5, 2.5)] }), layout(), DEFAULT_THERMAL)
    expect(plan.circuits).toEqual([])
    expect(plan.usableArea).toBe(0)
    expect(plan.warnings.map((w) => w.code)).toContain('no-usable-area')
  })

  test('a wall smaller than twice the margin yields nothing rather than negative area', () => {
    const plan = planWall(wall({ length: 0.1, height: 0.1 }), layout(), DEFAULT_THERMAL)
    expect(plan.circuits).toEqual([])
    expect(plan.usableArea).toBe(0)
  })

  test('an external wall reports a back loss, an internal one does not', () => {
    const inner = planWall(wall(), layout(), DEFAULT_THERMAL)
    const outer = planWall(wall({ external: true }), layout(), DEFAULT_THERMAL)
    expect(inner.circuits[0]!.heat.backLoss).toBe(0)
    expect(outer.circuits[0]!.heat.backLoss).toBeGreaterThan(0)
  })

  test('power is the specific output over the circuit area', () => {
    const plan = planWall(wall(), layout(), DEFAULT_THERMAL)
    const c = plan.circuits[0]!
    expect(c.power).toBeCloseTo(c.heat.specificOutput * c.area, 9)
  })

  test('a wall with a window is one circuit around it', () => {
    const plan = planWall(wall({ openings: [R(2, 1, 3, 2)] }), layout(), DEFAULT_THERMAL)
    const circuit = plan.circuits[0]!

    // The face over the window is walked onto from the piers, the face under
    // it is swept by the return leg — nothing is left for a second circuit.
    expect(plan.circuits).toHaveLength(1)
    expect(circuit.area).toBeCloseTo(4.8 * 2.3 - 1.2 * 1.2, 9)
    expect(circuit.area).toBeCloseTo(plan.usableArea, 9)
    expect(plan.warnings.map((w) => w.code)).not.toContain('unheated-face')
    expect(circuit.warnings.map((w) => w.code)).not.toContain('return-leg-blocked')

    // No pipe inside the inflated window, and no move that is neither a run
    // nor a bend.
    const hole = R(1.9, 0.9, 3.1, 2.1)
    for (let i = 1; i < circuit.polyline.length; i++) {
      const a = circuit.polyline[i - 1]!
      const b = circuit.polyline[i]!
      expect(Math.abs(a.u - b.u) <= 1e-9 || Math.abs(a.v - b.v) <= 1e-9).toBe(true)
      const m = { u: (a.u + b.u) / 2, v: (a.v + b.v) / 2 }
      expect(m.u > hole.u0 && m.u < hole.u1 && m.v > hole.v0 && m.v < hole.v1).toBe(false)
    }
  })

  test('direction and corner re-lay the same one circuit, whatever is on the wall', () => {
    // The point of one circuit per wall: every setting a circuit node carries
    // can be changed after the circuit was put on the wall, and the wall still
    // wants exactly the one node it has.
    const walls = [
      wall(),
      wall({ length: 20 }),
      wall({ openings: [R(2, 1, 3, 2)] }),
      wall({ openings: [R(2, 0, 3, 2)] }),
      wall({ openings: [R(1, 1, 1.8, 2), R(3, 0, 4, 2)] }),
      wall({ blocked: [R(2, 0, 2.5, 2.5)] }),
    ]
    for (const w of walls) {
      for (const runDirection of ['vertical', 'horizontal'] as const) {
        for (const connectionCorner of ['bottom-left', 'bottom-right', 'top-left', 'top-right'] as const) {
          for (const pattern of ['meander', 'spiral'] as const) {
            const plan = planWall(w, layout({ runDirection, connectionCorner, pattern }), DEFAULT_THERMAL)
            expect(plan.circuits).toHaveLength(1)
          }
        }
      }
    }
  })

  test('horizontal runs beat vertical ones on a wall that is long and low', () => {
    // 4 × 1 m: laid vertically the 0.8 m runs barely outnumber the bends that
    // turn them. Turning the pattern on its side is exactly what the option is
    // for, and it has to show up as less pipe for the same face.
    const low = wall({ length: 4, height: 1 })
    const upright = planWall(low, layout({ runDirection: 'vertical' }), DEFAULT_THERMAL)
    const across = planWall(low, layout({ runDirection: 'horizontal' }), DEFAULT_THERMAL)

    expect(across.circuits[0]!.area).toBeCloseTo(upright.circuits[0]!.area, 9)
    expect(across.pipeLength).toBeLessThan(upright.pipeLength)
  })

  test('a horizontal layout stays inside the wall', () => {
    const plan = planWall(wall(), layout({ runDirection: 'horizontal' }), DEFAULT_THERMAL)
    for (const p of plan.circuits[0]!.polyline) {
      expect(p.u).toBeGreaterThanOrEqual(0.1 - 1e-9)
      expect(p.u).toBeLessThanOrEqual(4.9 + 1e-9)
      expect(p.v).toBeGreaterThanOrEqual(0.1 - 1e-9)
      expect(p.v).toBeLessThanOrEqual(2.4 + 1e-9)
    }
  })

  test('both pipe ends come out at whichever corner was chosen', () => {
    const corners = {
      'bottom-left': { u: 0.1, v: 0.1 },
      'bottom-right': { u: 4.9, v: 0.1 },
      'top-left': { u: 0.1, v: 2.4 },
      'top-right': { u: 4.9, v: 2.4 },
    } as const

    for (const [connectionCorner, corner] of Object.entries(corners)) {
      const plan = planWall(
        wall(),
        layout({ connectionCorner: connectionCorner as keyof typeof corners }),
        DEFAULT_THERMAL,
      )
      const line = plan.circuits[0]!.polyline
      for (const end of [line[0]!, line[line.length - 1]!]) {
        expect(Math.hypot(end.u - corner.u, end.v - corner.v)).toBeLessThan(0.2)
      }
      // Same wall, same face, whichever way round it is laid.
      expect(plan.circuits[0]!.area).toBeCloseTo(4.8 * 2.3, 9)
    }
  })

  test('the spiral brings both ends out together without a return lane', () => {
    const plan = planWall(wall(), layout({ pattern: 'spiral' }), DEFAULT_THERMAL)
    const line = plan.circuits[0]!.polyline
    const first = line[0]!
    const last = line[line.length - 1]!

    expect(first.v).toBeCloseTo(0.1, 9)
    expect(last.v).toBeCloseTo(0.1, 9)
    expect(Math.abs(first.u - last.u)).toBeLessThan(2 * 0.15)
    // No lane means the pattern reaches all the way down to the usable edge.
    expect(Math.min(...line.map((p) => p.v))).toBeCloseTo(0.1, 9)
  })

  test('a door costs pipe for the way home but no heated face', () => {
    // A 1 × 2 m door at u 2…3, reaching the floor and so cutting the lane.
    const doored = wall({ openings: [R(2, 0, 3, 2)] })
    const plan = planWall(doored, layout(), DEFAULT_THERMAL)
    const circuit = plan.circuits[0]!

    expect(circuit.warnings.map((w) => w.code)).not.toContain('return-leg-blocked')
    // The lane climbs the reveal at u 1.9 and crosses over the lintel at 2.1.
    expect(circuit.polyline).toContainEqual({ u: 1.9, v: 2.1 })
    // The face over the lane is heated by the return pipe, so it still counts.
    expect(circuit.area).toBeCloseTo(plan.usableArea, 9)
  })

  test('a door that reaches the ceiling leaves the far side unheated, and says so', () => {
    // Nothing crosses an opening that runs the full height, so the wall beyond
    // it cannot be reached. It is not given a circuit of its own — the wall
    // stays one — and the side that is reached still comes home in its lane.
    const blocking = wall({ openings: [R(2, 0, 3, 2.4)] })
    const plan = planWall(blocking, layout(), DEFAULT_THERMAL)
    const circuit = plan.circuits[0]!

    expect(plan.circuits).toHaveLength(1)
    expect(circuit.warnings.map((w) => w.code)).not.toContain('return-leg-blocked')
    expect(plan.warnings.map((w) => w.code)).toContain('unheated-face')
    // The near side only: u 0.1 … 1.9.
    expect(circuit.area).toBeCloseTo(1.8 * 2.3, 9)
    expect(Math.max(...circuit.polyline.map((p) => p.u))).toBeLessThanOrEqual(1.9 + 1e-9)

    const [start, end] = [circuit.polyline[0]!, circuit.polyline[circuit.polyline.length - 1]!]
    expect(end.v).toBeCloseTo(0.1, 9)
    expect(Math.abs(start.u - end.u)).toBeLessThan(1e-9)
  })
})

describe('planProject', () => {
  test('sums the walls and adds the waste allowance to the total only', () => {
    const a = planWall(wall({ id: 'wall_a' }), layout(), DEFAULT_THERMAL)
    const b = planWall(wall({ id: 'wall_b', length: 3 }), layout(), DEFAULT_THERMAL)
    const project = planProject([a, b], DEFAULT_PROJECT)

    expect(project.pipeLength).toBeCloseTo(a.pipeLength + b.pipeLength, 9)
    expect(project.pipeLengthWithWaste).toBeCloseTo(project.pipeLength * 1.07, 9)
    expect(project.power).toBeCloseTo(a.power + b.power, 9)
    expect(project.circuitCount).toBe(a.circuits.length + b.circuits.length)
  })

  test('an empty project is all zeroes, not NaN', () => {
    const project = planProject([], DEFAULT_PROJECT)
    expect(project.pipeLength).toBe(0)
    expect(project.pipeLengthWithWaste).toBe(0)
    expect(project.power).toBe(0)
    expect(project.circuitCount).toBe(0)
  })
})
