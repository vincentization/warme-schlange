'use client'

import {
  type AnyNode,
  type AnyNodeId,
  emitter,
  pauseSceneHistory,
  resumeSceneHistory,
  useScene,
  type WallEvent,
  type WallNode,
} from '@pascal-app/core'
import { getSideFromNormal, isValidWallSideFace, snapToHalf } from '@pascal-app/editor'
import { useEffect, useRef } from 'react'

/** Which wall face was pointed at, and where on it — wall-local metres. */
export type WallPoint = {
  /** Along the wall from its start. */
  along: number
  /** Up from the floor. */
  height: number
  side: 'front' | 'back'
}

/**
 * What a kind writes when it is seated on a wall. Whatever the kind puts here
 * is what the gesture patches, rolls back and finally commits — the ride itself
 * never looks inside.
 */
export type WallSeatPatch = Record<string, unknown>

export type WallRide<TNode, TSeat extends WallSeatPatch> = {
  /** The node being moved, or `null` to mint one on the first wall hit. */
  node: TNode | null
  /** Where on the wall the pointed-at spot puts this kind. */
  seat: (wall: WallNode, point: WallPoint, node: TNode | null) => TSeat
  /** Whether that differs from where the node already sits. */
  changed: (node: TNode, seat: TSeat) => boolean
  /** Mint a node from a seat — the kind's schema parse. */
  create: (seat: TSeat, parentId: AnyNodeId) => AnyNode
  /** Called with the node's id once it is placed, or `null` if it was not. */
  onDone: (placedId: AnyNodeId | null) => void
}

/**
 * Riding a wall with the pointer — the one behaviour behind every placement
 * tool and move affordance in this plugin.
 *
 * A manifold and a keep-out zone both only ever sit on a wall, so placing one
 * and moving one are the same gesture: follow `wall:move`, seat the node where
 * the pointer is, take it on `wall:click`, give it up on `tool:cancel`. Away
 * from a wall nothing happens at all — no preview, no drop — and that is what
 * "only on a wall" looks like from the user's side. It is also how the host's
 * own door, window and wall-item tools work, off the same two events.
 *
 * The kind supplies three small functions and nothing else: where its seat is,
 * whether that seat moved, and how to mint one. Everything below — history,
 * rollback, changing walls, the single committed write — is the same for every
 * kind, which is why it is written once.
 *
 * `node` says which gesture this is: `null` mints a draft on the first wall the
 * pointer touches, an existing node moves that node. Crossing to another wall
 * is a change of parent, which is what hosting on a wall means.
 *
 * **History.** The whole gesture runs with the scene's history paused, so the
 * hundreds of writes a pointer drag makes are not hundreds of undo steps. The
 * end of it rolls the scene back to how it started, resumes history, and writes
 * the result once — so undo takes back the placement or the move as a whole,
 * and a cancelled gesture leaves no trace at all.
 */
