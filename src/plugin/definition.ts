import type { GeometryContext, NodeDefinition } from '@pascal-app/core'
import { DEFAULT_LAYOUT, DEFAULT_PROJECT, DEFAULT_THERMAL } from '../calc'
import { manifoldGeometry, pipeGeometry } from './geometry'
import { circuitParametrics } from './parametrics'
import { CIRCUIT_KIND, HeatingCircuitNode, MANIFOLD_KIND, ManifoldNode } from './schema'

type CircuitDefinition = NodeDefinition<typeof HeatingCircuitNode> & Record<string, unknown>
type ManifoldDefinition = NodeDefinition<typeof ManifoldNode> & Record<string, unknown>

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
    stripIndex: 0,
    stripCount: 1,
    edgeMargin: DEFAULT_LAYOUT.edgeMargin,
    spacing: DEFAULT_LAYOUT.spacing,
    maxCircuitLength: DEFAULT_LAYOUT.maxCircuitLength,
    connectionLength: DEFAULT_LAYOUT.connectionLength,
    keepOut: [],
    side: 'front',
    exposure: 'auto',
    color: '#e0523f',
    ...DEFAULT_THERMAL,
  }),

  capabilities: {
    selectable: { hitVolume: 'bbox' },
    deletable: true,
    duplicable: false,
    groupable: false,
  },

  parametrics: circuitParametrics,
  geometry: (node, ctx: GeometryContext) => pipeGeometry(node, ctx),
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

/** The manifold marker — one per project, positioned in the scene. */
export const manifoldDefinition: ManifoldDefinition = {
  kind: MANIFOLD_KIND,
  schemaVersion: 1,
  schema: ManifoldNode,
  category: 'analysis',

  defaults: () => ({
    object: 'node',
    parentId: null,
    visible: true,
    metadata: {},
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    size: [0.6, 0.7, 0.12],
    wasteFactor: DEFAULT_PROJECT.wasteFactor,
  }),

  capabilities: {
    movable: { axes: ['x', 'z'], gridSnap: true },
    rotatable: { axes: ['y'] },
    selectable: { hitVolume: 'bbox' },
    deletable: true,
    duplicable: false,
  },

  parametrics: {
    groups: [
      {
        label: 'Verteiler',
        fields: [
          { key: 'position', kind: 'vec3' },
          { key: 'wasteFactor', kind: 'number', min: 0, max: 0.5, step: 0.01 },
        ],
      },
    ],
  },

  geometry: (node) => manifoldGeometry(node),
  geometryKey: (node) => node.size.join(':'),

  presentation: {
    label: 'Heizkreisverteiler',
    description: 'Position des Heizkreisverteilers im Projekt.',
    icon: { kind: 'iconify', name: 'lucide:layout-grid' },
    hidden: true,
  },
}
