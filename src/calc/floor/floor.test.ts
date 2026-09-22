import { describe, expect, it } from 'vitest'
import { EPS, totalArea } from '../area'
import { DEFAULT_FLOOR_LAYOUT, DEFAULT_FLOOR_THERMAL } from '../defaults'
import { type Polygon, pointInShape, rotatePoint, type Shape } from '../geom/polygon'
import { polylineLength } from '../meander'
import type { Polyline, Vec2 } from '../types'
import { roomFields } from './fields'
import { roomFrame } from './frame'
import { planRoom } from './plan'
import { concentricSpiral } from './spiral'
import type { FloorLayoutParams, RoomInput } from './types'

const box = (u0: number, v0: number, u1: number, v1: number): Polygon => [
  { u: u0, v: v0 },
  { u: u1, v: v0 },
  { u: u1, v: v1 },
  { u: u0, v: v1 },
]

const room = (outline: Polygon, extra: Partial<RoomInput> = {}): RoomInput => ({
  id: 'slab_1',
  name: 'Raum',
  outline,
  holes: [],
  blocked: [],
  external: false,
  ...extra,
})

const layout = (extra: Partial<FloorLayoutParams> = {}): FloorLayoutParams => ({
  ...DEFAULT_FLOOR_LAYOUT,
  maxCircuitLength: 1000,
  ...extra,
})

const turned = (polygon: Polygon, angle: number, by: Vec2 = { u: 3, v: -2 }): Polygon =>
  polygon.map((p) => {
    const r = rotatePoint(p, angle)
    return { u: r.u + by.u, v: r.v + by.v }
  })

const SHAPES: Record<string, RoomInput> = {
  rechteck: room(box(0, 0, 5, 4)),
  l: room([
    { u: 0, v: 0 },
    { u: 6, v: 0 },
    { u: 6, v: 2.5 },
    { u: 2.5, v: 2.5 },
    { u: 2.5, v: 5 },
    { u: 0, v: 5 },
  ]),
  t: room([
    { u: 0, v: 0 },
    { u: 2, v: 0 },
    { u: 2, v: 3 },
    { u: 5, v: 3 },
    { u: 5, v: 5 },
    { u: -3, v: 5 },
    { u: -3, v: 3 },
    { u: 0, v: 3 },
  ]),
  gedreht: room(turned(box(0, 0, 5, 3.5), Math.PI / 6)),
  schacht: room(box(0, 0, 5, 4), { holes: [box(2, 1.5, 2.6, 2.2)] }),
  sperrzone: room(box(0, 0, 5, 4), { blocked: [box(3.5, 3.4, 5.5, 4.5)] }),
  schraeg: room([
    { u: 0, v: 0 },
    { u: 5, v: 0 },
    { u: 5, v: 3 },
    { u: 0, v: 4.5 },
  ]),
}

const shapeOf = (r: RoomInput): Shape => ({ outer: r.outline, holes: [...r.holes, ...r.blocked] })

/** Distance from `p` to the segment `a`–`b`. */
function segmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const du = b.u - a.u
  const dv = b.v - a.v
  const len2 = du * du + dv * dv
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.u - a.u) * du + (p.v - a.v) * dv) / len2)) : 0
  return Math.hypot(p.u - (a.u + t * du), p.v - (a.v + t * dv))
}

/** Closest distance from `p` to any edge of the room. */
function clearanceOf(p: Vec2, shape: Shape): number {
  let best = Number.POSITIVE_INFINITY
  for (const ring of [shape.outer, ...shape.holes]) {
    for (let i = 0; i < ring.length; i++) {
      best = Math.min(best, segmentDistance(p, ring[i] as Vec2, ring[(i + 1) % ring.length] as Vec2))
    }
  }
  return best
}

