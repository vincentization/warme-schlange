/**
 * Pure planning core for wall heating. No React, no three.js, no Pascal — the
 * plugin layer is only an adapter onto this.
 */
export {
  clipToStrip,
  EPS,
  freeRects,
  inflate,
  intersect,
  isRealRect,
  rectArea,
  rectFromCenter,
  rectHeight,
  rectWidth,
  subtractIntervals,
  totalArea,
} from './area'
export { type Corridor, returnCorridor } from './corridor'
export { DEFAULT_LAYOUT, DEFAULT_PROJECT, DEFAULT_THERMAL, LIMITS, MAX_STRIPS } from './defaults'
export { type LayoutFrame, layoutFrame } from './frame'
export { heatOutput, logMeanOverTemperature } from './heat'
export {
  meanderFields,
  meanderRect,
  passPositions,
  polylineLength,
  positionsForCount,
} from './meander'
export { type LaidPattern, layPattern } from './pattern'
export { planProject, planWall, usableFields } from './plan'
export type * from './types'
