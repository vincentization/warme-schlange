'use client'

import { type AnyNode, type AnyNodeId, type SlabNode, useScene, type WallNode } from '@pascal-app/core'
import { ActionButton, PanelSection, useViewer } from '@pascal-app/editor'
import { useMemo } from 'react'
import { polygonArea, suggestStripCount } from '../calc'
import { circuitFace } from './facing'
import { ObjectLibrary } from './library'
import {
  type CircuitRow,
  findCircuits,
  findFloorCircuits,
  projectWarnings,
  summarizeProject,
} from './project'
import { colorForIndex, FloorCircuitNode, HeatingCircuitNode } from './schema'
import {
  findSlab,
  floorCircuitLabel,
  levelChildren,
  slabAnchor,
  slabOutline,
  toFloorLayoutParams,
  toFloorThermalParams,
  toRoomInput,
} from './slab-adapter'
import { wallLength } from './wall-adapter'

/** Select a single node in the scene. */
const select = (id: string) => useViewer.getState().setSelection({ selectedIds: [id] })

const m = (value: number) => `${value.toFixed(1)} m`
const m2 = (value: number) => `${value.toFixed(2)} m²`
const w = (value: number) => `${Math.round(value)} W`

/**
 * The Wandheizung panel.
 *
 * Two jobs the right-hand inspector cannot do: turning a selected wall or floor
 * into circuits, and showing the project roll-up. Per-circuit tuning stays in
 * the inspector, which the node's `parametrics` already generates.
 */
export default function WandheizungPanel() {
  const nodes = useScene((s) => s.nodes)
  const selectedIds = useViewer((s) => s.selection.selectedIds)

  const summary = useMemo(() => summarizeProject(nodes), [nodes])
  const warnings = useMemo(() => projectWarnings(summary), [summary])

  // The selected wall, if exactly one wall is selected.
  const selectedWall = useMemo(() => {
    const walls = selectedIds
      .map((id) => nodes[id as AnyNodeId])
      .filter((node): node is AnyNode => node?.type === 'wall')
    return walls.length === 1 ? (walls[0] as unknown as WallNode) : null
  }, [selectedIds, nodes])

  // The selected slab, if exactly one slab is selected.
  const selectedSlab = useMemo(() => {
    const slabs = selectedIds
      .map((id) => nodes[id as AnyNodeId])
      .filter((node): node is AnyNode => node?.type === 'slab')
    return slabs.length === 1 ? (slabs[0] as unknown as SlabNode) : null
  }, [selectedIds, nodes])

  const circuitsOnSelectedWall = useMemo(
    () =>
      selectedWall
        ? findCircuits(nodes).filter((circuit) => circuit.parentId === selectedWall.id)
        : [],
    [selectedWall, nodes],
  )

  return (
    <div className="flex flex-col gap-4 p-4 text-sidebar-foreground">
      <header className="flex items-center justify-between">
        <h2 className="font-semibold text-base">Wandheizung</h2>
        <span className="rounded-full bg-sidebar-accent px-2 py-0.5 text-sidebar-foreground/70 text-xs">
          {summary.plan.circuitCount} Kreise
        </span>
      </header>

      <ObjectLibrary nodes={nodes} />
      <WallSection
        circuitCount={circuitsOnSelectedWall.length}
        nodes={nodes}
        wall={selectedWall}
      />
      <FloorSection nodes={nodes} slab={selectedSlab} />
      <ResultsTable rows={summary.rows} />
      <Totals summary={summary} />
      {warnings.length > 0 && <Warnings messages={warnings.map((x) => x.message)} />}
    </div>
  )
}

