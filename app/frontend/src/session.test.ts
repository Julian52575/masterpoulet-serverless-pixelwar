import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isDraw, isPlayer, loadList, saveList } from './session'

const draw = (key: number) => ({ x: 1, y: 2, color: '#e50000', author: 'ann', authorId: '1', updatedAt: '2026-01-01T00:00:00Z', key })

beforeEach(() => sessionStorage.clear())

describe('session lists', () => {
  it('round-trips a list, capped at the max', () => {
    saveList('k', [draw(3), draw(2), draw(1)])
    expect(loadList('k', isDraw, 2)).toEqual([draw(3), draw(2)])
  })

  it('reads nothing from missing, broken or foreign data, dropping bad items', () => {
    expect(loadList('k', isDraw, 10)).toEqual([])
    sessionStorage.setItem('k', '{oops')
    expect(loadList('k', isDraw, 10)).toEqual([])
    sessionStorage.setItem('k', '{"not":"a list"}')
    expect(loadList('k', isDraw, 10)).toEqual([])
    sessionStorage.setItem('k', JSON.stringify([draw(1), { ...draw(2), x: 'no' }, null, { id: 'p', name: 'n', count: 1 }]))
    expect(loadList('k', isDraw, 10)).toEqual([draw(1)])
    expect(loadList('k', isPlayer, 10)).toEqual([{ id: 'p', name: 'n', count: 1 }])
  })

  it('survives blocked storage', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    expect(() => saveList('k', [draw(1)])).not.toThrow()
    spy.mockRestore()
  })
})