/** Points every 2 cm along the polyline. */
function samples(polyline: Polyline): Vec2[] {
  const out: Vec2[] = []
  for (let i = 1; i < polyline.length; i++) {
    const a = polyline[i - 1] as Vec2
    const b = polyline[i] as Vec2
    const n = Math.max(1, Math.ceil(Math.hypot(b.u - a.u, b.v - a.v) / 0.02))
    for (let k = 0; k <= n; k++) {
      out.push({ u: a.u + ((b.u - a.u) * k) / n, v: a.v + ((b.v - a.v) * k) / n })
    }
  }
  return out
}

/** Whether two segments cross or overlap anywhere but at a shared end. */
function clash(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const cross = (o: Vec2, p: Vec2, q: Vec2) => (p.u - o.u) * (q.v - o.v) - (p.v - o.v) * (q.u - o.u)
  const d1 = cross(c, d, a)
  const d2 = cross(c, d, b)
  const d3 = cross(a, b, c)
  const d4 = cross(a, b, d)
  const tol = 1e-9
  if (((d1 > tol && d2 < -tol) || (d1 < -tol && d2 > tol)) && ((d3 > tol && d4 < -tol) || (d3 < -tol && d4 > tol))) {
    return true
  }
  // Collinear overlap of positive length.
  if (Math.abs(d1) < tol && Math.abs(d2) < tol) {
    const axis = Math.abs(b.u - a.u) > Math.abs(b.v - a.v) ? 'u' : 'v'
    const lo = Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis]))
    const hi = Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis]))
    return hi - lo > 1e-6
  }
  return false
}

function selfClashes(polyline: Polyline): number {
  let count = 0
  for (let i = 1; i < polyline.length; i++) {
    for (let j = i + 2; j < polyline.length; j++) {
      if (
        clash(
          polyline[i - 1] as Vec2,
          polyline[i] as Vec2,
          polyline[j - 1] as Vec2,
          polyline[j] as Vec2,
        )
      ) {
        count++
      }
    }
  }
  return count
}

describe('roomFrame', () => {
  it('turns the runs onto +v and puts the corner at the origin', () => {
    const r = SHAPES.gedreht as RoomInput
    for (const corner of ['bottom-left', 'bottom-right', 'top-left', 'top-right'] as const) {
      const frame = roomFrame(r.outline, 0, corner)
      const framed = r.outline.map(frame.point)
      expect(Math.min(...framed.map((p) => p.u))).toBeCloseTo(0)
      expect(Math.min(...framed.map((p) => p.v))).toBeCloseTo(0)
      for (const p of r.outline) {
        const back = frame.inversePoint(frame.point(p))
        expect(back.u).toBeCloseTo(p.u)
        expect(back.v).toBeCloseTo(p.v)
      }
    }
  })

  it('lines a room with one slanted wall up with the other three', () => {
    const r = SHAPES.schraeg as RoomInput
    const frame = roomFrame(r.outline, 0, 'bottom-left')
    const framed = r.outline.map(frame.point)
    // The 5 m floor edge is a run, so it is vertical in the frame.
    const a = framed[0] as Vec2
    const b = framed[1] as Vec2
    expect(a.u).toBeCloseTo(b.u)
  })

  it('lines the runs up with the longest edge', () => {
    const r = SHAPES.gedreht as RoomInput
    const frame = roomFrame(r.outline, 0, 'bottom-left')
    const framed = r.outline.map(frame.point)
    // The 5 m edge is vertical in the frame.
    const widths = framed.map((p) => p.u)
    expect(Math.max(...widths) - Math.min(...widths)).toBeCloseTo(3.5)
  })
})

