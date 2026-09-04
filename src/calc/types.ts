/**
 * Domain types for the wall-heating planner.
 *
 * Everything in `src/calc` is pure TypeScript — no React, no three.js, no
 * Pascal imports — so the whole planning pipeline is unit-testable on its own.
 * The plugin layer only translates scene nodes into these shapes and back.
 *
 * Units are SI throughout: metres, °C, W, W/m². The panel converts to mm at
 * the edges, never in here.
 */

/**
 * A point in wall-local 2D coordinates.
 *
 * `u` runs along the wall from its `start` endpoint (0 … wall length),
 * `v` runs up from the floor (0 … wall height). This matches the convention
 * Pascal already uses for doors and windows, whose `position` is the centre of
 * the opening in wall-local space.
 */
export type Vec2 = { u: number; v: number }

/** An axis-aligned rectangle in wall-local coordinates, `u0 <= u1`, `v0 <= v1`. */
export type Rect = { u0: number; v0: number; u1: number; v1: number }

/** A pipe run: an open polyline in wall-local coordinates. */
export type Polyline = Vec2[]

/**
 * How the pipe is folded onto the wall.
 *
 * `meander` is the plain serpentine — out on one run, back on the next. Its two
 * ends fall at opposite ends of the field, so it is laid with a return leg that
 * brings the far end back to the connection corner.
 *
 * `spiral` is the bifilar (counterflow) layout: the pipe goes out over every
 * other run and comes back over the ones it skipped, so flow and return lie side
 * by side across the whole field and both ends start out at the same corner
 * without a return leg.
 */
export type PipePattern = 'meander' | 'spiral'

/** Whether the pipe runs up the wall or along it. */
export type RunDirection = 'vertical' | 'horizontal'

/**
 * The corner of the wall both pipe ends come out at — where the circuit meets
 * its connection to the manifold. `bottom-left` is the usual one: the pipe is
 * taken off at the skirting, at the end of the wall the manifold is on.
 */
export type ConnectionCorner = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right'

/** The wall being planned, already reduced to what the calculation needs. */
export type WallInput = {
  id: string
  /** Display name for the output table. */
  name: string
  /** Wall length in m (distance from `start` to `end`). */
  length: number
  /** Wall height in m. */
  height: number
  /**
   * Openings (doors, windows) as wall-local rectangles. Derived from the
   * wall's item children by the plugin layer; the edge margin is applied on
   * top of these as clearance, so pass the bare opening.
   */
  openings: Rect[]
  /** Manually drawn keep-out rectangles from the panel. */
  blocked: Rect[]
  /**
   * True when the wall faces outdoors, which turns on the back-side heat loss.
   * Derived from the wall node's `frontSide` / `backSide` when it knows, or
   * set by hand in the panel when both sides read `unknown`.
   */
  external: boolean
}

/** Layout parameters — how the pipe is laid out on the wall. */
export type LayoutParams = {
  /** Clear distance kept from wall edges and from openings, in m. */
  edgeMargin: number
  /** Centre-to-centre distance between neighbouring pipe runs, in m. */
  spacing: number
  /** Meander (with a return leg) or bifilar spiral. */
  pattern: PipePattern
  /** Whether the runs go up the wall or along it. */
  runDirection: RunDirection
  /** The corner both pipe ends are brought out at. */
  connectionCorner: ConnectionCorner
  /** Maximum pipe length for a single circuit, in m. */
  maxCircuitLength: number
  /**
   * One-way distance from this wall to the manifold, in m. Counts twice
   * (flow + return) towards every circuit on the wall.
   */
  connectionLength: number
  /**
   * Number of strips to split the wall into — one circuit each. Strips run
   * across the pipe runs, so they are columns for a vertical layout and bands
   * for a horizontal one, and they are counted from the connection corner.
   * `null` lets the planner choose the smallest count that keeps every circuit
   * under `maxCircuitLength`.
   */
  stripCount: number | null
}

