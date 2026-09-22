import type { GeometryContext, NodeDefinition, WallNode } from '@pascal-app/core'
import { DEFAULT_LAYOUT, DEFAULT_PROJECT, DEFAULT_THERMAL } from '../calc'
import { connectionGeometry, manifoldGeometry, pipeGeometry } from './geometry'
import { keepOutHandles, keepOutGeometry } from './keepout'
import { DEFAULT_MOUNT, MANIFOLD_MOUNTS } from './models'
import { circuitParametrics } from './parametrics'
import {
  CIRCUIT_KIND,
  CONNECTION_KIND,
  CONNECTION_ROUTINGS,
  ConnectionNode,
  DEFAULT_KEEPOUT_HEIGHT,
  DEFAULT_KEEPOUT_WIDTH,
  DEFAULT_MOUNT_HEIGHT,
  DEFAULT_SKIRTING_HEIGHT,
  DEFAULT_WALL_OFFSET,
  HeatingCircuitNode,
  KEEPOUT_KIND,
  KEEPOUT_REASONS,
  KeepOutNode,
  MANIFOLD_KIND,
  MIN_KEEPOUT_SIZE,
  ManifoldNode,
} from './schema'

type CircuitDefinition = NodeDefinition<typeof HeatingCircuitNode> & Record<string, unknown>
type ManifoldDefinition = NodeDefinition<typeof ManifoldNode> & Record<string, unknown>
type ConnectionDefinition = NodeDefinition<typeof ConnectionNode> & Record<string, unknown>
type KeepOutDefinition = NodeDefinition<typeof KeepOutNode> & Record<string, unknown>

/**
 * The heating-circuit node.
 *
 * Rendering goes through `def.geometry`, the framework's pure-builder path: the
 * host's `<GeometrySystem>` calls it on every dirty mark and swaps the result
 * into the node's group, so there is no renderer of ours to write. Note the
 * deliberate absence of `geometryKey` — the pipe route depends on the parent
 * wall and its openings, not on this node's fields alone, and a cache key over
 * the node would wrongly skip rebuilds when the wall changes.
 *
 * The circuit is not movable or rotatable: it is defined by the wall it sits
 * on, and dragging it away from that wall would only ever be a mistake.
 */
export const circuitDefinition: CircuitDefinition = {
  kind: CIRCUIT_KIND,
  schemaVersion: 1,
  schema: HeatingCircuitNode,
  category: 'analysis',
  surfaceRole: 'wall',

  defaults: () => ({
    object: 'node',
    parentId: null,
    visible: true,
    metadata: {},
    position: [0, 0, 0],
    edgeMargin: DEFAULT_LAYOUT.edgeMargin,
    spacing: DEFAULT_LAYOUT.spacing,
    pattern: DEFAULT_LAYOUT.pattern,
    runDirection: DEFAULT_LAYOUT.runDirection,
    connectionCorner: DEFAULT_LAYOUT.connectionCorner,
    feedFrom: '',
    maxCircuitLength: DEFAULT_LAYOUT.maxCircuitLength,
    connectionLength: DEFAULT_LAYOUT.connectionLength,
    side: 'front',
    wallOffset: DEFAULT_WALL_OFFSET,
    exposure: 'auto',
    color: '#e0523f',
    ...DEFAULT_THERMAL,
  }),

  capabilities: {
    selectable: { hitVolume: 'bbox' },
    deletable: true,
    duplicable: false,
    groupable: false,
    // Only ever on a wall: it *is* that wall, laid as pipe. No `align` — the
    // circuit is not seated on a face, it spans the whole wall, and its
    // geometry is built in the wall's frame rather than placed against it.
    hostable: { parents: ['wall'] },
    /** Placed by pointing at a wall, not dropped as a finished instance. */
    drawTool: true,
  },

  parametrics: circuitParametrics,
  geometry: (node, ctx: GeometryContext) => pipeGeometry(node, ctx),
  // Pick the kind in the library, click the wall face — the same gesture the
  // manifold and the keep-out zone are placed with. No move affordance: a
  // circuit is its wall, and there is nowhere on that wall to move it to.
  tool: () => import('./circuit-tool'),
  system: { module: () => import('./system'), priority: 5 },

  presentation: {
    label: 'Heizkreis',
    description: 'Wandheizung: Mäander aus Aluverbundrohr auf einer Wand.',
    icon: { kind: 'iconify', name: 'lucide:waves' },
    hidden: true,
  },

  mcp: {
    description:
      'A wall-heating circuit: a vertical meander of multilayer composite pipe laid on one wall, with pipe length and EN 1264 style heat output. Child of a wall node.',
  },
}