describe('roomFields', () => {
  it('is the room pulled in by the margin, cut into the lanes of its raster', () => {
    const r = SHAPES.rechteck as RoomInput
    const frame = roomFrame(r.outline, 0, 'bottom-left')
    const fields = roomFields(frame.shape(shapeOf(r)), 0.15, 0.1)

    // 3.8 m of room across the runs at 150 mm: 26 lanes of 146 mm, an even
    // number of them so the pipe comes back to the connection edge.
    expect(fields).toHaveLength(26)
    expect(totalArea(fields)).toBeCloseTo(4.8 * 3.8)
    for (const field of fields) {
      expect(field.u1 - field.u0).toBeCloseTo(3.8 / 26)
      expect(field.u1 - field.u0).toBeLessThanOrEqual(0.15 + EPS)
      expect(field.v0).toBeCloseTo(0.1)
      expect(field.v1).toBeCloseTo(4.9)
    }
  })

  it('leaves the shaft and its margin out', () => {
    const r = SHAPES.schacht as RoomInput
    const frame = roomFrame(r.outline, 0, 'bottom-left')
    const area = totalArea(roomFields(frame.shape(shapeOf(r)), 0.15, 0.1))
    expect(area).toBeLessThan(4.8 * 3.8 - 0.6 * 0.7)
    expect(area).toBeGreaterThan(4.8 * 3.8 - 0.8 * 0.9 - 0.3)
  })
})

/** The pitch `concentricSpiral` settles on: an even number of lanes over the shorter side. */
const spiralPitch = (w: number, h: number, spacing: number) => {
  const short = Math.min(w, h)
  return short / (2 * Math.max(1, Math.ceil(short / (2 * spacing) - EPS)))
}

/**
 * Where the pipe crosses the line `u = at`, left to right, with how far along
 * the circuit each crossing is — which says whether it is Vorlauf or Rücklauf.
 */
function crossings(polyline: Polyline, at: number): Array<{ v: number; along: number }> {
  const out: Array<{ v: number; along: number }> = []
  let along = 0
  for (let i = 1; i < polyline.length; i++) {
    const a = polyline[i - 1] as Vec2
    const b = polyline[i] as Vec2
    const length = Math.hypot(b.u - a.u, b.v - a.v)
    const lo = Math.min(a.u, b.u)
    const hi = Math.max(a.u, b.u)
    if (at > lo + EPS && at < hi - EPS) {
      const t = (at - a.u) / (b.u - a.u)
      out.push({ v: a.v + (b.v - a.v) * t, along: along + length * t })
    }
    along += length
  }
  return out.sort((p, q) => p.v - q.v)
}

describe('concentricSpiral', () => {
  for (const [w, h] of [
    [0.3, 2],
    [2, 0.3],
    [0.6, 0.6],
    [1.2, 3],
    [3, 1.35],
    [4, 4],
    [4.7, 0.9],
    [3.7, 5.2],
  ] as const) {
    it(`lays ${w} × ${h} m without crossing itself`, () => {
      const rect = { u0: 0, v0: 0, u1: w, v1: h }
      const spiral = concentricSpiral(rect, 0.15)
      expect(spiral.length).toBeGreaterThan(3)
      expect(selfClashes(spiral)).toBe(0)
      for (const p of spiral) {
        expect(p.u).toBeGreaterThan(-EPS)
        expect(p.u).toBeLessThan(w + EPS)
        expect(p.v).toBeGreaterThan(-EPS)
        expect(p.v).toBeLessThan(h + EPS)
      }
      // Both ends at the corner, beside each other, one pitch apart.
      const first = spiral[0] as Vec2
      const last = spiral[spiral.length - 1] as Vec2
      expect(Math.hypot(first.u - last.u, first.v - last.v)).toBeCloseTo(spiralPitch(w, h, 0.15))
      expect(Math.hypot(first.u, first.v)).toBeLessThan(0.35)
      // Pipe in the field is area over spacing, give or take the ends.
      expect(polylineLength(spiral)).toBeGreaterThan((w * h) / 0.15 - 2 * (w + h))
    })
  }

  it('winds the Rücklauf between the turns of the Vorlauf', () => {
    const spiral = concentricSpiral({ u0: 0, v0: 0, u1: 5, v1: 4 }, 0.15)
    const pitch = spiralPitch(5, 4, 0.15)
    const half = polylineLength(spiral) / 2
    // A cut across the laid floor. It meets every lane once: 4 m of room at a
    // shade under 150 mm is 28 of them.
    const cuts = crossings(spiral, 2.5)
    expect(cuts).toHaveLength(28)

    // The ten lanes at either edge. Which leg a run belongs to is read off how
    // far along the circuit it lies, which only tells them apart away from the
    // turn in the middle — where the two are the same water anyway.
    for (const band of [cuts.slice(0, 10), cuts.slice(-10)]) {
      for (let i = 1; i < band.length; i++) {
        const previous = band[i - 1] as { v: number; along: number }
        const cut = band[i] as { v: number; along: number }
        expect(cut.v - previous.v).toBeCloseTo(pitch)
        // That is what bifilar means: no run has a neighbour of its own leg.
        expect(cut.along < half).not.toBe(previous.along < half)
      }
    }
  })

  it('folds a strip only two lanes wide along its length', () => {
    // 0.3 m over a 0.15 m spacing leaves room for one run out and one back.
    const spiral = concentricSpiral({ u0: 0, v0: 0, u1: 3, v1: 0.3 }, 0.15)
    const corners = [
      { u: 0.075, v: 0.075 },
      { u: 2.925, v: 0.075 },
      { u: 2.925, v: 0.225 },
      { u: 0.075, v: 0.225 },
    ]
    expect(spiral).toHaveLength(4)
    corners.forEach((corner, i) => {
      expect((spiral[i] as Vec2).u).toBeCloseTo(corner.u)
      expect((spiral[i] as Vec2).v).toBeCloseTo(corner.v)
    })
  })
})

