import { EPS, totalArea } from '../area'
import { LIMITS } from '../defaults'
import type { Shape } from '../geom/polygon'
import { freeIntervals } from '../geom/scan'
import { heatOutput } from '../heat'
import { polylineLength } from '../meander'
import type { LaidPattern } from '../pattern'
import { layReachable } from '../plan'
import type { LooseTop } from '../traverse'
import type { Rect, ThermalParams, Vec2, Warning } from '../types'
import { bandFields } from './bands'
import { roomFields } from './fields'
import { roomFrame } from './frame'
import { concentricSpiral } from './spiral'
import type { FloorCircuit, FloorLayoutParams, RoomInput, RoomPlan } from './types'

/** Most circuits a room is ever split into. */
export const MAX_STRIPS = 12

/** How many points along a slanted join are checked for clearance. */
const JOIN_SAMPLES = 8

const SPIRAL_SHAPE: Warning = {
  code: 'spiral-not-possible',
  message:
    'Schnecke nur auf einer rechteckigen Fläche möglich — Raumform, Schacht oder Sperrzone ' +
    'teilen sie. Es wurde ein Mäander mit Rückführung verlegt.',
}

/** The room as the planner sees it: outline, with slab holes and keep-out zones cut out. */
const roomShape = (room: RoomInput): Shape => ({
  outer: room.outline,
  holes: [...room.holes, ...room.blocked],
})

/**
 * A slanted join along the top is allowed where it stays in the room: every
 * point of it is somewhere the pipe may go. The ends are taken a pitch in from
 * the rectangles' shared edge, where the runs next to it sit at most.
 */
function looseTopWithin(shape: Shape, spacing: number, clearance: number): LooseTop {
  // A hair under the margin, so the rectangle corners the join starts from —
  // which sit exactly on it — are not refused for rounding.
  const margin = Math.max(0, clearance - 1e-6)
  // The traverse asks about the same pair over and over as it backtracks.
  const seen = new Map<Rect, Map<Rect, boolean>>()
  const clear = (from: Rect, to: Rect): boolean => {
    const a: Vec2 = { u: Math.max(from.u0, from.u1 - spacing / 2), v: from.v1 }
    const b: Vec2 = { u: Math.min(to.u1, to.u0 + spacing / 2), v: to.v1 }
    for (let i = 0; i <= JOIN_SAMPLES; i++) {
      const t = i / JOIN_SAMPLES
      const u = a.u + (b.u - a.u) * t
      const v = a.v + (b.v - a.v) * t
      const free = freeIntervals(shape, u, margin)
      if (!free.some(([lo, hi]) => v >= lo - EPS && v <= hi + EPS)) return false
    }
    return true
  }
  return (from, to) => {
    let row = seen.get(from)
    if (!row) seen.set(from, (row = new Map()))
    let answer = row.get(to)
    if (answer === undefined) row.set(to, (answer = clear(from, to)))
    return answer
  }
}

/**
 * Plan one circuit of a room.
 *
 * The room is turned into the working frame (`frame.ts`), cut into the
 * rectangles the wall planner lays on (`fields.ts`), narrowed to this circuit's
 * part of it (`bands.ts`), and laid: as a concentric Schnecke where that part is
 * one rectangle, as a meander with its return lane otherwise — the same meander,
 * traverse and relaying the wall uses. Then the pipe is turned back into plan.
 *
 * Only the circuit `stripIndex` of `stripCount` is laid. A room split into
 * several circuits is several nodes in the scene, one per circuit, and each
 * lays its own part of the same cut — see `suggestStripCount` for how many.
 */