/**
 * The manifold — one per project, and a thing that hangs on a wall.
 *
 * It is hosted the way the host hosts doors, windows, shelves and mirrors: a
 * child of its wall, positioned in the wall's frame, placed and moved by tools
 * that follow a wall under the pointer. Three declarations do that, and they
 * belong together:
 *
 *   • `hostable.parents: ['wall']` and `surfaceRole: 'wall'` state it,
 *   • `tool` and `affordanceTools.move` are the two gestures that carry it out,
 *   • and `capabilities.movable` is deliberately **absent** — declaring it
 *     would hand moving to the host's generic planar mover, which slides a node
 *     over the floor and would happily take this one off its wall.
 *
 * `mount` picks which of the two units is drawn. It is a setting made after
 * placing, not a second kind of object: both go on a wall, and both are real
 * meshes, so the node needs no dimensions of its own — see `plugin/models`.
 */
export const manifoldDefinition: ManifoldDefinition = {
  kind: MANIFOLD_KIND,
  schemaVersion: 1,
  schema: ManifoldNode,
  category: 'analysis',
  surfaceRole: 'wall',

  defaults: () => ({
    object: 'node',
    parentId: null,
    visible: true,
    metadata: {},
    position: [0, DEFAULT_MOUNT_HEIGHT, 0],
    rotation: [0, 0, 0],
    mount: DEFAULT_MOUNT,
    side: 'front',
    wasteFactor: DEFAULT_PROJECT.wasteFactor,
    routing: 'walls',
    skirtingHeight: DEFAULT_SKIRTING_HEIGHT,
  }),

  capabilities: {
    // No `movable`: moving is the wall gesture below, not a slide over the
    // floor. `isRegistryMovable` picks the kind up through `affordanceTools`.
    rotatable: { axes: ['y'] },
    selectable: { hitVolume: 'bbox' },
    deletable: true,
    duplicable: false,
    /** Only ever on a wall — both mounting types. */
    hostable: { parents: ['wall'], align: 'face' },
    /** Created by its own build tool, not dropped as a finished instance. */
    drawTool: true,
  },

  parametrics: {
    groups: [
      {
        label: 'Verteiler',
        fields: [
          { key: 'mount', kind: 'enum', options: MANIFOLD_MOUNTS, display: 'segmented' },
          { key: 'side', kind: 'enum', options: ['front', 'back'], display: 'segmented' },
          { key: 'wasteFactor', kind: 'number', min: 0, max: 0.5, step: 0.01 },
        ],
      },
      {
        label: 'Anbindungen',
        fields: [
          {
            key: 'routing',
            kind: 'enum',
            options: [...CONNECTION_ROUTINGS],
            display: 'segmented',
          },
          {
            key: 'skirtingHeight',
            kind: 'number',
            unit: 'm',
            min: 0,
            max: 0.5,
            step: 0.01,
            visibleIf: (n) => n.routing === 'walls',
          },
        ],
      },
    ],
  },

  geometry: (node) => manifoldGeometry(node),
  // The drawing is the model and nothing else — where it hangs is the node's
  // transform, which moves the group rather than rebuilding its contents.
  geometryKey: (node) => node.mount,
  tool: () => import('./wall-tool'),
  affordanceTools: { move: () => import('./manifold-move-tool') },
  // Placing the manifold is what brings the connection pipes into being; the
  // same system keeps the floor cabinet on the floor. See `manifold-system`.
  system: { module: () => import('./manifold-system'), priority: 6 },

  presentation: {
    label: 'Heizkreisverteiler',
    description: 'Heizkreisverteiler an einer Wand — Wand- oder Bodenmontage.',
    icon: { kind: 'iconify', name: 'lucide:layout-grid' },
    hidden: true,
  },
}

/**
 * The connection pipe that feeds one circuit — from the manifold, or from the
 * circuit before it in a series.
 *
 * Derived, not drawn: `connection-system` creates one per circuit as soon as a
 * manifold exists and removes it again when either end goes away. That is why
 * it is neither movable nor deletable on its own — the way to get rid of it is
 * to get rid of the circuit or the manifold. Like the circuit it declares no
 * `geometryKey`: the route depends on two other nodes, and a key over this one
 * would skip the rebuild when either of them moves.
 */
