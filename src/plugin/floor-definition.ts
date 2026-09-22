import type { GeometryContext, NodeDefinition } from '@pascal-app/core'
import { DEFAULT_FLOOR_LAYOUT, DEFAULT_FLOOR_THERMAL } from '../calc'
import { floorCircuitGeometry, floorKeepOutGeometry } from './floor-geometry'
import { floorKeepOutHandles } from './floor-keepout'
import { floorCircuitParametrics } from './parametrics'
import {
  DEFAULT_FLOOR_KEEPOUT_DEPTH,
  DEFAULT_FLOOR_KEEPOUT_WIDTH,
  FLOOR_CIRCUIT_KIND,
  FLOOR_KEEPOUT_KIND,
  FloorCircuitNode,
  FloorKeepOutNode,
  KEEPOUT_REASONS,
  MIN_KEEPOUT_SIZE,
} from './schema'

type FloorCircuitDefinition = NodeDefinition<typeof FloorCircuitNode> & Record<string, unknown>
type FloorKeepOutDefinition = NodeDefinition<typeof FloorKeepOutNode> & Record<string, unknown>

/**
 * The floor-heating circuit.
 *
 * Built like the wall circuit: drawn through `def.geometry`, no `geometryKey`
 * — the pipe depends on the slab, the walls round it and the floor zones, none
 * of them this node — and a system that marks it dirty when any of those move
 * (see `floor-system`). Not movable: it is defined by the room it lies in.
 */
export const floorCircuitDefinition: FloorCircuitDefinition = {
  kind: FLOOR_CIRCUIT_KIND,
  schemaVersion: 1,
  schema: FloorCircuitNode,
  category: 'analysis',
  surfaceRole: 'floor',

  defaults: () => ({
    object: 'node',
    parentId: null,
    visible: true,
    metadata: {},
    position: [0, 0, 0],
    slabId: '',
    anchor: [0, 0],
    edgeMargin: DEFAULT_FLOOR_LAYOUT.edgeMargin,
    spacing: DEFAULT_FLOOR_LAYOUT.spacing,
    pattern: DEFAULT_FLOOR_LAYOUT.pattern,
    runAngle: 0,
    connectionCorner: DEFAULT_FLOOR_LAYOUT.connectionCorner,
    maxCircuitLength: DEFAULT_FLOOR_LAYOUT.maxCircuitLength,
    feedFrom: '',
    connectionLength: DEFAULT_FLOOR_LAYOUT.connectionLength,
    exposure: 'internal',
    color: '#e0523f',
    ...DEFAULT_FLOOR_THERMAL,
  }),

  capabilities: {
    // The tube, not its box: the box of a floor circuit is the whole room, and
    // it would swallow every click meant for the furniture in it.
    selectable: { hitVolume: 'mesh' },
    deletable: true,
    duplicable: false,
    groupable: false,
    /** Placed by pointing at a room's floor, not dropped as a finished instance. */
    drawTool: true,
  },

  parametrics: floorCircuitParametrics,
  geometry: (node, ctx: GeometryContext) => floorCircuitGeometry(node, ctx),
  // Pick the kind in the library, click the floor of the room — so which room
  // is heated is the room that was clicked. See `floor-circuit-tool`.
  tool: () => import('./floor-circuit-tool'),
  system: { module: () => import('./floor-system'), priority: 5 },

  presentation: {
    label: 'Fußbodenkreis',
    description: 'Fußbodenheizung: Mäander oder Schnecke aus Aluverbundrohr in einem Raum.',
    icon: { kind: 'iconify', name: 'lucide:grid-3x3' },
    hidden: true,
  },

  mcp: {
    description:
      'A floor-heating circuit: multilayer composite pipe laid as a meander or a concentric spiral on one room\'s slab, with pipe length and EN 1264 heat output. Child of a level; names its slab by slabId. One circuit per slab — never split automatically; a circuit past maxCircuitLength is only warned about, and a large room is split by drawing several slabs.',
  },
}

/**
 * A keep-out zone on the floor.
 *
 * Unlike the wall zone this one may simply be slid over the floor and turned:
 * a floor is a plane, and the host's own planar mover and rotation do exactly
 * that. Only placing it needs a tool of ours (one click on the floor), and the
 * edge arrows are the wall zone's, laid flat.
 */
export const floorKeepOutDefinition: FloorKeepOutDefinition = {
  kind: FLOOR_KEEPOUT_KIND,
  schemaVersion: 1,
  schema: FloorKeepOutNode,
  category: 'analysis',
  surfaceRole: 'floor',

  defaults: () => ({
    object: 'node',
    parentId: null,
    visible: true,
    metadata: {},
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    width: DEFAULT_FLOOR_KEEPOUT_WIDTH,
    depth: DEFAULT_FLOOR_KEEPOUT_DEPTH,
    reason: 'furniture',
  }),

  capabilities: {
    movable: { axes: ['x', 'z'], gridSnap: true },
    rotatable: { axes: ['y'], snapAngles: [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4] },
    selectable: { hitVolume: 'bbox' },
    deletable: true,
    duplicable: true,
    groupable: false,
    drawTool: true,
  },

  parametrics: {
    groups: [
      {
        label: 'Sperrzone',
        fields: [
          { key: 'width', kind: 'number', unit: 'm', min: MIN_KEEPOUT_SIZE, max: 20, step: 0.05 },
          { key: 'depth', kind: 'number', unit: 'm', min: MIN_KEEPOUT_SIZE, max: 20, step: 0.05 },
          { key: 'reason', kind: 'enum', options: [...KEEPOUT_REASONS] },
        ],
      },
    ],
  },

  geometry: (node) => floorKeepOutGeometry(node),
  geometryKey: (node) => `${node.width}:${node.depth}`,
  handles: floorKeepOutHandles,
  tool: () => import('./floor-keepout-tool'),

  presentation: {
    label: 'Boden-Sperrzone',
    description: 'Fläche auf dem Boden, die von Fußbodenheizung frei bleibt.',
    icon: { kind: 'iconify', name: 'lucide:square-dashed' },
    hidden: true,
  },

  mcp: {
    description:
      'A keep-out zone on the floor: a rectangle no floor-heating pipe may enter — under a fitted kitchen, a bath tub or a WC. Child of a level, respected by every floor circuit whose room it overlaps.',
  },
}
