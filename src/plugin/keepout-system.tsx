'use client'

import { type AnyNode, type AnyNodeId, useScene, type WallNode } from '@pascal-app/core'
import { useEffect } from 'react'
import type { Rect } from '../calc'
import { seatKeepOut } from './keepout'
import {
  CIRCUIT_KIND,
  KEEPOUT_KIND,
  type KeepOutNode,
  KeepOutNode as KeepOutSchema,
  type KeepOutZone,
} from './schema'

/** Everything the keep-out kind keeps in order, in one mount. */
export default function KeepOutSystem() {
  return (
    <>
      <LegacyZoneMigration />
      <ContainmentSystem />
    </>
  )
}

/** A rect rounded to a tenth of a millimetre — fine enough to tell zones apart. */
const rectKey = (r: Rect) =>
  `${r.u0.toFixed(4)},${r.v0.toFixed(4)},${r.u1.toFixed(4)},${r.v1.toFixed(4)}`

/** The circuit as it was before zones became nodes of their own. */
type LegacyCircuit = { id: string; parentId: string | null; keepOut?: KeepOutZone[] }

/**
 * Carry keep-out zones saved under the old schema over to the new one.
 *
 * Zones used to be an array field on every circuit — and on *every* circuit of a
 * wall, because they belonged to the wall all along and the panel wrote the same
 * array to each of them. Now they are nodes. A scene saved before that change
 * still holds those arrays, and the planner no longer looks at them: without
 * this, opening an old plan would quietly run pipe straight through the spot
 * behind the kitchen units.
 *
 * The host loads a scene without re-parsing it through the node schemas, so the
 * old field is still there to be read even though it is gone from `schema.ts`.
 * That is what makes the conversion possible at all, and it is why this runs
 * once against the loaded scene rather than living in a save-file migration.
 *
 * Duplicates are the thing to get right: the same rectangle sat on every
 * circuit of the wall, so conversion is keyed by rectangle per wall — including
 * against zones that already exist, so re-running this can never multiply them.
 * The legacy field is cleared as part of the same pass, which is what stops it
 * from converting twice.
 */
function LegacyZoneMigration() {
  useEffect(() => {
    const migrate = (nodes: Record<AnyNodeId, AnyNode>) => {
      const scene = useScene.getState()
      // A read-only scene is someone else's; leave it exactly as it loaded.
      if (scene.readOnly) return

      const stale: AnyNodeId[] = []
      /** Rectangles already accounted for on a wall, existing or just made. */
      const seen = new Map<string, Set<string>>()
      const created: Array<{ node: AnyNode; parentId: AnyNodeId }> = []

      const known = (wallId: string): Set<string> => {
        const hit = seen.get(wallId)
        if (hit) return hit
        const wall = nodes[wallId as AnyNodeId] as unknown as WallNode | undefined
        const keys = new Set<string>()
        for (const childId of wall?.children ?? []) {
          const child = nodes[childId as AnyNodeId] as unknown as KeepOutNode | undefined
          if (!child || (child.type as string) !== KEEPOUT_KIND) continue
          keys.add(
            rectKey({
              u0: child.position[0] - child.width / 2,
              v0: child.position[1] - child.height / 2,
              u1: child.position[0] + child.width / 2,
              v1: child.position[1] + child.height / 2,
            }),
          )
        }
        seen.set(wallId, keys)
        return keys
      }

      for (const node of Object.values(nodes)) {
        if ((node.type as string) !== CIRCUIT_KIND) continue
        const circuit = node as unknown as LegacyCircuit
        const zones = circuit.keepOut
        if (!Array.isArray(zones) || zones.length === 0) continue

        stale.push(circuit.id as AnyNodeId)
        const wallId = circuit.parentId
        if (!wallId || !nodes[wallId as AnyNodeId]) continue

        const keys = known(wallId)
        for (const zone of zones) {
          const rect: Rect = {
            u0: Math.min(zone.u0, zone.u1),
            v0: Math.min(zone.v0, zone.v1),
            u1: Math.max(zone.u0, zone.u1),
            v1: Math.max(zone.v0, zone.v1),
          }
          const key = rectKey(rect)
          if (keys.has(key)) continue
          keys.add(key)

          created.push({
            node: KeepOutSchema.parse({
              parentId: wallId,
              position: [(rect.u0 + rect.u1) / 2, (rect.v0 + rect.v1) / 2, 0],
              width: rect.u1 - rect.u0,
              height: rect.v1 - rect.v0,
            }) as unknown as AnyNode,
            parentId: wallId as AnyNodeId,
          })
        }
      }

      if (stale.length === 0) return

      // One write: the new zones appear and the old field goes in the same
      // step, so no render ever sees the wall blocked twice or not at all.
      scene.applyNodeChanges({
        create: created,
        update: stale.map((id) => ({ id, data: { keepOut: undefined } as Partial<AnyNode> })),
      })
    }

    migrate(useScene.getState().nodes)
    return useScene.subscribe((state) => migrate(state.nodes))
  }, [])

  return null
}

/**
 * Keeps every zone inside the wall it describes.
 *
 * The edge handles already clamp while dragging, but they are not the only way
 * a zone changes: the inspector's number fields have no idea which wall it is
 * on, and a wall can be shortened or lowered underneath a zone that was fitted
 * to it. Both leave a rectangle hanging off the end of its wall — which the
 * planner clips harmlessly, but which is then drawn in mid-air and reads as a
 * bug. Re-seating is the same arithmetic the placement gesture uses, so a zone
 * pushed past the end lands flush against it.
 */
function ContainmentSystem() {
  useEffect(() => {
    const evaluate = (nodes: Record<AnyNodeId, AnyNode>) => {
      const scene = useScene.getState()
      if (scene.readOnly) return

      const updates: Array<{ id: AnyNodeId; data: Partial<AnyNode> }> = []

      for (const node of Object.values(nodes)) {
        if ((node.type as string) !== KEEPOUT_KIND) continue
        const zone = node as unknown as KeepOutNode
        if (!zone.parentId) continue
        const wall = nodes[zone.parentId as AnyNodeId] as unknown as WallNode | undefined
        if (!wall || wall.type !== 'wall') continue

        const seat = seatKeepOut(
          wall,
          { along: zone.position[0], height: zone.position[1] },
          { width: zone.width, height: zone.height },
        )
        if (
          seat.width === zone.width &&
          seat.height === zone.height &&
          seat.position[0] === zone.position[0] &&
          seat.position[1] === zone.position[1]
        ) {
          continue
        }

        updates.push({ id: zone.id as AnyNodeId, data: seat as unknown as Partial<AnyNode> })
      }

      if (updates.length > 0) scene.updateNodes(updates)
    }

    evaluate(useScene.getState().nodes)
    return useScene.subscribe((state) => evaluate(state.nodes))
  }, [])

  return null
}
