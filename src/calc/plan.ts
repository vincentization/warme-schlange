import { EPS, freeRects, inflate, totalArea } from './area'
import { LIMITS } from './defaults'
import type { RoomPlan } from './floor/types'
import { layoutFrame } from './frame'
import { heatOutput } from './heat'
import { polylineLength } from './meander'
import { type LaidPattern, layPattern } from './pattern'
import type { LooseJoin } from './traverse'
import type {
  Circuit,
  LayoutParams,
  PipePattern,
  ProjectParams,
  ProjectPlan,
  Rect,
  ThermalParams,
  WallInput,
  WallPlan,
  Warning,
} from './types'

/**
 * The area of the wall that may actually carry pipe: the wall face, pulled in
 * by the edge margin on all four sides, minus every opening (each grown by the
 * same margin, so the pipe keeps its distance from reveals) and minus the
 * manual keep-out zones.
 */
export function usableFields(wall: WallInput, layout: LayoutParams): Rect[] {
  const m = layout.edgeMargin
  const region: Rect = { u0: m, v0: m, u1: wall.length - m, v1: wall.height - m }
  const obstacles = [...wall.openings.map((o) => inflate(o, m)), ...wall.blocked]
  return freeRects(region, obstacles)
}

/** Build the wall's circuit from its already laid-out fields. */
function buildCircuit(
  wall: WallInput,
  fields: Rect[],
  laid: LaidPattern,
  layout: LayoutParams,
  thermal: ThermalParams,
): Circuit {
  const polyline = laid.polyline
  const layingLength = polylineLength(polyline)
  const pipeLength = layingLength + 2 * layout.connectionLength

  // The fields before the return lane was taken out of them: the lane is pipe
  // like any other, laid at the same spacing, so the face over it is heated and
  // must not fall out of the circuit's area.
  const area = totalArea(fields)

  const heat = heatOutput(thermal, layout.spacing, wall.external)
  const power = heat.specificOutput * area

  const warnings: Warning[] = [...laid.warnings]
  if (pipeLength > layout.maxCircuitLength + EPS) {
    warnings.push({
      code: 'circuit-too-long',
      message: `Kreislänge ${pipeLength.toFixed(1)} m über dem Maximum von ${layout.maxCircuitLength} m.`,
    })
  }
  if (heat.surfaceTemp > LIMITS.maxSurfaceTemp) {
    warnings.push({
      code: 'surface-too-warm',
      message: `Oberflächentemperatur ${heat.surfaceTemp.toFixed(1)} °C über ${LIMITS.maxSurfaceTemp} °C.`,
    })
  }

  return {
    id: `${wall.id}#1`,
    fields,
    area,
    layingLength,
    pipeLength,
    polyline,
    power,
    heat,
    warnings,
  }
}

/** Guards the re-laying loop below against a pathological decomposition. */
const MAX_RELAYS = 16

/**
 * Lay a pattern over the part of `fields` it can reach.
 *
 * What the pattern hands back as unreachable changes the rest: the return lane
 * is reserved across every field it is given, and a lane planned for a face the
 * pipe never gets to can have no way home — beside a keep-out zone that runs the
 * full height, the lane would have to pass through the zone. So the unreachable
 * part is taken out and the rest laid again, until what comes back is whole.
 * Only its own part is taken out: the lane under a stranded field is still pipe
 * and still heats.
 *
 * Returns the laid pattern and the fields it covers. Shared with the floor
 * planner, which hands its rooms over as rectangles of the same kind.
 */
export function layReachable(
  fields: Rect[],
  spacing: number,
  pattern: PipePattern,
  looseJoin: LooseJoin | null = null,
  fixedPitch = false,
): { laid: LaidPattern; reached: Rect[] } {
  let group = fields
  let laid = layPattern(group, spacing, pattern, looseJoin, fixedPitch)

  for (let guard = 0; laid.leftover.length > 0 && guard < MAX_RELAYS; guard++) {
    const rest = group.flatMap((field) => freeRects(field, laid.leftover))
    if (totalArea(rest) <= EPS) break
    group = rest
    laid = layPattern(group, spacing, pattern, looseJoin, fixedPitch)
  }

  // What was given up for the raster gets no pipe either, but it needs no
  // second attempt: the pipe went past it and chose not to turn there.
  const bare = [...laid.leftover, ...laid.givenUp]
  return { laid, reached: group.flatMap((field) => freeRects(field, bare)) }
}

