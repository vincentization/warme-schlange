import { BaseNode, nodeType, objectId } from '@pascal-app/core'
import { z } from 'zod'
import {
  DEFAULT_FLOOR_LAYOUT,
  DEFAULT_FLOOR_THERMAL,
  DEFAULT_LAYOUT,
  DEFAULT_PROJECT,
  DEFAULT_THERMAL,
} from '../calc'
import { DEFAULT_MOUNT, MANIFOLD_MOUNTS } from './models'

/** Pipe on the plaster, no stand-off — the normal case on site. */
export const DEFAULT_WALL_OFFSET = 0

/**
 * Height the wall unit is placed at when nothing else is said, m — the
 * underside above the floor.
 *
 * The unit is 0.305 m tall, so this puts its two bars at roughly 0.85 m and
 * 1.07 m: working height, and high enough to run the connections in under it.
 * A floor-standing cabinet rests on its feet and ignores it.
 */
export const DEFAULT_MOUNT_HEIGHT = 0.8

/**
 * Why a zone keeps pipe out. Documentation only — the planner treats every
 * reason alike — but it is what makes a rectangle on a wall readable later.
 */
export const KeepOutReason = z.enum(['furniture', 'fixture', 'electrical', 'structure', 'other'])
export type KeepOutReason = z.infer<typeof KeepOutReason>
export const KEEPOUT_REASONS = KeepOutReason.options
export const KEEPOUT_REASON_LABELS: Record<KeepOutReason, string> = {
  furniture: 'Möbel',
  fixture: 'Sanitär',
  electrical: 'Elektro',
  structure: 'Konstruktion',
  other: 'Sonstiges',
}

/**
 * A keep-out rectangle in wall-local coordinates (metres): `u` along the wall
 * from its start, `v` up from the floor. Same frame as the openings the wall
 * already carries.
 *
 * This is the shape the planner works in. On the scene it is a node of its own
 * — see `KeepOutNode` — and `wall-adapter` converts one into the other.
 */
export const KeepOutZone = z.object({
  u0: z.number(),
  v0: z.number(),
  u1: z.number(),
  v1: z.number(),
})
export type KeepOutZone = z.infer<typeof KeepOutZone>

/** Smallest zone that is still worth having, m. Also the floor for its handles. */
export const MIN_KEEPOUT_SIZE = 0.1

/** What a zone measures when it is first set down, m. */
export const DEFAULT_KEEPOUT_WIDTH = 0.6
export const DEFAULT_KEEPOUT_HEIGHT = 0.6

/**
 * A keep-out zone on a wall — somewhere no pipe may go.
 *
 * A node rather than a field, and that is the whole point: a spot the pipe has
 * to avoid is a *thing on the wall*, the same as a window is. So it is placed
 * by pointing at the wall, resized by dragging its edges, selected, deleted and
 * duplicated like anything else, and it belongs to the wall rather than to one
 * circuit — a second circuit on the same wall avoids it without being told.
 *
 * Stored exactly like a window: `position` is the centre in the wall's own
 * frame (`x` along the wall, `y` up from the floor, `z` across it), with
 * `width` and `height` beside it. That is what lets the host's generic resize
 * handles do the work — see `keepout.ts`.
 */
export const KeepOutNode = BaseNode.extend({
  id: objectId('heatingkeepout'),
  type: nodeType('wandheizung:keepOut'),
  /** Wall-local centre: along the wall, up from the floor, across the wall. */
  position: z.tuple([z.number(), z.number(), z.number()]).default([0, 0, 0]),
  /** Along the wall, m. */
  width: z.number().min(MIN_KEEPOUT_SIZE).default(DEFAULT_KEEPOUT_WIDTH),
  /** Up the wall, m. */
  height: z.number().min(MIN_KEEPOUT_SIZE).default(DEFAULT_KEEPOUT_HEIGHT),
  /**
   * What the zone is there for. Drawing and documentation only — every reason
   * keeps pipe out just as firmly. It is here because a zone the user cannot
   * name is a mystery rectangle six months later.
   */
  reason: KeepOutReason.default('other'),
})

export type KeepOutNode = z.infer<typeof KeepOutNode>

/**
 * Whether the wall loses heat out the back. `auto` reads the wall node's own
 * `frontSide` / `backSide`, which is right whenever the model knows; the two
 * explicit values are the manual override for walls that read `unknown`.
 */
export const Exposure = z.enum(['auto', 'internal', 'external'])
export type Exposure = z.infer<typeof Exposure>

