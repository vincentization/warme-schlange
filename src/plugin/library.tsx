'use client'

import type { AnyNode, AnyNodeId } from '@pascal-app/core'
import { PanelSection, useEditor } from '@pascal-app/editor'
import type { ReactNode } from 'react'
import { findManifold } from './project'
import {
  CIRCUIT_KIND,
  FLOOR_CIRCUIT_KIND,
  FLOOR_KEEPOUT_KIND,
  KEEPOUT_KIND,
  MANIFOLD_KIND,
} from './schema'

/**
 * The library: the objects this plugin can put into a scene.
 *
 * A tile grid rather than a row of buttons, because that is what placing an
 * object looks like everywhere else in the editor — the host's own item
 * catalog and the other plugins' palettes all show a picture, a name, and a
 * ring around the one that is armed. One entry so far; a wall-heating job has
 * more hardware in it than the manifold, and the grid is what the next ones
 * will drop into.
 *
 * Nothing about a *placed* object is edited here. Mounting type, wall side and
 * the waste allowance are fields on the node, so the host's inspector and
 * floating menu already show them; repeating them would give one value two
 * homes and two ways to disagree.
 */
type LibraryEntry = {
  /** The node kind — also its tool id, which is how the host mounts `def.tool`. */
  kind: string
  label: string
  hint: string
  /** What to do next while the tool is armed. */
  armedHint: string
  icon: ReactNode
  /** Why it cannot be placed right now, if it cannot. */
  blocked: (nodes: Record<AnyNodeId, AnyNode>) => string | null
}

/**
 * The wall circuit: a meander on a piece of wall, with the two ends leaving at
 * the connection corner — the shape the tool actually lays.
 */
function CircuitIcon() {
  return (
    <svg
      aria-hidden
      className="h-full w-full"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.4}
      viewBox="0 0 48 48"
    >
      <title>Heizkreis Wand</title>
      {/* The wall the circuit lies on. */}
      <rect height="30" rx="1.5" opacity="0.35" width="36" x="6" y="9" />
      {/* The meander: up, over, down, over — and out at the bottom left. */}
      <path d="M12 35V15h6v20h6V15h6v20h6V15" />
      <path d="M12 35v4M42 15v-4" opacity="0.55" />
    </svg>
  )
}

/**
 * The floor circuit: a spiral on a floor seen in perspective — the same floor
 * the keep-out tile draws, so the pair reads as one place.
 */
function FloorCircuitIcon() {
  return (
    <svg
      aria-hidden
      className="h-full w-full"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.4}
      viewBox="0 0 48 48"
    >
      <title>Heizkreis Boden</title>
      {/* The floor, in perspective. */}
      <path d="M4 38l8-24h24l8 24z" opacity="0.35" />
      {/* Concentric runs, narrowing towards the back the way the floor does. */}
      <path d="M10 35h28M14 29h20M18 23h12" />
      <path d="M38 35l-2-6M34 29l-2-6M10 35l1.5-4.5" opacity="0.8" />
    </svg>
  )
}

/**
 * The manifold, drawn the way it hangs: the two bars, the circuit stubs coming
 * off them, and the pair of mains arriving from below. A local drawing rather
 * than a bitmap — the plugin ships no asset pipeline, and at tile size a line
 * drawing reads better than a render of a small white box anyway.
 */
function ManifoldIcon() {
  return (
    <svg
      aria-hidden
      className="h-full w-full"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth={1.4}
      viewBox="0 0 48 48"
    >
      <title>Heizkreisverteiler</title>
      {/* The two bars — Vorlauf above, Rücklauf below. */}
      <path d="M9 19h30M9 27h30" />
      {/* Circuit stubs, one pair per heating circuit. */}
      <path d="M15 19v-6M23 19v-6M31 19v-6M15 27v6M23 27v6M31 27v6" opacity="0.55" />
      {/* The mains coming in at the end. */}
      <path d="M9 19v10" opacity="0.55" />
      <path d="M39 19v10" opacity="0.55" />
    </svg>
  )
}

/**
 * The keep-out zone: a dashed rectangle with pipe runs breaking around it,
 * which is exactly what it does to a meander.
 */
function KeepOutIcon() {
  return (
    <svg
      aria-hidden
      className="h-full w-full"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth={1.4}
      viewBox="0 0 48 48"
    >
      <title>Sperrzone</title>
      {/* Pipe runs, interrupted where the zone sits. */}
      <path d="M6 14h36M6 22h11M31 22h11M6 30h11M31 30h11M6 38h36" opacity="0.45" />
      {/* The zone itself. */}
      <rect height="16" rx="1.5" strokeDasharray="3 2.5" width="16" x="16" y="18" />
    </svg>
  )
}

/**
 * The floor zone: a dashed rectangle on a floor seen in perspective, with the
 * floor runs stopping short of it.
 */
function FloorKeepOutIcon() {
  return (
    <svg
      aria-hidden
      className="h-full w-full"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth={1.4}
      viewBox="0 0 48 48"
    >
      <title>Boden-Sperrzone</title>
      {/* The floor, in perspective. */}
      <path d="M4 38l8-24h24l8 24z" opacity="0.45" />
      {/* The zone on it. */}
      <path d="M19 22h12l2 10H17z" strokeDasharray="3 2.5" />
    </svg>
  )
}