/**
 * Plan the circuit on one wall.
 *
 * A wall is always exactly one circuit. The planner never splits it — not when
 * the pipe runs past `maxCircuitLength`, which is warned about instead, and not
 * where an opening cuts a part of the face off. That is what lets a circuit node
 * stand for its wall: turning the runs on their side or moving the connection
 * corner re-lays the same one circuit, where a split would have wanted a
 * different number of nodes for every orientation.
 *
 * What the pipe cannot reach without crossing an opening — the wall beyond a
 * keep-out zone that runs the full height, say — stays unheated and is reported
 * with its area. Most of what an opening cuts off is reached, though: the face
 * over a window is walked onto from the piers, and the sill face under it is
 * swept by the return leg on its way home (see `pattern.ts`).
 */
export function planWall(
  wall: WallInput,
  layout: LayoutParams,
  thermal: ThermalParams,
): WallPlan {
  // Everything below is written for one case — runs going up, connected at the
  // bottom-left — so the wall is turned into that frame first and the finished
  // circuits are turned back at the end. See `frame.ts`.
  const frame = layoutFrame(wall.length, wall.height, layout.runDirection, layout.connectionCorner)
  const framed: WallInput = {
    ...wall,
    length: frame.length,
    height: frame.height,
    openings: wall.openings.map(frame.rect),
    blocked: wall.blocked.map(frame.rect),
  }

  const fields = usableFields(framed, layout)
  const usableArea = totalArea(fields)
  const wallWarnings: Warning[] = []

  if (layout.spacing < LIMITS.minSpacing - EPS) {
    wallWarnings.push({
      code: 'spacing-below-bend-radius',
      message: `Verlegeabstand ${(layout.spacing * 1000).toFixed(0)} mm unter ${(LIMITS.minSpacing * 1000).toFixed(0)} mm — Biegeradius prüfen (Biegeform nötig).`,
    })
  }

  if (fields.length === 0 || usableArea <= EPS) {
    wallWarnings.push({
      code: 'no-usable-area',
      message: 'Keine belegbare Fläche — Randabstand, Öffnungen und Sperrzonen prüfen.',
    })
    return {
      wall,
      usableArea: 0,
      circuits: [],
      pipeLength: 0,
      power: 0,
      warnings: wallWarnings,
    }
  }

  const { laid, reached } = layReachable(fields, layout.spacing, layout.pattern)
  const circuits = [buildCircuit(framed, reached, laid, layout, thermal)]

  const laidArea = circuits.reduce((sum, c) => sum + c.area, 0)
  if (usableArea - laidArea > EPS) {
    wallWarnings.push({
      code: 'unheated-face',
      message:
        `${(usableArea - laidArea).toFixed(2)} m² bleiben unbeheizt — der Kreis erreicht diese ` +
        'Teilfläche nicht, ohne eine Öffnung oder Sperrzone zu kreuzen (z. B. hinter einer ' +
        'raumhohen Sperrzone). Anschlussecke oder Laufrichtung ändern.',
    })
  }

  const restored = circuits.map((circuit) => ({
    ...circuit,
    fields: circuit.fields.map(frame.inverseRect),
    polyline: circuit.polyline.map(frame.inversePoint),
  }))

  return {
    wall,
    usableArea,
    circuits: restored,
    pipeLength: restored.reduce((sum, c) => sum + c.pipeLength, 0),
    power: restored.reduce((sum, c) => sum + c.power, 0),
    warnings: wallWarnings,
  }
}

/**
 * Roll several wall plans up into the project totals. The waste allowance is
 * applied once, to the project sum — it is an ordering quantity, not something
 * to carry per circuit.
 */
export function planProject(
  walls: WallPlan[],
  project: ProjectParams,
  rooms: RoomPlan[] = [],
): ProjectPlan {
  const all = [...walls, ...rooms]
  const pipeLength = all.reduce((sum, w) => sum + w.pipeLength, 0)
  return {
    walls,
    rooms,
    pipeLength,
    pipeLengthWithWaste: pipeLength * (1 + project.wasteFactor),
    area: all.reduce((sum, w) => sum + w.circuits.reduce((s, c) => s + c.area, 0), 0),
    power: all.reduce((sum, w) => sum + w.power, 0),
    circuitCount: all.reduce((sum, w) => sum + w.circuits.length, 0),
  }
}