/**
 * How the pipe is folded onto the wall face. The Mäander is the plain
 * serpentine, brought back to its starting corner along a return lane at the
 * connection edge; the Schnecke is the bifilar layout, which comes back through
 * its own runs and needs no lane.
 */
export const PipePattern = z.enum(['meander', 'spiral'])
export type PipePattern = z.infer<typeof PipePattern>
export const PIPE_PATTERNS = PipePattern.options
export const PIPE_PATTERN_LABELS: Record<PipePattern, string> = {
  meander: 'Mäander',
  spiral: 'Schnecke',
}

/** Whether the runs go up the wall or along it. */
export const RunDirection = z.enum(['vertical', 'horizontal'])
export type RunDirection = z.infer<typeof RunDirection>
export const RUN_DIRECTIONS = RunDirection.options
export const RUN_DIRECTION_LABELS: Record<RunDirection, string> = {
  vertical: 'Senkrecht',
  horizontal: 'Waagerecht',
}

/**
 * The corner both pipe ends are brought out at, and with them the connection to
 * the manifold. Unten links is the usual one — taken off at the skirting, at the
 * end of the wall the manifold stands on.
 */
export const ConnectionCorner = z.enum(['bottom-left', 'bottom-right', 'top-left', 'top-right'])
export type ConnectionCorner = z.infer<typeof ConnectionCorner>
export const CONNECTION_CORNERS = ConnectionCorner.options
export const CONNECTION_CORNER_LABELS: Record<ConnectionCorner, string> = {
  'bottom-left': 'Unten links',
  'bottom-right': 'Unten rechts',
  'top-left': 'Oben links',
  'top-right': 'Oben rechts',
}

/**
 * The heating circuit of one wall.
 *
 * The node is a child of the wall it heats, so it inherits the wall's local
 * frame for free — the same frame doors and windows are positioned in. A wall
 * carries exactly one: the node stores how the pipe is laid, never which part
 * of the wall it covers, so changing the run direction or the connection corner
 * re-lays the same circuit instead of asking for a different set of nodes.
 */
export const HeatingCircuitNode = BaseNode.extend({
  id: objectId('heatingcircuit'),
  type: nodeType('wandheizung:heatingCircuit'),
  /** Always the wall origin — the pipe geometry carries its own coordinates. */
  position: z.tuple([z.number(), z.number(), z.number()]).default([0, 0, 0]),

  // --- Layout --------------------------------------------------------------
  /** Clear distance from wall edges and openings, m. */
  edgeMargin: z.number().min(0).default(DEFAULT_LAYOUT.edgeMargin),
  /** Centre-to-centre spacing of neighbouring runs, m. */
  spacing: z.number().positive().default(DEFAULT_LAYOUT.spacing),
  /** Mäander (with a return lane) or Schnecke (bifilar). */
  pattern: PipePattern.default(DEFAULT_LAYOUT.pattern),
  /** Whether the runs go up the wall or along it. */
  runDirection: RunDirection.default(DEFAULT_LAYOUT.runDirection),
  /** The corner Vorlauf and Rücklauf both come out at. */
  connectionCorner: ConnectionCorner.default(DEFAULT_LAYOUT.connectionCorner),
  /** Maximum pipe length per circuit, m. */
  maxCircuitLength: z.number().positive().default(DEFAULT_LAYOUT.maxCircuitLength),
  /**
   * Where this circuit takes its Vorlauf from: another circuit's id to lay the
   * two in series (manifold → that circuit → this one → back to the manifold),
   * or empty for straight off the manifold. Read through `resolveFeeds`, which
   * falls back to the manifold whenever the choice cannot be laid — a cycle, a
   * circuit that already feeds another, a circuit that is gone.
   */
  feedFrom: z.string().default(''),
  /** One-way run to the manifold, m. Counts twice (flow + return). */
  connectionLength: z.number().min(0).default(DEFAULT_LAYOUT.connectionLength),
  /** Which face of the wall the pipe sits on. */
  side: z.enum(['front', 'back']).default('front'),
  /**
   * Stand-off between the wall face and the pipe, m. Zero means the pipe lies
   * directly on the plaster, which is how it is fixed on site; raise it for a
   * circuit carried on rails or clips in front of the face. Drawing only — the
   * heat calculation is governed by `coverThickness`.
   */
  wallOffset: z.number().min(0).default(DEFAULT_WALL_OFFSET),
  exposure: Exposure.default('auto'),
  /** Line colour for this circuit — one hue per circuit. */
  color: z.string().default('#e0523f'),

  // --- Thermal -------------------------------------------------------------
  flowTemp: z.number().default(DEFAULT_THERMAL.flowTemp),
  returnTemp: z.number().default(DEFAULT_THERMAL.returnTemp),
  roomTemp: z.number().default(DEFAULT_THERMAL.roomTemp),
  pipeOuterDiameter: z.number().positive().default(DEFAULT_THERMAL.pipeOuterDiameter),
  pipeInnerDiameter: z.number().positive().default(DEFAULT_THERMAL.pipeInnerDiameter),
  pipeConductivity: z.number().positive().default(DEFAULT_THERMAL.pipeConductivity),
  coverThickness: z.number().min(0).default(DEFAULT_THERMAL.coverThickness),
  plasterConductivity: z.number().positive().default(DEFAULT_THERMAL.plasterConductivity),
  surfaceCoefficient: z.number().positive().default(DEFAULT_THERMAL.surfaceCoefficient),
  backResistance: z.number().positive().default(DEFAULT_THERMAL.backResistance),
  backAmbientTemp: z.number().default(DEFAULT_THERMAL.backAmbientTemp),
})

