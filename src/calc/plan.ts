import { clipToStrip, EPS, freeRects, inflate, totalArea } from './area'
import { LIMITS, MAX_STRIPS } from './defaults'
import { heatOutput } from './heat'
import { meanderFields, polylineLength } from './meander'
import type {
  Circuit,
  LayoutParams,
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

/** Build one circuit from the fields falling inside a single vertical strip. */
function buildCircuit(
  wall: WallInput,
  fields: Rect[],
  index: number,
  layout: LayoutParams,
  thermal: ThermalParams,
): Circuit {
  const polyline = meanderFields(fields, layout.spacing)
  const layingLength = polylineLength(polyline)
  const pipeLength = layingLength + 2 * layout.connectionLength
  const area = totalArea(fields)

  const heat = heatOutput(thermal, layout.spacing, wall.external)
  const power = heat.specificOutput * area

  const warnings: Warning[] = []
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
    index,
    id: `${wall.id}#${index}`,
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

/** Split the usable fields into `count` equal-width vertical strips. */
function splitIntoStrips(fields: Rect[], count: number): Rect[][] {
  if (count <= 1) return [fields]

  const u0 = Math.min(...fields.map((f) => f.u0))
  const u1 = Math.max(...fields.map((f) => f.u1))
  const width = (u1 - u0) / count

  return Array.from({ length: count }, (_, i) =>
    clipToStrip(fields, u0 + i * width, i === count - 1 ? u1 : u0 + (i + 1) * width),
  )
}

/**
 * Plan every circuit on one wall.
 *
 * When `layout.stripCount` is set the wall is split into exactly that many
 * strips. Otherwise the planner starts from one circuit and adds strips until
 * every circuit fits under `maxCircuitLength` — the first count that works
 * wins, so a wall is never divided more than it has to be.
 */
export function planWall(
  wall: WallInput,
  layout: LayoutParams,
  thermal: ThermalParams,
): WallPlan {
  const fields = usableFields(wall, layout)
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
    return { wall, usableArea: 0, circuits: [], pipeLength: 0, power: 0, warnings: wallWarnings }
  }

  const build = (count: number) =>
    splitIntoStrips(fields, count)
      .map((stripFields, i) => ({ stripFields, i }))
      .filter(({ stripFields }) => totalArea(stripFields) > EPS)
      .map(({ stripFields }, index) =>
        buildCircuit(wall, stripFields, index + 1, layout, thermal),
      )

  let circuits: Circuit[]
  if (layout.stripCount !== null) {
    circuits = build(Math.max(1, Math.floor(layout.stripCount)))
  } else {
    let count = 1
    circuits = build(count)
    while (
      count < MAX_STRIPS &&
      circuits.some((c) => c.pipeLength > layout.maxCircuitLength + EPS)
    ) {
      count += 1
      circuits = build(count)
    }
  }

  return {
    wall,
    usableArea,
    circuits,
    pipeLength: circuits.reduce((sum, c) => sum + c.pipeLength, 0),
    power: circuits.reduce((sum, c) => sum + c.power, 0),
    warnings: wallWarnings,
  }
}

/**
 * Roll several wall plans up into the project totals. The waste allowance is
 * applied once, to the project sum — it is an ordering quantity, not something
 * to carry per circuit.
 */
export function planProject(walls: WallPlan[], project: ProjectParams): ProjectPlan {
  const pipeLength = walls.reduce((sum, w) => sum + w.pipeLength, 0)
  return {
    walls,
    pipeLength,
    pipeLengthWithWaste: pipeLength * (1 + project.wasteFactor),
    area: walls.reduce((sum, w) => sum + w.circuits.reduce((s, c) => s + c.area, 0), 0),
    power: walls.reduce((sum, w) => sum + w.power, 0),
    circuitCount: walls.reduce((sum, w) => sum + w.circuits.length, 0),
  }
}