export function useWallRide<TNode extends { id: string; parentId: string | null }, TSeat extends WallSeatPatch>(
  options: WallRide<TNode, TSeat>,
) {
  const optionsRef = useRef(options)
  optionsRef.current = options

  useEffect(() => {
    const scene = () => useScene.getState()
    const original = optionsRef.current.node
    /** The node the pointer is steering, or null before the first wall hit. */
    let liveId: AnyNodeId | null = (original?.id as AnyNodeId) ?? null
    let liveWallId: AnyNodeId | null = (original?.parentId as AnyNodeId) ?? null
    /** True once this gesture has created the node itself — a placement. */
    let minted = false
    let finished = false
    /**
     * Which fields this kind's seat touches. Learnt from the first seat rather
     * than declared, so rolling a move back restores exactly what the gesture
     * overwrote and nothing else.
     */
    let seatKeys: string[] = []

    pauseSceneHistory(useScene)

    const liveNode = (): TNode | undefined =>
      liveId ? (scene().nodes[liveId] as unknown as TNode | undefined) : undefined

    const onMove = (event: WallEvent) => {
      // The top face and the thickness edges are not somewhere a unit hangs.
      if (!isValidWallSideFace(event.normal)) return

      const wallId = event.node.id as AnyNodeId
      const live = liveNode()
      // Snapped to the editor's own grid step, the way the host's wall
      // placement does it, so a placed object lines up with everything else.
      const seat = optionsRef.current.seat(
        event.node as unknown as WallNode,
        {
          along: snapToHalf(event.localPosition[0]),
          height: snapToHalf(event.localPosition[1]),
          side: getSideFromNormal(event.normal),
        },
        live ?? original,
      )
      if (seatKeys.length === 0) seatKeys = Object.keys(seat)

      if (live) {
        if (liveWallId === wallId && !optionsRef.current.changed(live, seat)) return
        // Crossing to another wall is a change of parent — the store keeps
        // both walls' child lists straight, so nothing has to be re-created.
        scene().updateNode(live.id as AnyNodeId, { parentId: wallId, ...seat } as Partial<AnyNode>)
        liveWallId = wallId
        return
      }

      const node = optionsRef.current.create(seat, wallId)
      scene().createNode(node, wallId)
      liveId = node.id as AnyNodeId
      liveWallId = wallId
      minted = true
    }

    /** Undo everything this gesture did, while history is still paused. */
    const rollback = () => {
      if (minted) {
        if (liveId) scene().deleteNode(liveId)
        liveId = null
        return
      }
      if (!original) return
      const restored: Record<string, unknown> = { parentId: original.parentId }
      for (const key of seatKeys) restored[key] = (original as Record<string, unknown>)[key]
      scene().updateNode(original.id as AnyNodeId, restored as Partial<AnyNode>)
    }

    const settle = (placed: (TSeat & { parentId: AnyNodeId }) | null) => {
      if (finished) return
      finished = true
      rollback()
      resumeSceneHistory(useScene)

      if (!placed) {
        optionsRef.current.onDone(null)
        return
      }

      // One tracked write for the whole gesture. A move is an update — which
      // carries the change of wall with it — and a placement is a create.
      if (original) {
        scene().updateNode(original.id as AnyNodeId, placed as Partial<AnyNode>)
        optionsRef.current.onDone(original.id as AnyNodeId)
        return
      }
      const { parentId, ...seat } = placed
      const node = optionsRef.current.create(seat as unknown as TSeat, parentId)
      scene().createNode(node, parentId)
      optionsRef.current.onDone(node.id as AnyNodeId)
    }

    /** What the live node currently holds, in the shape `settle` commits. */
    const placementOf = (node: TNode): TSeat & { parentId: AnyNodeId } => {
      const seat: Record<string, unknown> = { parentId: node.parentId as AnyNodeId }
      for (const key of seatKeys) seat[key] = (node as Record<string, unknown>)[key]
      return seat as TSeat & { parentId: AnyNodeId }
    }

    const onClick = (event: WallEvent) => {
      if (!isValidWallSideFace(event.normal)) return
      onMove(event)
      const live = liveNode()
      settle(live ? placementOf(live) : null)
    }

    const onCancel = () => settle(null)

    emitter.on('wall:move', onMove)
    emitter.on('wall:click', onClick)
    emitter.on('tool:cancel', onCancel)

    return () => {
      emitter.off('wall:move', onMove)
      emitter.off('wall:click', onClick)
      emitter.off('tool:cancel', onCancel)
      // Unmounted mid-gesture — the tool was switched, build mode was left, or
      // React re-ran the effect (its development double-invoke). Undo whatever
      // the gesture had written and let history go, but *do not* report back:
      // `onDone(null)` disarms the tool and ends the move, and calling it from
      // a cleanup would cancel the very gesture the remount is about to
      // continue — the button lit up and went out again before the pointer
      // ever reached a wall. Whoever unmounted us has already moved on.
      if (finished) return
      finished = true
      rollback()
      resumeSceneHistory(useScene)
    }
  }, [])
}
