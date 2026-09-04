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
  totalArea,
} from './area'
export { DEFAULT_LAYOUT, DEFAULT_PROJECT, DEFAULT_THERMAL, LIMITS, MAX_STRIPS } from './defaults'
export { heatOutput, logMeanOverTemperature } from './heat'
export { meanderFields, meanderRect, passPositions, polylineLength } from './meander'
export { planProject, planWall, usableFields } from './plan'
export type * from './types'