export type HeatingCircuitNode = z.infer<typeof HeatingCircuitNode>

/**
 * How the manifold is fixed: `wall` is the manifold held in console brackets
 * screwed to a wall, `floor` the cabinet standing on its own feet. The value
 * picks the model that is drawn and, with it, where the connection pipes
 * arrive — see `plugin/models`.
 */
export const ManifoldMount = z.enum(MANIFOLD_MOUNTS)
export type ManifoldMount = z.infer<typeof ManifoldMount>

/**
 * How connection pipes are laid: along the walls at skirting height, or
 * straight from end to end — the quick estimate.
 */
export const ConnectionRouting = z.enum(['walls', 'direct'])
export type ConnectionRouting = z.infer<typeof ConnectionRouting>
export const CONNECTION_ROUTINGS = ConnectionRouting.options

/** Height of the lowest connection pipe above the floor, m. */
export const DEFAULT_SKIRTING_HEIGHT = 0.05

/**
 * The heating manifold (Heizkreisverteiler) — one per project.
 *
 * A child of the wall it hangs on, the way the host hosts anything on a wall:
 * doors, windows, shelves, mirrors. That buys the same three things it buys a
 * shelf — the wall's local frame, moving with the wall, and a placement that
 * cannot end up anywhere but on a wall — and it is the same frame the circuits
 * already sit in, so the pipes and the thing they run to are measured alike.
 *
 * `position` is therefore wall-local metres: `x` along the wall from its start,
 * `y` up from the floor to the unit's underside, `z` across it. Both mounting
 * types go on a wall; `mount` picks which unit is drawn, and it is a setting
 * made after placing, not a second kind of object.
 *
 * Plugin API v1 has no project-level store, so the project's waste allowance
 * rides along here — the manifold is the one node there is exactly one of.
 */
export const ManifoldNode = BaseNode.extend({
  id: objectId('heatingmanifold'),
  type: nodeType('wandheizung:manifold'),
  /** Wall-local: along the wall, up from the floor, across the wall. */
  position: z.tuple([z.number(), z.number(), z.number()]).default([0, 0, 0]),
  /** Zero on the front face, half a turn on the back — see `seatOnWall`. */
  rotation: z.tuple([z.number(), z.number(), z.number()]).default([0, 0, 0]),
  /** Wall-bracket manifold or floor-standing cabinet. */
  mount: ManifoldMount.default(DEFAULT_MOUNT),
  /** Which face of the wall it hangs on. */
  side: z.enum(['front', 'back']).default('front'),
  /**
   * Waste allowance on the project's total pipe length, as a fraction. Lives
   * here because the manifold is the one node that is per-project, and plugin
   * API v1 gives a plugin nowhere else to persist project-wide settings.
   */
  wasteFactor: z.number().min(0).max(1).default(DEFAULT_PROJECT.wasteFactor),
  /** How every connection pipe in the project is laid. */
  routing: ConnectionRouting.default('walls'),
  /**
   * Centreline height of the lowest connection pipe along the walls, m. Pipes
   * sharing a stretch of wall stack upwards from here, one pipe apart.
   */
  skirtingHeight: z.number().min(0).max(1).default(DEFAULT_SKIRTING_HEIGHT),
})

export type ManifoldNode = z.infer<typeof ManifoldNode>

