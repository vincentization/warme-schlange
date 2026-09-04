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
  test('a plain wall becomes one circuit whose length matches the meander', () => {
    const plan = planWall(wall(), layout(), DEFAULT_THERMAL)
    expect(plan.circuits).toHaveLength(1)

    const circuit = plan.circuits[0]!
    expect(circuit.layingLength).toBeCloseTo(polylineLength(circuit.polyline), 9)
    expect(circuit.area).toBeCloseTo(4.8 * 2.3, 9)
    // 4.8 m of wall at 0.15 m spacing → 33 runs of 2.3 m plus the bends.
    expect(circuit.layingLength).toBeCloseTo(33 * 2.3 + 32 * 0.15, 6)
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

  test('a long wall is split until every circuit fits the maximum', () => {
    const plan = planWall(wall({ length: 20 }), layout({ maxCircuitLength: 100 }), DEFAULT_THERMAL)
    expect(plan.circuits.length).toBeGreaterThan(1)
    for (const circuit of plan.circuits) {
      expect(circuit.pipeLength).toBeLessThanOrEqual(100)
    }
    expect(plan.circuits.every((c) => c.warnings.every((w) => w.code !== 'circuit-too-long'))).toBe(
      true,
    )
  })

  test('splitting is minimal — one strip fewer would overrun', () => {
    const auto = planWall(wall({ length: 20 }), layout(), DEFAULT_THERMAL)
    const oneFewer = planWall(
      wall({ length: 20 }),
      layout({ stripCount: auto.circuits.length - 1 }),
      DEFAULT_THERMAL,
    )
    expect(oneFewer.circuits.some((c) => c.pipeLength > 100)).toBe(true)
  })

  test('the split preserves the heated area', () => {
    const one = planWall(wall({ length: 20 }), layout({ stripCount: 1 }), DEFAULT_THERMAL)
    const many = planWall(wall({ length: 20 }), layout({ stripCount: 4 }), DEFAULT_THERMAL)
    const areaOf = (p: typeof one) => p.circuits.reduce((s, c) => s + c.area, 0)
    expect(areaOf(many)).toBeCloseTo(areaOf(one), 9)
  })

  test('a manual strip count overrides the automatic one', () => {
    const plan = planWall(wall(), layout({ stripCount: 3 }), DEFAULT_THERMAL)
    expect(plan.circuits).toHaveLength(3)
  })

  test('a manual strip count that overruns still warns', () => {
    const plan = planWall(wall({ length: 20 }), layout({ stripCount: 1 }), DEFAULT_THERMAL)
    expect(plan.circuits[0]!.warnings.map((w) => w.code)).toContain('circuit-too-long')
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

  test('a wall with a window plans around it', () => {
    const plan = planWall(wall({ openings: [R(2, 1, 3, 2)] }), layout(), DEFAULT_THERMAL)
    const c = plan.circuits[0]!
    // No pipe inside the inflated window.
    const hole = R(1.9, 0.9, 3.1, 2.1)
    for (const p of c.polyline) {
      const inside = p.u > hole.u0 && p.u < hole.u1 && p.v > hole.v0 && p.v < hole.v1
      expect(inside).toBe(false)
    }
    expect(c.area).toBeCloseTo(4.8 * 2.3 - 1.2 * 1.2, 9)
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