describe('planRoom', () => {
  const combos: Array<[string, 'meander' | 'spiral', number]> = []
  for (const name of Object.keys(SHAPES)) {
    for (const pattern of ['meander', 'spiral'] as const) {
      for (const angle of [0, Math.PI / 2]) combos.push([name, pattern, angle])
    }
  }

  it.each(combos)('%s, %s, %f rad: stays in the room and never crosses itself', (name, pattern, angle) => {
    const r = SHAPES[name] as RoomInput
    const params = layout({ pattern, runAngle: angle })
    const plan = planRoom(r, params, DEFAULT_FLOOR_THERMAL)
    const circuit = plan.circuits[0]
    expect(circuit).toBeDefined()
    if (!circuit) return
    const shape = shapeOf(r)

    for (const p of samples(circuit.polyline)) {
      expect(pointInShape(p, shape)).toBe(true)
      // The margin, less what a staircase join or rounding can shave off.
      expect(clearanceOf(p, shape)).toBeGreaterThan(params.edgeMargin - 0.02)
    }
    expect(selfClashes(circuit.polyline)).toBe(0)

    // Both ends at the connection corner — unless the return lane has no way
    // home from there, which is said.
    const first = circuit.polyline[0] as Vec2
    const last = circuit.polyline[circuit.polyline.length - 1] as Vec2
    const blocked = circuit.warnings.some((w) => w.code === 'return-leg-blocked')
    if (!blocked) {
      expect(Math.hypot(first.u - last.u, first.v - last.v)).toBeLessThanOrEqual(2 * params.spacing + EPS)
    }
    expect(circuit.area).toBeLessThanOrEqual(plan.usableArea + EPS)
    expect(circuit.area).toBeGreaterThan(0.5 * plan.usableArea)
  })

  it('lays a real Schnecke in a plain room and says nothing', () => {
    const plan = planRoom(SHAPES.rechteck as RoomInput, layout({ pattern: 'spiral' }), DEFAULT_FLOOR_THERMAL)
    expect(plan.circuits[0]?.warnings.map((w) => w.code)).not.toContain('spiral-not-possible')
    expect(plan.circuits[0]?.area).toBeCloseTo(4.8 * 3.8)
  })

  it('keeps every run a raster apart, whatever it has to go round', () => {
    // A keep-out zone lying at an angle in the middle of the room: the columns
    // beside it step up and down along its edge, and the pipe follows them.
    const zone = turned(box(-0.6, -0.7, 0.6, 0.7), 0.45, { u: 3, v: 2.5 })
    const params = layout()
    const plan = planRoom(room(box(0, 0, 6, 5), { blocked: [zone] }), params, DEFAULT_FLOOR_THERMAL)
    const circuit = plan.circuits[0]
    expect(circuit).toBeDefined()

    // The runs, as the layout sees them: `u` in the working frame.
    const frame = roomFrame(box(0, 0, 6, 5), params.runAngle, params.connectionCorner)
    const framed = (circuit?.polyline ?? []).map(frame.point)
    const lanes = new Set<number>()
    for (let i = 1; i < framed.length; i++) {
      const a = framed[i - 1] as Vec2
      const b = framed[i] as Vec2
      if (Math.abs(a.u - b.u) < 1e-6 && Math.abs(a.v - b.v) > params.spacing) {
        lanes.add(Number(a.u.toFixed(6)))
      }
    }
    const sorted = [...lanes].sort((a, b) => a - b)
    expect(sorted.length).toBeGreaterThan(20)
    for (let i = 1; i < sorted.length; i++) {
      // Not "no wider than", but exactly the raster: the zone changes what the
      // runs do, never where they lie.
      expect((sorted[i] as number) - (sorted[i - 1] as number)).toBeCloseTo(params.spacing, 6)
    }
    // And it is still a room that is heated, not one side of a zone.
    expect(circuit?.area ?? 0).toBeGreaterThan(0.9 * plan.usableArea)
  })

  it('brings both ends home in the rooms a lane fits along', () => {
    for (const name of ['rechteck', 'l', 'schacht', 'sperrzone', 'gedreht', 'schraeg']) {
      const plan = planRoom(SHAPES[name] as RoomInput, layout(), DEFAULT_FLOOR_THERMAL)
      expect(plan.circuits[0]?.warnings.map((w) => w.code), name).not.toContain('return-leg-blocked')
    }
  })

  it('falls back to a meander when the room is not one rectangle', () => {
    const plan = planRoom(SHAPES.l as RoomInput, layout({ pattern: 'spiral' }), DEFAULT_FLOOR_THERMAL)
    expect(plan.circuits[0]?.warnings.map((w) => w.code)).toContain('spiral-not-possible')
  })

  it('keeps a room too big for one circuit whole, and warns', () => {
    const r = room(box(0, 0, 8, 6))
    const plan = planRoom(r, layout({ maxCircuitLength: 100 }), DEFAULT_FLOOR_THERMAL)
    expect(plan.circuits).toHaveLength(1)
    expect(plan.pipeLength).toBeGreaterThan(100)
    expect(plan.circuits[0]?.area).toBeCloseTo(plan.usableArea)
    expect(plan.circuits[0]?.warnings.map((w) => w.code)).toContain('circuit-too-long')
  })

  it('points the way out towards the connection corner side', () => {
    const plan = planRoom(SHAPES.rechteck as RoomInput, layout(), DEFAULT_FLOOR_THERMAL)
    const circuit = plan.circuits[0]
    const first = circuit?.polyline[0] as Vec2
    const exit = circuit?.exit as Vec2
    // Walking out from the end reaches the wall within the margin plus a pitch.
    const out = { u: first.u + exit.u * 0.3, v: first.v + exit.v * 0.3 }
    expect(pointInShape(out, shapeOf(SHAPES.rechteck as RoomInput))).toBe(false)
  })

  it('uses the floor surface limit', () => {
    const hot = { ...DEFAULT_FLOOR_THERMAL, flowTemp: 55, returnTemp: 45 }
    const plan = planRoom(SHAPES.rechteck as RoomInput, layout(), hot)
    expect(plan.circuits[0]?.warnings.map((w) => w.code)).toContain('surface-too-warm')
  })

  it('reports a room with nothing to lay', () => {
    const plan = planRoom(room(box(0, 0, 0.15, 3)), layout(), DEFAULT_FLOOR_THERMAL)
    expect(plan.circuits).toHaveLength(0)
    expect(plan.warnings.map((w) => w.code)).toContain('no-usable-area')
  })
})