/**
 * A connection pipe (Verbindungsrohr): how one heating circuit is fed.
 *
 * Laid out automatically — placing the manifold creates one of these per
 * circuit, and removing it takes them away again. Nothing about the route is
 * stored: like the circuit's own meander it is derived from the circuit, the
 * walls and the manifold position, so it can never go stale.
 *
 * What is stored is the topology `connection-system` resolved, so that the
 * route can be drawn from this node alone: the chain of circuits from the
 * manifold down to this one, whether this one sends its Rücklauf back, and the
 * outlet and lanes it was given. A circuit fed straight off the manifold has
 * the chain `[itself]` and returns; in a series the Vorlauf run of each circuit
 * starts at the free end of the one before, and only the last returns.
 *
 * The node is a child of the *level*, not of the wall or the manifold, because
 * it spans both: one end is fixed to a wall, the other to the manifold, and the
 * level is the frame the two have in common.
 */
export const ConnectionNode = BaseNode.extend({
  id: objectId('heatingconnection'),
  type: nodeType('wandheizung:connection'),
  /** Always the level origin — the run carries its own coordinates. */
  position: z.tuple([z.number(), z.number(), z.number()]).default([0, 0, 0]),
  /** The circuit this pipe feeds. */
  circuitId: z.string(),
  /** The manifold the chain starts and ends at. */
  manifoldId: z.string(),
  /**
   * Circuit ids from the first in the series down to `circuitId`. Empty means
   * `[circuitId]` — the circuit hangs straight off the manifold.
   */
  chain: z.array(z.string()).default([]),
  /** Whether this circuit's Rücklauf runs back to the manifold — the last in a chain. */
  returns: z.boolean().default(true),
  /** Which outlet pair on the manifold bars this chain takes. */
  outlet: z.number().int().min(0).default(0),
  /** Stacking lane of the Vorlauf run along the walls. */
  flowLane: z.number().int().min(0).default(0),
  /** Stacking lane of the Rücklauf run along the walls. */
  returnLane: z.number().int().min(0).default(1),
})

export type ConnectionNode = z.infer<typeof ConnectionNode>

/**
 * Whether a heated floor loses heat downwards to something cold: ground, or an
 * unheated cellar. A slab does not know what is under it, so this is the
 * user's to say.
 */
export const FloorExposure = z.enum(['internal', 'external'])
export type FloorExposure = z.infer<typeof FloorExposure>

/**
 * The heating circuit of one room's floor — or one of several, when the room
 * needs more pipe than one circuit may have.
 *
 * A child of the *level*, not of the slab it heats: a slab cannot have children
 * in the host, and the level is the frame the slab's polygon is drawn in, so
 * the pipe is laid in level coordinates with no conversion at all. The slab is
 * named by `slabId` — the same soft reference a connection uses for its circuit.
 *
 * `anchor` is a point inside the room, kept so the circuit can find its slab
 * again: a slab made from the walls is re-made when they change, and while the
 * host keeps its id when it can, a slab that comes back under a new id is found
 * by what now lies under the anchor — see `floor-system`.
 *
 * `stripIndex` of `stripCount` says which part of the room this node lays. A
 * room split into three circuits is three nodes; each lays its own third of the
 * same cut, so the parts always fit together.
 */
