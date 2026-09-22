import type { FloorLayoutParams } from './floor/types'
import type { LayoutParams, ProjectParams, ThermalParams } from './types'

/**
 * Thresholds the planner warns on.
 *
 * The bend-radius limit is the physical one: a 16 × 2 mm multilayer composite
 * pipe bends to roughly 80 mm radius by hand, and a 180° turn at the end of a
 * vertical run therefore needs about 160 mm between run centres. Note that the
 * default spacing below (150 mm) is deliberately tighter than this — it is a
 * common design spacing achieved with a bending former, and it will raise the
 * warning. That is intended: the warning says "you need a former here", not
 * "this is wrong".
 */
export const LIMITS = {
  /** Minimum spacing without a bending former, m. */
  minSpacing: 0.16,
  /** Maximum comfortable wall surface temperature, °C. */
  maxSurfaceTemp: 40,
  /** Maximum floor surface temperature in the occupied zone, °C (EN 1264). */
  maxFloorSurfaceTemp: 29,
}

export const DEFAULT_LAYOUT: LayoutParams = {
  edgeMargin: 0.1,
  spacing: 0.15,
  pattern: 'meander',
  runDirection: 'vertical',
  connectionCorner: 'bottom-left',
  maxCircuitLength: 100,
  connectionLength: 0,
}

export const DEFAULT_THERMAL: ThermalParams = {
  flowTemp: 40,
  returnTemp: 30,
  roomTemp: 20,
  // 16 × 2 mm multilayer composite pipe.
  pipeOuterDiameter: 0.016,
  pipeInnerDiameter: 0.012,
  // PE-RT/AL/PE-RT: the aluminium layer barely helps radially, so the effective
  // radial conductivity stays close to the polymer's.
  pipeConductivity: 0.45,
  coverThickness: 0.01,
  plasterConductivity: 0.8,
  // Vertical heated surface: radiation plus free convection.
  surfaceCoefficient: 8.0,
  // Insulated external wall, pipe plane outwards, including the outside film.
  backResistance: 2.5,
  backAmbientTemp: -5,
}

export const DEFAULT_PROJECT: ProjectParams = {
  wasteFactor: 0.07,
}

export const DEFAULT_FLOOR_LAYOUT: FloorLayoutParams = {
  edgeMargin: 0.1,
  spacing: 0.15,
  pattern: 'meander',
  runAngle: 0,
  connectionCorner: 'bottom-left',
  maxCircuitLength: 100,
  connectionLength: 0,
  stripIndex: 0,
  stripCount: 1,
}

export const DEFAULT_FLOOR_THERMAL: ThermalParams = {
  ...DEFAULT_THERMAL,
  flowTemp: 35,
  returnTemp: 28,
  // Cement screed over the pipe: 45 mm is the usual minimum over 16 mm pipe.
  coverThickness: 0.045,
  plasterConductivity: 1.2,
  // EN 1264 fixes 10.8 W/m²K for a heated floor.
  surfaceCoefficient: 10.8,
  // Insulation under the pipe plane, towards ground or an unheated space.
  backResistance: 1.25,
  backAmbientTemp: 10,
}