/** Thermal parameters — everything the EN 1264 style output model needs. */
export type ThermalParams = {
  /** Flow (supply) temperature, °C. */
  flowTemp: number
  /** Return temperature, °C. */
  returnTemp: number
  /** Design room temperature, °C. */
  roomTemp: number
  /** Pipe outer diameter, m (16 × 2 mm → 0.016). */
  pipeOuterDiameter: number
  /** Pipe inner diameter, m (16 × 2 mm → 0.012). */
  pipeInnerDiameter: number
  /** Thermal conductivity of the pipe wall, W/mK. */
  pipeConductivity: number
  /** Plaster cover over the pipe, m. */
  coverThickness: number
  /** Thermal conductivity of the plaster, W/mK. */
  plasterConductivity: number
  /**
   * Total heat transfer coefficient from the heated surface to the room,
   * W/m²K. EN 1264 fixes 10.8 for floors; a vertical surface transfers less,
   * so 8.0 is the default here.
   */
  surfaceCoefficient: number
  /**
   * Thermal resistance from the pipe plane outwards through the wall,
   * including the outside surface film, m²K/W. Only used when the wall is
   * external.
   */
  backResistance: number
  /** Ambient temperature behind an external wall, °C. */
  backAmbientTemp: number
}

/** Project-level parameters that are not per-wall. */
export type ProjectParams = {
  /** Waste allowance on the total pipe length, as a fraction (0.07 = 7 %). */
  wasteFactor: number
}

/** Result of the EN 1264 style output calculation. Area-independent. */
export type HeatResult = {
  /** Mean water temperature, °C. */
  meanWaterTemp: number
  /** Logarithmic mean over-temperature between water and room, K. */
  deltaH: number
  /** Specific output into the room, W/m². */
  specificOutput: number
  /** Specific loss through the back of the wall, W/m² (0 for internal walls). */
  backLoss: number
  /** Mean surface temperature of the heated wall, °C. */
  surfaceTemp: number
  /** The individual resistances, m²K/W — exposed so the panel can explain a result. */
  resistances: {
    spreading: number
    pipeWall: number
    cover: number
    surface: number
    total: number
  }
}

export type WarningCode =
  | 'spacing-below-bend-radius'
  | 'circuit-too-long'
  | 'surface-too-warm'
  | 'no-usable-area'
  | 'return-leg-blocked'

export type Warning = {
  code: WarningCode
  message: string
}

/** One heating circuit: a single strip of the wall, laid out and evaluated. */
export type Circuit = {
  /** 1-based index of the circuit on its wall. */
  index: number
  /** Stable id, `<wallId>#<index>`. */
  id: string
  /** The rectangles this circuit actually covers. */
  fields: Rect[]
  /** Heated area, m². */
  area: number
  /** Pipe laid on the wall, m (excludes the run to the manifold). */
  layingLength: number
  /** Total pipe for this circuit, m: `layingLength + 2 × connectionLength`. */
  pipeLength: number
  /** The pipe run in wall-local coordinates, for rendering. */
  polyline: Polyline
  /** Heat output of this circuit, W. */
  power: number
  heat: HeatResult
  warnings: Warning[]
}

/** Every circuit on one wall, plus its roll-ups. */
export type WallPlan = {
  wall: WallInput
  /** The free area after margins, openings and keep-out zones. */
  usableArea: number
  circuits: Circuit[]
  /** Sum of `pipeLength` over the circuits, m (no waste allowance). */
  pipeLength: number
  /** Sum of `power` over the circuits, W. */
  power: number
  warnings: Warning[]
}

/** The whole project. */
export type ProjectPlan = {
  walls: WallPlan[]
  /** Net pipe length over all circuits, m. */
  pipeLength: number
  /** Net length plus the waste allowance, m — the quantity to order. */
  pipeLengthWithWaste: number
  /** Total heated area, m². */
  area: number
  /** Total output, W. */
  power: number
  /** Total circuit count. */
  circuitCount: number
}