/** Create / remove the circuits on the wall the user has selected. */
function WallSection({
  wall,
  circuitCount,
  nodes,
}: {
  wall: WallNode | null
  circuitCount: number
  nodes: Record<AnyNodeId, AnyNode>
}) {
  if (!wall) {
    return (
      <PanelSection title="Wand">
        <p className="px-3 py-2 text-sidebar-foreground/50 text-xs leading-relaxed">
          Eine Wand in der Szene auswählen, um einen Heizkreis darauf anzulegen.
        </p>
      </PanelSection>
    )
  }

  const clear = () => {
    const deleteNodes = useScene.getState().deleteNodes
    deleteNodes(
      findCircuits(nodes)
        .filter((circuit) => circuit.parentId === wall.id)
        .map((circuit) => circuit.id as AnyNodeId),
    )
  }

  return (
    <PanelSection title="Wand">
      <div className="flex flex-col gap-2 px-3 py-2">
        <div className="flex items-center justify-between text-xs">
          <span className="text-sidebar-foreground/60">{wall.name ?? wall.id}</span>
          <span className="text-sidebar-foreground/60">{m(wallLength(wall))}</span>
        </div>
        <div className="flex gap-2">
          {circuitCount === 0 && (
            <ActionButton label="Kreis anlegen" onClick={() => layCircuit(wall, nodes)} />
          )}
          {circuitCount > 1 && (
            <ActionButton label="Zusammenfassen" onClick={() => mergeCircuits(wall, nodes)} />
          )}
          {circuitCount > 0 && <ActionButton label="Entfernen" onClick={clear} />}
        </div>
        <p className="text-[11px] text-sidebar-foreground/50 leading-relaxed">
          Eine Wand ist ein Heizkreis. Der Rohrverlauf folgt der Wand, ihren Öffnungen und
          Sperrzonen von selbst; Verlegeart, Laufrichtung und Anschlussecke lassen sich danach
          jederzeit im Inspektor ändern.
        </p>
      </div>
    </PanelSection>
  )
}

/**
 * Put a circuit on a wall that has none.
 *
 * Settings come from the most recently laid circuit in the project, so a second
 * wall starts out the way the first one was tuned; the colour is the next one
 * along, one per wall. The face is not taken over: it goes inside the room, and
 * where that does not decide it, towards the camera — see `facing.circuitFace`.
 */
function layCircuit(wall: WallNode, nodes: Record<AnyNodeId, AnyNode>) {
  const circuits = findCircuits(nodes)
  const template = circuits[circuits.length - 1] ?? (HeatingCircuitNode.parse({}) as HeatingCircuitNode)
  const node = HeatingCircuitNode.parse({
    ...template,
    id: undefined,
    parentId: wall.id,
    side: circuitFace(wall, nodes),
    color: colorForIndex(hostCount(nodes)),
  })
  useScene.getState().createNode(node as unknown as AnyNode, wall.id as AnyNodeId)
}

/**
 * How many things are heated so far — walls with a circuit, and floor circuits
 * — which is where the next colour is taken from.
 */
function hostCount(nodes: Record<AnyNodeId, AnyNode>): number {
  const walls = new Set(findCircuits(nodes).map((circuit) => circuit.parentId))
  return walls.size + findFloorCircuits(nodes).length
}

/** The floor circuits that heat `slab`, in the order of their parts. */
function circuitsOnSlab(slab: SlabNode, nodes: Record<AnyNodeId, AnyNode>): FloorCircuitNode[] {
  const resolve = (id: AnyNodeId) => nodes[id]
  return findFloorCircuits(nodes)
    .filter((circuit) => findSlab(circuit, resolve)?.id === slab.id)
    .sort((a, b) => a.stripIndex - b.stripIndex)
}

/** Create / re-split / remove the floor circuits of the slab the user has selected. */
function FloorSection({
  slab,
  nodes,
}: {
  slab: SlabNode | null
  nodes: Record<AnyNodeId, AnyNode>
}) {
  if (!slab) {
    return (
      <PanelSection title="Boden">
        <p className="px-3 py-2 text-sidebar-foreground/50 text-xs leading-relaxed">
          Einen Boden in der Szene auswählen, um ihn mit Fußbodenheizung zu belegen.
        </p>
      </PanelSection>
    )
  }
  return <SlabCircuits nodes={nodes} slab={slab} />
}

