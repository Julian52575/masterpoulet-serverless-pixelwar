import { describe, expect, it } from 'vitest'
import { playerAvatar, recordDraws, withSelf } from './players'
import type { Pixel } from './tiles'

const draw = (author: string, updatedAt: string, authorId?: string): Pixel => ({ x: 0, y: 0, color: '#000000', author, authorId, updatedAt })
const ME = { id: '80351110224678912', username: 'nelly', avatarUrl: 'https://cdn/me.png' }

describe('recordDraws', () => {
  it('counts each player\'s pixels and keeps their latest draw time', () => {
    const players = recordDraws([], [draw('ann', '2026-01-01T00:00:02Z', '1'), draw('ann', '2026-01-01T00:00:01Z', '1')])
    expect(players).toEqual([{ id: '1', name: 'ann', count: 2, lastAt: '2026-01-01T00:00:02Z' }])
  })

  it('orders players by most recent draw, as new draws arrive', () => {
    let players = recordDraws([], [draw('ann', '2026-01-01T00:00:01Z', '1'), draw('bob', '2026-01-01T00:00:02Z', '2')])
    expect(players.map((p) => p.name)).toEqual(['bob', 'ann'])
    players = recordDraws(players, [draw('ann', '2026-01-01T00:00:03Z', '1')])
    expect(players.map((p) => [p.name, p.count])).toEqual([['ann', 2], ['bob', 1]])
  })

  it('keys players without an author id by name', () => {
    expect(recordDraws([], [draw('old', '2026-01-01T00:00:01Z')])[0].id).toBe('name:old')
  })
})

describe('withSelf', () => {
  it('lists the logged-in user last until they draw, under their Discord name', () => {
    const others = recordDraws([], [draw('ann', '2026-01-01T00:00:01Z', '1')])
    expect(withSelf(others, ME).map((p) => [p.name, p.count])).toEqual([['ann', 1], ['nelly', 0]])
    const drew = recordDraws(others, [draw('nelly-pixel-name', '2026-01-01T00:00:02Z', ME.id)])
    expect(withSelf(drew, ME).map((p) => [p.name, p.count])).toEqual([['nelly', 1], ['ann', 1]])
    expect(withSelf(others, null)).toBe(others)
  })
})

describe('playerAvatar', () => {
  it('uses the user\'s own picture, Discord\'s default for other ids, and none for a name', () => {
    expect(playerAvatar(ME.id, ME)).toBe(ME.avatarUrl)
    expect(playerAvatar('175928847299117063', ME)).toMatch(/embed\/avatars\/\d\.png$/)
    expect(playerAvatar('name:old', ME)).toBeNull()
  })
})
