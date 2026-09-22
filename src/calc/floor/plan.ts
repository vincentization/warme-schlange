import { EPS, totalArea } from '../area'
import { LIMITS } from '../defaults'
import type { Shape } from '../geom/polygon'
import { freeIntervals } from '../geom/scan'
import { heatOutput } from '../heat'
import { passPositions, polylineLength } from '../meander'
import type { LaidPattern } from '../pattern'
import { layReachable } from '../plan'
import type { LooseJoin } from '../traverse'
import type { Rect, ThermalParams, Vec2, Warning } from '../types'
import { roomFields, roomRaster } from './fields'
import { roomFrame } from './frame'
import { concentricSpiral } from './spiral'
import type { FloorCircuit, FloorLayoutParams, RoomInput, RoomPlan } from './types'

/** How far apart, m, the points checked for clearance along a slanted join sit. */
const JOIN_STEP = 0.02

/** The fewest points checked along a join, however short it is. */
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
 * A slanted join along the edge of a keep-out zone, a shaft or a wall is
 * allowed where it stays in the room: every point of it is somewhere the pipe
 * may go. The stretch checked is the one that gets laid — from the last run of
 * the rectangle the pipe leaves to the first run of the one it arrives at, at
 * whichever edge it is on.
 *
 * Both edges, unlike on a wall. A room's columns step up and down along
 * whatever they go round, and the pipe follows that edge on the way out and on
 * the way back; a step in a wall's edges is an opening's reveal and the pipe
 * has no business crossing it.
 */
function looseJoinWithin(shape: Shape, spacing: number, clearance: number): LooseJoin {
  // A hair under the margin, so the rectangle corners the join starts from —
  // which sit exactly on it — are not refused for rounding.
  const margin = Math.max(0, clearance - 1e-6)
  // The same pair is asked about again on every re-lay (`layReachable`), and
  // once per edge.
  const seen = new Map<Rect, Map<Rect, [boolean?, boolean?]>>()

  const runEnd = (rect: Rect, first: boolean): number => {
    const runs = passPositions(rect, spacing)
    return (first ? runs[0] : runs[runs.length - 1]) ?? (first ? rect.u0 : rect.u1)
  }

  const clear = (from: Rect, to: Rect, atBottom: boolean): boolean => {
    const a: Vec2 = { u: runEnd(from, false), v: atBottom ? from.v0 : from.v1 }
    const b: Vec2 = { u: runEnd(to, true), v: atBottom ? to.v0 : to.v1 }
    // Along the join, not across it: a join between two edges far apart is a
    // long diagonal, and a fixed handful of points on it would step straight
    // over the corner of a keep-out zone it passes.
    const steps = Math.max(JOIN_SAMPLES, Math.ceil(Math.hypot(b.u - a.u, b.v - a.v) / JOIN_STEP))
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const u = a.u + (b.u - a.u) * t
      const v = a.v + (b.v - a.v) * t
      const free = freeIntervals(shape, u, margin)
      if (!free.some(([lo, hi]) => v >= lo - EPS && v <= hi + EPS)) return false
    }
    return true
  }

  return (from, to, atBottom) => {
    let row = seen.get(from)
    if (!row) seen.set(from, (row = new Map()))
    let answers = row.get(to)
    if (!answers) row.set(to, (answers = [undefined, undefined]))
    const at = atBottom ? 0 : 1
    let answer = answers[at]
    if (answer === undefined) answers[at] = answer = clear(from, to, atBottom)
    return answer
  }
}

/**
 * The room as one rectangle, where that is what it is: every lane of the raster
 * there, none of them split by a shaft or a zone, and all of them reaching from
 * the same bottom to the same top. That is what a Schnecke needs — it has no
 * way of climbing onto a lintel and back off one.
 */
function wholeRectangle(shape: Shape, fields: Rect[], layout: FloorLayoutParams): Rect | null {
  const raster = roomRaster(shape, layout.spacing, layout.edgeMargin)
  const first = fields[0]
  const last = fields[fields.length - 1]
  if (!raster || !first || !last || fields.length !== raster.count) return null
  if (!fields.every((f) => Math.abs(f.v0 - first.v0) <= EPS && Math.abs(f.v1 - first.v1) <= EPS)) {
    return null
  }
  return { u0: first.u0, v0: first.v0, u1: last.u1, v1: first.v1 }
}

/**
 * Plan the circuit of a room.
 *
 * The room is turned into the working frame (`frame.ts`), cut into the
 * rectangles the wall planner lays on (`fields.ts`), and laid: as a concentric
 * Schnecke where it is one rectangle, as a meander with its return lane
 * otherwise — the same meander, traverse and relaying the wall uses. Then the
 * pipe is turned back into plan.
 *
 * A room is always one circuit. The planner never splits it, not even past
 * `maxCircuitLength` — that is warned about as `circuit-too-long`. A room that
 * needs several circuits is several slabs, drawn by the user, each with its own.
 */
export function planRoom(
  room: RoomInput,
  layout: FloorLayoutParams,
  thermal: ThermalParams,
): RoomPlan {
  const frame = roomFrame(room.outline, layout.runAngle, layout.connectionCorner)
  const shape = frame.shape(roomShape(room))
  const fields = roomFields(shape, layout.spacing, layout.edgeMargin)
  const usableArea = totalArea(fields)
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
  if (fields.length === 0 || usableArea <= EPS) {
    warnings.push({
      code: 'no-usable-area',
      message: `${room.name}: keine belegbare Fläche — Randabstand, Schächte und Sperrzonen prüfen.`,
    })
    return empty()
  }

  let laid: LaidPattern
  let reached: Rect[]
  const solid = wholeRectangle(shape, fields, layout)
  if (layout.pattern === 'spiral' && solid) {
    const polyline = concentricSpiral(solid, layout.spacing)
    laid = { polyline, patternFields: fields, leftover: [], givenUp: [], warnings: [] }
    reached = fields
  } else {
    const looseJoin = looseJoinWithin(shape, layout.spacing, layout.edgeMargin)
    ;({ laid, reached } = layReachable(fields, layout.spacing, 'meander', looseJoin, true))
    if (layout.pattern === 'spiral') laid = { ...laid, warnings: [SPIRAL_SHAPE, ...laid.warnings] }
  }

  const circuit = buildFloorCircuit(room, reached, laid, layout, thermal)
  circuit.polyline = circuit.polyline.map(frame.inversePoint)
  circuit.exit = frame.inverseDirection({ u: -1, v: 0 })

  if (usableArea - circuit.area > EPS) {
    warnings.push({
      code: 'unheated-face',
      message:
        `${room.name}: ${(usableArea - circuit.area).toFixed(2)} m² bleiben unbeheizt — der Kreis ` +
        'erreicht diese Teilfläche nicht, oder gibt ein Stück Bahn auf, statt neben einem ' +
        'Hindernis enger zu verlegen. Anschlussecke, Verlegewinkel oder Verlegeabstand ändern.',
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
        `${layout.maxCircuitLength} m — Boden in mehrere Slabs teilen und je einen Kreis anlegen.`,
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
    id: `${room.id}#1`,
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
