import type { Polygon } from '../geom/polygon'
import type { Circuit, ConnectionCorner, LayoutParams, Vec2, Warning } from '../types'

/**
 * A room to lay floor heating in, reduced to what the calculation needs.
 *
 * Coordinates are the level's plan: `u` is `x`, `v` is `z`, metres. The outline
 * is the slab as it is drawn; holes are what the slab itself leaves out (a stair
 * opening, a shaft) and keep-out zones are what the user has marked. Both keep
 * the pipe out just the same, with the edge margin around them — as openings
 * and keep-out zones do on a wall.
 */
export type RoomInput = {
  id: string
  /** Display name for the output table. */
  name: string
  outline: Polygon
  /** Openings in the slab. */
  holes: Polygon[]
  /** Keep-out zones on the floor. They may reach past the outline. */
  blocked: Polygon[]
  /** True when there is ground or an unheated space below, which turns on the downward loss. */
  external: boolean
}

/**
 * How the pipe is laid in the room.
 *
 * The wall's `runDirection` becomes an angle — a room has no up — and the
 * connection corner is taken in the turned frame: with the runs going up, it is
 * the corner of the room's bounding box both pipe ends come out at.
 */
export type FloorLayoutParams = Omit<LayoutParams, 'runDirection'> & {
  /**
   * Run direction, radians, relative to the room's own axis (see
   * `roomAxisAngle`): zero lays the runs along its longest square wall, a
   * quarter turn across it.
   */
  runAngle: number
  connectionCorner: ConnectionCorner
  /** Which of `stripCount` circuits this is, from the connection corner along. */
  stripIndex: number
  /** How many circuits the room is split into. */
  stripCount: number
}

/** One circuit of a room, laid out and evaluated. */
export type FloorCircuit = Circuit & {
  /**
   * The way out of the room from both pipe ends, as a unit vector in plan: the
   * direction the pipe leaves the connection corner in on its way to the wall.
   */
  exit: Vec2
}

export type RoomPlan = {
  room: RoomInput
  /** The part of the whole room that may carry pipe, m² — all circuits together. */
  usableArea: number
  /** The circuit asked for — exactly one, or none when its part is empty. */
  circuits: FloorCircuit[]
  pipeLength: number
  power: number
  warnings: Warning[]
}