export const FloorCircuitNode = BaseNode.extend({
  id: objectId('floorcircuit'),
  type: nodeType('wandheizung:floorCircuit'),
  /** Always the level origin — the pipe carries its own coordinates. */
  position: z.tuple([z.number(), z.number(), z.number()]).default([0, 0, 0]),
  /** The slab this circuit heats. */
  slabId: z.string().default(''),
  /** A point in the room, level `[x, z]`, to find the slab again by. */
  anchor: z.tuple([z.number(), z.number()]).default([0, 0]),
  /** Which part of the room this is, from the connection corner along. */
  stripIndex: z.number().int().min(0).default(0),
  /** How many circuits the room is split into. */
  stripCount: z.number().int().min(1).default(1),

  // --- Layout --------------------------------------------------------------
  /** Clear distance from the room's walls and from holes and zones, m. */
  edgeMargin: z.number().min(0).default(DEFAULT_FLOOR_LAYOUT.edgeMargin),
  spacing: z.number().positive().default(DEFAULT_FLOOR_LAYOUT.spacing),
  pattern: PipePattern.default(DEFAULT_FLOOR_LAYOUT.pattern),
  /** Run direction in degrees, relative to the room's own axis. */
  runAngle: z.number().default(0),
  /** The corner of the room both pipe ends come out at, seen along the runs. */
  connectionCorner: ConnectionCorner.default(DEFAULT_FLOOR_LAYOUT.connectionCorner),
  maxCircuitLength: z.number().positive().default(DEFAULT_FLOOR_LAYOUT.maxCircuitLength),
  /** As on the wall circuit: another circuit's id to be laid in series after it. */
  feedFrom: z.string().default(''),
  connectionLength: z.number().min(0).default(DEFAULT_FLOOR_LAYOUT.connectionLength),
  exposure: FloorExposure.default('internal'),
  color: z.string().default('#e0523f'),

  // --- Thermal -------------------------------------------------------------
  flowTemp: z.number().default(DEFAULT_FLOOR_THERMAL.flowTemp),
  returnTemp: z.number().default(DEFAULT_FLOOR_THERMAL.returnTemp),
  roomTemp: z.number().default(DEFAULT_FLOOR_THERMAL.roomTemp),
  pipeOuterDiameter: z.number().positive().default(DEFAULT_FLOOR_THERMAL.pipeOuterDiameter),
  pipeInnerDiameter: z.number().positive().default(DEFAULT_FLOOR_THERMAL.pipeInnerDiameter),
  pipeConductivity: z.number().positive().default(DEFAULT_FLOOR_THERMAL.pipeConductivity),
  /** Screed over the pipe, m. */
  coverThickness: z.number().min(0).default(DEFAULT_FLOOR_THERMAL.coverThickness),
  /** Thermal conductivity of the screed, W/mK. */
  plasterConductivity: z.number().positive().default(DEFAULT_FLOOR_THERMAL.plasterConductivity),
  surfaceCoefficient: z.number().positive().default(DEFAULT_FLOOR_THERMAL.surfaceCoefficient),
  backResistance: z.number().positive().default(DEFAULT_FLOOR_THERMAL.backResistance),
  backAmbientTemp: z.number().default(DEFAULT_FLOOR_THERMAL.backAmbientTemp),
})

export type FloorCircuitNode = z.infer<typeof FloorCircuitNode>

/** What a floor zone measures when it is first set down, m. */
export const DEFAULT_FLOOR_KEEPOUT_WIDTH = 1
export const DEFAULT_FLOOR_KEEPOUT_DEPTH = 0.6

/**
 * A keep-out zone on the floor — a fitted kitchen, a bath tub, a WC — where no
 * floor heating goes.
 *
 * The floor's counterpart of `KeepOutNode`, and a child of the level for the
 * same reason the floor circuit is. It belongs to no slab: every floor circuit
 * whose room it overlaps goes round it. `position` is its centre on the level,
 * `rotation[1]` its turn about the vertical, `width` and `depth` its size along
 * its own `x` and `z`.
 */
export const FloorKeepOutNode = BaseNode.extend({
  id: objectId('floorkeepout'),
  type: nodeType('wandheizung:floorKeepOut'),
  position: z.tuple([z.number(), z.number(), z.number()]).default([0, 0, 0]),
  rotation: z.tuple([z.number(), z.number(), z.number()]).default([0, 0, 0]),
  width: z.number().min(MIN_KEEPOUT_SIZE).default(DEFAULT_FLOOR_KEEPOUT_WIDTH),
  depth: z.number().min(MIN_KEEPOUT_SIZE).default(DEFAULT_FLOOR_KEEPOUT_DEPTH),
  reason: KeepOutReason.default('furniture'),
})

export type FloorKeepOutNode = z.infer<typeof FloorKeepOutNode>

export const CIRCUIT_KIND = 'wandheizung:heatingCircuit'
export const MANIFOLD_KIND = 'wandheizung:manifold'
export const CONNECTION_KIND = 'wandheizung:connection'
export const KEEPOUT_KIND = 'wandheizung:keepOut'
export const FLOOR_CIRCUIT_KIND = 'wandheizung:floorCircuit'
export const FLOOR_KEEPOUT_KIND = 'wandheizung:floorKeepOut'

/**
 * Circuit colours, handed out one per wall in the order walls get their
 * circuit. Distinct hues at similar lightness so neighbouring walls stay
 * tellable apart.
 */
export const CIRCUIT_COLORS = [
  '#e0523f',
  '#2f9e6e',
  '#3d7fd6',
  '#d69a2f',
  '#8e5bd0',
  '#2fa8ae',
  '#c94f96',
  '#6f9b34',
] as const

export const colorForIndex = (index: number): string =>
  CIRCUIT_COLORS[index % CIRCUIT_COLORS.length] as string