function SlabCircuits({ slab, nodes }: { slab: SlabNode; nodes: Record<AnyNodeId, AnyNode> }) {
  const onSlab = circuitsOnSlab(slab, nodes)
  const area = polygonArea(slabOutline(slab))
  const name = floorCircuitLabel(
    { parentId: slab.parentId, stripIndex: 0, stripCount: 1 },
    slab,
    (id) => nodes[id],
  )

  const clear = () =>
    useScene.getState().deleteNodes(onSlab.map((circuit) => circuit.id as AnyNodeId))

  return (
    <PanelSection title="Boden">
      <div className="flex flex-col gap-2 px-3 py-2">
        <div className="flex items-center justify-between text-xs">
          <span className="text-sidebar-foreground/60">{name}</span>
          <span className="text-sidebar-foreground/60">{m2(area)}</span>
        </div>
        <div className="flex gap-2">
          {onSlab.length === 0 ? (
            <ActionButton label="Kreise anlegen" onClick={() => layFloorCircuits(slab, nodes)} />
          ) : (
            <ActionButton label="Neu aufteilen" onClick={() => layFloorCircuits(slab, nodes)} />
          )}
          {onSlab.length > 0 && <ActionButton label="Entfernen" onClick={clear} />}
        </div>
        <p className="text-[11px] text-sidebar-foreground/50 leading-relaxed">
          {onSlab.length > 0
            ? `${onSlab.length} ${onSlab.length === 1 ? 'Kreis' : 'Kreise'}. `
            : ''}
          Der Raum wird in so viele Kreise geteilt, dass keiner über seine maximale Länge kommt.
          Verlegeart, Winkel und Anschlussecke im Inspektor ändern, dann „Neu aufteilen“.
        </p>
      </div>
    </PanelSection>
  )
}

/**
 * Lay the floor of a room as circuits: as many as it takes for none to run
 * past its maximum length.
 *
 * Settings come from the room's own first circuit when it has some — so
 * „Neu aufteilen" keeps what was tuned — or else from the most recently laid
 * floor circuit in the project. The old circuits go in the same write the new
 * ones arrive in, so the room is never shown half-laid and one undo takes the
 * whole thing back.
 */
function layFloorCircuits(slab: SlabNode, nodes: Record<AnyNodeId, AnyNode>) {
  if (!slab.parentId) return
  const resolve = (id: AnyNodeId) => nodes[id]
  const existing = circuitsOnSlab(slab, nodes)
  const everyFloor = findFloorCircuits(nodes)
  const template =
    existing[0] ??
    everyFloor[everyFloor.length - 1] ??
    (FloorCircuitNode.parse({}) as FloorCircuitNode)

  const whole = { ...template, stripIndex: 0, stripCount: 1 }
  const room = toRoomInput(whole, slab, levelChildren(resolve, slab.parentId))
  const count = suggestStripCount(room, toFloorLayoutParams(whole), toFloorThermalParams(whole))
  const firstColor = hostCount(nodes) - existing.length

  const create = Array.from({ length: count }, (_, index) => {
    // A re-split keeps each part's colour where it can.
    const color = existing[index]?.color ?? colorForIndex(firstColor + index)
    const node = FloorCircuitNode.parse({
      ...template,
      id: undefined,
      parentId: slab.parentId,
      slabId: slab.id,
      anchor: slabAnchor(slab),
      stripIndex: index,
      stripCount: count,
      color,
    })
    return { node: node as unknown as AnyNode, parentId: slab.parentId as AnyNodeId }
  })

  useScene.getState().applyNodeChanges({
    create,
    delete: existing.map((circuit) => circuit.id as AnyNodeId),
  })
}

/**
 * Reduce a wall to the one circuit it is laid as.
 *
 * Plans from before one circuit per wall can carry several. The first keeps its
 * settings, its colour and its connection to the manifold — it is the one that
 * is already drawn — and the rest go.
 */