export const connectionDefinition: ConnectionDefinition = {
  kind: CONNECTION_KIND,
  schemaVersion: 1,
  schema: ConnectionNode,
  category: 'analysis',

  defaults: () => ({
    object: 'node',
    parentId: null,
    visible: true,
    metadata: {},
    position: [0, 0, 0],
    circuitId: '',
    manifoldId: '',
    chain: [],
    returns: true,
    outlet: 0,
    flowLane: 0,
    returnLane: 1,
  }),

  capabilities: {
    // Hit the tube itself, not its box: a run crossing a room diagonally has a
    // bounding box the size of the room, and it would swallow every click
    // meant for what is behind it.
    selectable: { hitVolume: 'mesh' },
    deletable: false,
    duplicable: false,
    groupable: false,
  },

  geometry: (node, ctx: GeometryContext) => connectionGeometry(node, ctx),

  presentation: {
    label: 'Anbindung',
    description: 'Vor- und Rücklauf vom Heizkreis zum Verteiler, an den Wänden entlang.',
    icon: { kind: 'iconify', name: 'lucide:git-merge' },
    hidden: true,
  },

  mcp: {
    description:
      'The connection pipes (Vorlauf / Rücklauf) feeding one wall-heating circuit, laid along the walls at skirting height — from the manifold, or from the previous circuit when circuits are laid in series. Created automatically.',
  },
}

/**
 * A keep-out zone — a rectangle of wall the pipe must go round.
 *
 * A node rather than a field on the circuit, and everything below follows from
 * that one decision. It is a *thing on the wall*, so it is placed by pointing
 * at a wall, resized by dragging its edges, selected, duplicated and deleted
 * like anything else — and because it belongs to the wall rather than to one
 * circuit, every circuit on that wall avoids it without being told, and
 * re-splitting a wall into strips cannot lose it.
 *
 * Placement and moving mirror the manifold exactly (`tool` + `affordanceTools`
 * with no `capabilities.movable`, so the host's floor-sliding mover keeps its
 * hands off), and `handles` is what a window uses: four edge arrows, each
 * anchored on the opposite edge. Nothing about a zone is edited in the plugin
 * panel — `parametrics` puts its size and its reason in the host's own
 * inspector and floating menu, where every other object's settings live.
 */
export const keepOutDefinition: KeepOutDefinition = {
  kind: KEEPOUT_KIND,
  schemaVersion: 1,
  schema: KeepOutNode,
  category: 'analysis',
  surfaceRole: 'wall',

  defaults: () => ({
    object: 'node',
    parentId: null,
    visible: true,
    metadata: {},
    position: [0, 0, 0],
    width: DEFAULT_KEEPOUT_WIDTH,
    height: DEFAULT_KEEPOUT_HEIGHT,
    reason: 'other',
  }),

  capabilities: {
    // No `movable`: moving is the wall gesture, not a slide over the floor.
    // `isRegistryMovable` picks the kind up through `affordanceTools`.
    selectable: { hitVolume: 'bbox' },
    deletable: true,
    // Worth duplicating — a row of identical cupboards is a row of identical
    // zones, and the copy lands on the same wall ready to be dragged along it.
    duplicable: true,
    groupable: false,
    /** Only ever on a wall: it describes a piece of one. */
    hostable: { parents: ['wall'], align: 'face' },
    /** Created by its own build tool, not dropped as a finished instance. */
    drawTool: true,
  },

  parametrics: {
    groups: [
      {
        label: 'Sperrzone',
        fields: [
          { key: 'width', kind: 'number', unit: 'm', min: MIN_KEEPOUT_SIZE, max: 20, step: 0.05 },
          { key: 'height', kind: 'number', unit: 'm', min: MIN_KEEPOUT_SIZE, max: 10, step: 0.05 },
          { key: 'reason', kind: 'enum', options: [...KEEPOUT_REASONS] },
        ],
      },
    ],
  },

  // The panel is its own size and nothing else, so the wall's thickness is all
  // the context it needs — and that arrives as `ctx.parent`. Note the
  // deliberate absence of `geometryKey`: the panel stands off the wall by half
  // its thickness, which is a property of the *parent*, and a key over this
  // node alone would skip the rebuild when the wall is thickened or the zone
  // moves to a wall of another thickness. Same reasoning as the circuit's.
  geometry: (node, ctx: GeometryContext) =>
    keepOutGeometry(node, (ctx.parent as unknown as WallNode | null) ?? null),
  handles: keepOutHandles,
  tool: () => import('./keepout-tool'),
  affordanceTools: { move: () => import('./keepout-move-tool') },
  // Carries zones saved under the old schema over, and holds every zone inside
  // the wall it describes — see `keepout-system`.
  system: { module: () => import('./keepout-system'), priority: 4 },

  presentation: {
    label: 'Sperrzone',
    description: 'Fläche auf einer Wand, die von Heizrohr frei bleibt.',
    icon: { kind: 'iconify', name: 'lucide:square-dashed' },
    hidden: true,
  },

  mcp: {
    description:
      'A keep-out zone on a wall: a rectangle of wall surface that wall-heating pipe must avoid — behind a fitted cupboard, a sanitary fixture or a run of conduit. Child of a wall node, and respected by every heating circuit on that wall.',
  },
}
