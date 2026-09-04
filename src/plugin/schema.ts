import { BaseNode, nodeType, objectId } from '@pascal-app/core'
import { z } from 'zod'
import { DEFAULT_LAYOUT, DEFAULT_PROJECT, DEFAULT_THERMAL } from '../calc'

/**
 * A manual keep-out rectangle in wall-local coordinates (metres): `u` along the
 * wall from its start, `v` up from the floor. Same frame as the openings the
 * wall already carries.
 */
export const KeepOutZone = z.object({
  u0: z.number(),
  v0: z.number(),
  u1: z.number(),
  v1: z.number(),
})
export type KeepOutZone = z.infer<typeof KeepOutZone>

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
 * One heating circuit on one wall.
 *
 * The node is a child of the wall it heats, so it inherits the wall's local
 * frame for free — the same frame doors and windows are positioned in. A wall
 * carrying more than one circuit has one of these per strip, each knowing its
 * own `stripIndex` out of `stripCount`, which is what keeps every circuit able
 * to re-lay itself from the wall alone.
 */
export const HeatingCircuitNode = BaseNode.extend({
  id: objectId('heatingcircuit'),
  type: nodeType('wandheizung:heatingCircuit'),
  /** Always the wall origin — the pipe geometry carries its own coordinates. */
  position: z.tuple([z.number(), z.number(), z.number()]).default([0, 0, 0]),

  // --- Which slice of the wall this circuit covers -------------------------
  /**
   * 0-based index of this circuit's strip. Strips run across the pipe runs —
   * columns for a vertical layout, bands for a horizontal one — and are counted
   * from the connection corner, so circuit 0 is the one nearest the manifold.
   */
  stripIndex: z.number().int().min(0).default(0),
  /** How many strips the wall is divided into. */
  stripCount: z.number().int().min(1).default(1),

  // --- Layout --------------------------------------------------------------
  /** Clear distance from wall edges and openings, m. */
  edgeMargin: z.number().min(0).default(DEFAULT_LAYOUT.edgeMargin),
  /** Centre-to-centre spacing of the vertical runs, m. */
  spacing: z.number().positive().default(DEFAULT_LAYOUT.spacing),
  /** Mäander (with a return lane) or Schnecke (bifilar). */
  pattern: PipePattern.default(DEFAULT_LAYOUT.pattern),
  /** Whether the runs go up the wall or along it. */
  runDirection: RunDirection.default(DEFAULT_LAYOUT.runDirection),
  /** The corner Vorlauf and Rücklauf both come out at. */
  connectionCorner: ConnectionCorner.default(DEFAULT_LAYOUT.connectionCorner),
  /** Maximum pipe length per circuit, m. */
  maxCircuitLength: z.number().positive().default(DEFAULT_LAYOUT.maxCircuitLength),
  /** One-way run to the manifold, m. Counts twice (flow + return). */
  connectionLength: z.number().min(0).default(DEFAULT_LAYOUT.connectionLength),
  /** Manual keep-out rectangles, wall-local metres. */
  keepOut: z.array(KeepOutZone).default([]),
  /** Which face of the wall the pipe sits on. */
  side: z.enum(['front', 'back']).default('front'),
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
 * The heating manifold (Heizkreisverteiler) — one per project.
 *
 * Plugin API v1 has no project-level store, so the manifold position lives in a
 * node like everything else that has to survive a save. It is a marker: the
 * connection length of each circuit is entered by hand, per the planning
 * convention of measuring the actual pipe route rather than a straight line.
 */
export const ManifoldNode = BaseNode.extend({
  id: objectId('heatingmanifold'),
  type: nodeType('wandheizung:manifold'),
  position: z.tuple([z.number(), z.number(), z.number()]).default([0, 0, 0]),
  rotation: z.tuple([z.number(), z.number(), z.number()]).default([0, 0, 0]),
  /** Cabinet width / height / depth in m, for the marker box. */
  size: z.tuple([z.number(), z.number(), z.number()]).default([0.6, 0.7, 0.12]),
  /**
   * Waste allowance on the project's total pipe length, as a fraction. Lives
   * here because the manifold is the one node that is per-project, and plugin
   * API v1 gives a plugin nowhere else to persist project-wide settings.
   */
  wasteFactor: z.number().min(0).max(1).default(DEFAULT_PROJECT.wasteFactor),
})

export type ManifoldNode = z.infer<typeof ManifoldNode>

export const CIRCUIT_KIND = 'wandheizung:heatingCircuit'
export const MANIFOLD_KIND = 'wandheizung:manifold'

/**
 * Circuit colours, handed out by strip index. Distinct hues at similar
 * lightness so several circuits on one wall stay tellable apart.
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