function mergeCircuits(wall: WallNode, nodes: Record<AnyNodeId, AnyNode>) {
  const onWall = new Set(
    findCircuits(nodes)
      .filter((circuit) => circuit.parentId === wall.id)
      .map((circuit) => circuit.id as string),
  )
  // The same order `resolveCircuit` picks the laid one by: the wall's children.
  const ordered = (wall.children ?? []).filter((id) => onWall.has(id as string))
  const keep = ordered[0] ?? [...onWall][0]
  useScene
    .getState()
    .deleteNodes([...onWall].filter((id) => id !== keep).map((id) => id as AnyNodeId))
}

/** One row per circuit: wall, area, pipe length, output. */
function ResultsTable({ rows }: { rows: CircuitRow[] }) {
  if (rows.length === 0) {
    return (
      <PanelSection title="Kreise">
        <p className="px-3 py-2 text-sidebar-foreground/50 text-xs">Noch keine Kreise angelegt.</p>
      </PanelSection>
    )
  }

  return (
    <PanelSection title="Kreise">
      <div className="overflow-x-auto px-1 pb-2">
        <table className="w-full text-[11px] tabular-nums">
          <thead className="text-sidebar-foreground/45">
            <tr className="text-left">
              <th className="px-2 py-1 font-medium">Kreis</th>
              <th className="px-2 py-1 text-right font-medium">Fläche</th>
              <th className="px-2 py-1 text-right font-medium">Rohr</th>
              <th className="px-2 py-1 text-right font-medium">Leistung</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                className="cursor-pointer border-sidebar-border/30 border-t hover:bg-sidebar-accent/40"
                key={row.nodeId}
                onClick={() => select(row.nodeId)}
              >
                <td className="px-2 py-1">
                  <span className="flex items-center gap-1.5">
                    <span
                      className="inline-block h-2 w-2 shrink-0 rounded-full"
                      style={{ background: row.color }}
                    />
                    <span className="truncate" title={row.kind === 'floor' ? 'Fußboden' : 'Wand'}>
                      {row.hostName}
                    </span>
                    {row.fedBy && (
                      <span
                        className="shrink-0 text-sidebar-foreground/45"
                        title={`In Reihe nach ${row.fedBy}`}
                      >
                        ← {row.fedBy}
                      </span>
                    )}
                  </span>
                </td>
                <td className="px-2 py-1 text-right">{m2(row.area)}</td>
                <td className="px-2 py-1 text-right">{m(row.pipeLength)}</td>
                <td className="px-2 py-1 text-right">{w(row.power)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </PanelSection>
  )
}

/** Project roll-up: the numbers you order and size the pump from. */
function Totals({ summary }: { summary: ReturnType<typeof summarizeProject> }) {
  const { plan, wasteFactor } = summary
  if (plan.circuitCount === 0) return null

  const entries: Array<[string, string]> = [
    ['Fläche', m2(plan.area)],
    ['Rohr verlegt', m(plan.pipeLength)],
    ...(summary.connectionLength > 0
      ? ([['Anbindung Vor-/Rücklauf', m(summary.connectionLength)]] as Array<[string, string]>)
      : []),
    [`Rohr gesamt inkl. ${(wasteFactor * 100).toFixed(0)} % Verschnitt`, m(summary.totalPipeLength)],
    ['Leistung', w(plan.power)],
  ]

  return (
    <PanelSection title="Projekt">
      <dl className="flex flex-col gap-1 px-3 py-2 text-xs">
        {entries.map(([label, value]) => (
          <div className="flex items-center justify-between" key={label}>
            <dt className="text-sidebar-foreground/55">{label}</dt>
            <dd className="tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </PanelSection>
  )
}

function Warnings({ messages }: { messages: string[] }) {
  return (
    <PanelSection title={`Hinweise (${messages.length})`}>
      <ul className="flex flex-col gap-1.5 px-3 py-2">
        {messages.map((message) => (
          <li className="flex gap-1.5 text-[11px] leading-relaxed text-amber-400/90" key={message}>
            <span aria-hidden>▲</span>
            <span>{message}</span>
          </li>
        ))}
      </ul>
    </PanelSection>
  )
}