const LIBRARY: LibraryEntry[] = [
  {
    kind: CIRCUIT_KIND,
    label: 'Heizkreis Wand',
    hint: 'Die Wandfläche anklicken, die geheizt werden soll.',
    armedHint: 'Auf eine Wandfläche klicken. Die angeklickte Seite wird belegt. Esc bricht ab.',
    icon: <CircuitIcon />,
    blocked: () => null,
  },
  {
    kind: FLOOR_CIRCUIT_KIND,
    label: 'Heizkreis Boden',
    hint: 'Den Boden des Raums anklicken, der geheizt werden soll.',
    armedHint: 'Auf den Boden eines Raums klicken. Esc bricht ab.',
    icon: <FloorCircuitIcon />,
    blocked: () => null,
  },
  {
    kind: MANIFOLD_KIND,
    label: 'Heizkreisverteiler',
    hint: 'An eine Wand setzen. Wand- oder Bodenmontage danach im Inspektor.',
    armedHint: 'Auf eine Wand klicken zum Setzen. Esc bricht ab.',
    icon: <ManifoldIcon />,
    blocked: (nodes) => (findManifold(nodes) ? 'Bereits im Projekt' : null),
  },
  {
    kind: KEEPOUT_KIND,
    label: 'Sperrzone',
    hint: 'An eine Wand setzen, dann an den Kanten auf Maß ziehen.',
    armedHint: 'Auf eine Wand klicken zum Setzen. Esc bricht ab.',
    icon: <KeepOutIcon />,
    blocked: () => null,
  },
  {
    kind: FLOOR_KEEPOUT_KIND,
    label: 'Boden-Sperrzone',
    hint: 'Auf den Boden setzen, dann verschieben, drehen und an den Kanten auf Maß ziehen.',
    armedHint: 'Auf den Boden klicken zum Setzen. Esc bricht ab.',
    icon: <FloorKeepOutIcon />,
    blocked: () => null,
  },
]

/**
 * Arm a kind's own build tool — the host's activation sequence for a drawn
 * object, in the host's own order.
 *
 * The order is the whole of it: `setMode` and `setPhase` both reach for the
 * phase's default tool when they run, so the kind has to be set *last* or it
 * is overwritten by the wall tool a moment after being chosen. The two guards
 * keep a click that changes nothing from clearing the selection — the wall the
 * user picked for their circuits stays picked.
 */
function arm(kind: string): void {
  const editor = useEditor.getState()
  // Walls and floors are structure; everything here goes on one of them.
  if (editor.phase !== 'structure') editor.setPhase('structure')
  if (editor.structureLayer !== 'elements') editor.setStructureLayer('elements')
  editor.setCatalogCategory(null)
  editor.setMode('build')
  editor.setTool(kind as Parameters<typeof editor.setTool>[0])
}

/** Give the armed tool up again — the same thing Esc does. */
function disarm(): void {
  const editor = useEditor.getState()
  editor.setTool(null)
  editor.setMode('select')
}

/**
 * The one line under the grid. It says what the next gesture is — which is
 * either "click a wall" or "pick something", and neither of those is a
 * property of a single tile.
 */
function statusLine(tool: string | null, nodes: Record<AnyNodeId, AnyNode>): string {
  const armed = LIBRARY.find((entry) => entry.kind === tool)
  if (armed) return armed.armedHint
  const open = LIBRARY.find((entry) => entry.blocked(nodes) === null)
  return open ? open.hint : 'Alles aus dieser Bibliothek steht schon in der Szene.'
}

export function ObjectLibrary({ nodes }: { nodes: Record<AnyNodeId, AnyNode> }) {
  const tool = useEditor((state) => state.tool)

  return (
    <PanelSection title="Bibliothek">
      <div className="flex flex-col gap-2 px-3 py-2">
        <div className="grid grid-cols-2 gap-2">
          {LIBRARY.map((entry) => {
            const blocked = entry.blocked(nodes)
            const armed = tool === entry.kind
            return (
              <button
                aria-pressed={armed}
                className={`group relative flex flex-col gap-2 rounded-xl border p-2 text-left transition-all ${
                  armed
                    ? 'border-sidebar-ring bg-sidebar-accent shadow-sm'
                    : 'border-sidebar-border hover:border-sidebar-ring/50 hover:bg-sidebar-accent/40'
                } ${blocked ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'}`}
                disabled={blocked !== null}
                key={entry.kind}
                onClick={() => (armed ? disarm() : arm(entry.kind))}
                title={blocked ?? entry.hint}
                type="button"
              >
                <span className="flex aspect-square w-full items-center justify-center rounded-lg bg-sidebar-accent/50 p-3 text-sidebar-foreground/70 ring-1 ring-black/10 transition-transform group-hover:scale-[1.02]">
                  {entry.icon}
                </span>
                <span className="pl-0.5 font-medium text-xs leading-tight">{entry.label}</span>
                {armed && (
                  <span className="absolute top-3 right-3 h-2 w-2 rounded-full bg-sidebar-ring ring-2 ring-sidebar-accent" />
                )}
              </button>
            )
          })}
        </div>
        <p className="text-[11px] text-sidebar-foreground/50 leading-relaxed">
          {statusLine(tool, nodes)}
        </p>
      </div>
    </PanelSection>
  )
}
