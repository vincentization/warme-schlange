/**
 * Pure planning core for wall heating. No React, no three.js, no Pascal — the
 * plugin layer is only an adapter onto this.
 */
export {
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
export { DEFAULT_LAYOUT, DEFAULT_PROJECT, DEFAULT_THERMAL, LIMITS } from './defaults'
export { type LayoutFrame, layoutFrame } from './frame'
export { heatOutput, logMeanOverTemperature } from './heat'
export { passPositions, polylineLength, positionsForCount } from './meander'
export { type LaidPattern, layPattern } from './pattern'
export {
  assignLanes,
  buildWallGraph,
  CROSSING_COST,
  JUNCTION_TOL,
  type PlanPoint,
  type RouteLeg,
  type RouteWall,
  routeAlongWalls,
  type WallFace,
  type WallGraph,
  type WallPoint,
  type WallRoute,
} from './route'
export { type Run, type Traversal, traverseCells } from './traverse'
export { planProject, planWall, usableFields } from './plan'
export type * from './types'