export function planRoom(
  room: RoomInput,
  layout: FloorLayoutParams,
  thermal: ThermalParams,
): RoomPlan {
  const frame = roomFrame(room.outline, layout.runAngle, layout.connectionCorner)
  const shape = frame.shape(roomShape(room))
  const all = roomFields(shape, layout.spacing, layout.edgeMargin)
  const usableArea = totalArea(all)
  const warnings: Warning[] = []

  const empty = (): RoomPlan => ({
    room,
    usableArea,
    circuits: [],
    pipeLength: 0,
    power: 0,
    warnings,
  })

  if (layout.spacing < LIMITS.minSpacing - EPS) {
    warnings.push({
      code: 'spacing-below-bend-radius',
      message: `Verlegeabstand ${(layout.spacing * 1000).toFixed(0)} mm unter ${(LIMITS.minSpacing * 1000).toFixed(0)} mm — Biegeradius prüfen (Biegeform nötig).`,
    })
  }
  if (all.length === 0 || usableArea <= EPS) {
    warnings.push({
      code: 'no-usable-area',
      message: `${room.name}: keine belegbare Fläche — Randabstand, Schächte und Sperrzonen prüfen.`,
    })
    return empty()
  }

  const count = Math.max(1, Math.round(layout.stripCount))
  const index = Math.min(count - 1, Math.max(0, Math.round(layout.stripIndex)))
  const fields = bandFields(all, count, index)
  if (fields.length === 0) return empty()

  let laid: LaidPattern
  let reached: Rect[]
  if (layout.pattern === 'spiral' && fields.length === 1) {
    const polyline = concentricSpiral(fields[0] as Rect, layout.spacing)
    laid = { polyline, patternFields: fields, leftover: [], warnings: [] }
    reached = fields
  } else {
    const looseTop = looseTopWithin(shape, layout.spacing, layout.edgeMargin)
    ;({ laid, reached } = layReachable(fields, layout.spacing, 'meander', looseTop))
    if (layout.pattern === 'spiral') laid = { ...laid, warnings: [SPIRAL_SHAPE, ...laid.warnings] }
  }

  const circuit = buildFloorCircuit(room, reached, laid, layout, thermal, index)
  circuit.polyline = circuit.polyline.map(frame.inversePoint)
  circuit.exit = frame.inverseDirection({ u: -1, v: 0 })

  const bandArea = totalArea(fields)
  if (bandArea - circuit.area > EPS) {
    warnings.push({
      code: 'unheated-face',
      message:
        `${room.name}: ${(bandArea - circuit.area).toFixed(2)} m² bleiben unbeheizt — der Kreis ` +
        'erreicht diese Teilfläche nicht. Anschlussecke oder Verlegewinkel ändern.',
    })
  }

  return {
    room,
    usableArea,
    circuits: circuit.polyline.length > 1 ? [circuit] : [],
    pipeLength: circuit.polyline.length > 1 ? circuit.pipeLength : 0,
    power: circuit.polyline.length > 1 ? circuit.power : 0,
    warnings,
  }
}

function buildFloorCircuit(
  room: RoomInput,
  fields: Rect[],
  laid: LaidPattern,
  layout: FloorLayoutParams,
  thermal: ThermalParams,
  index: number,
): FloorCircuit {
  const layingLength = polylineLength(laid.polyline)
  const pipeLength = layingLength + 2 * layout.connectionLength
  const area = totalArea(fields)
  const heat = heatOutput(thermal, layout.spacing, room.external)

  const warnings: Warning[] = [...laid.warnings]
  if (pipeLength > layout.maxCircuitLength + EPS) {
    warnings.push({
      code: 'circuit-too-long',
      message:
        `${room.name}: Kreislänge ${pipeLength.toFixed(1)} m über dem Maximum von ` +
        `${layout.maxCircuitLength} m — Raum in mehr Kreise aufteilen.`,
    })
  }
  if (heat.surfaceTemp > LIMITS.maxFloorSurfaceTemp) {
    warnings.push({
      code: 'surface-too-warm',
      message:
        `${room.name}: Fußbodentemperatur ${heat.surfaceTemp.toFixed(1)} °C über ` +
        `${LIMITS.maxFloorSurfaceTemp} °C.`,
    })
  }

  return {
    id: `${room.id}#${index + 1}`,
    // Rectangles of the working frame, not of the plan: a turned room has no
    // axis-aligned rectangles there. Only their area is used downstream.
    fields,
    area,
    layingLength,
    pipeLength,
    polyline: laid.polyline,
    power: heat.specificOutput * area,
    heat,
    warnings,
    exit: { u: -1, v: 0 },
  }
}

/**
 * How many circuits the room needs so that none runs past `maxCircuitLength`.
 *
 * Starts from the estimate — floor area over spacing is the pipe the room takes
 * — and lays it for real from there up, because the return lane, the bends and
 * the connection runs are what the estimate leaves out. Capped at `MAX_STRIPS`.
 */
export function suggestStripCount(
  room: RoomInput,
  layout: FloorLayoutParams,
  thermal: ThermalParams,
): number {
  const whole = planRoom(room, { ...layout, stripCount: 1, stripIndex: 0 }, thermal)
  if (whole.usableArea <= EPS) return 1
  const budget = Math.max(EPS, layout.maxCircuitLength - 2 * layout.connectionLength)
  const estimate = whole.usableArea / layout.spacing / budget
  const start = Math.min(MAX_STRIPS, Math.max(1, Math.floor(estimate)))

  for (let count = start; count <= MAX_STRIPS; count++) {
    let fits = true
    for (let index = 0; index < count && fits; index++) {
      const plan =
        count === 1 ? whole : planRoom(room, { ...layout, stripCount: count, stripIndex: index }, thermal)
      fits = plan.circuits.every((c) => c.pipeLength <= layout.maxCircuitLength + EPS)
    }
    if (fits) return count
  }
  return MAX_STRIPS
}
