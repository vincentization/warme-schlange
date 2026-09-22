import { describe, expect, test } from 'vitest'
import { chooseFace, insideFaces } from './facing'

// A 4 × 3 room with its corner on the origin; plan points as { u: x, v: z }.
const room = [
  { u: 0, v: 0 },
  { u: 4, v: 0 },
  { u: 4, v: 3 },
  { u: 0, v: 3 },
]
// The room next door, sharing the wall at x = 4.
const nextDoor = [
  { u: 4, v: 0 },
  { u: 8, v: 0 },
  { u: 8, v: 3 },
  { u: 4, v: 3 },
]

describe('insideFaces', () => {
  test('a wall running +x has its front towards +z', () => {
    // Front normal of start → end along +x is (0, +1) in plan: into the room.
    expect(insideFaces({ start: [0, 0], end: [4, 0], thickness: 0.2 }, [room])).toEqual({
      front: true,
      back: false,
    })
  })

  test('the same wall drawn the other way round has the room behind it', () => {
    expect(insideFaces({ start: [4, 0], end: [0, 0], thickness: 0.2 }, [room])).toEqual({
      front: false,
      back: true,
    })
  })

  test('a wall between two rooms is inside on both faces', () => {
    expect(insideFaces({ start: [4, 0], end: [4, 3], thickness: 0.2 }, [room, nextDoor])).toEqual(
      { front: true, back: true },
    )
  })

  test('no closed room, no inside', () => {
    expect(insideFaces({ start: [0, 0], end: [4, 0], thickness: 0.2 }, [])).toEqual({
      front: false,
      back: false,
    })
  })
})

describe('chooseFace', () => {
  test('an outside wall takes the room side whatever the view', () => {
    expect(chooseFace({ front: false, back: true }, 5)).toBe('back')
    expect(chooseFace({ front: true, back: false }, -5)).toBe('front')
  })

  test('otherwise the face the camera is in front of', () => {
    expect(chooseFace({ front: true, back: true }, -2)).toBe('back')
    expect(chooseFace({ front: true, back: true }, 2)).toBe('front')
    expect(chooseFace({ front: false, back: false }, -2)).toBe('back')
  })

  test('front when there is nothing to go by', () => {
    expect(chooseFace({ front: true, back: true }, null)).toBe('front')
    expect(chooseFace({ front: false, back: false }, 0)).toBe('front')
  })
})
