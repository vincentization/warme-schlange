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
}

export const DEFAULT_LAYOUT: LayoutParams = {
  edgeMargin: 0.1,
  spacing: 0.15,
  pattern: 'meander',
  runDirection: 'vertical',
  connectionCorner: 'bottom-left',
  maxCircuitLength: 100,
  connectionLength: 0,
  stripCount: null,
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

/** Hard cap on automatic strip splitting, so a bad input cannot spin forever. */
export const MAX_STRIPS = 40
