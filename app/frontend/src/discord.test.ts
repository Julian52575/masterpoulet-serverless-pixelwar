import { vi } from 'vitest'
import { avatarUrl, ExpiredTokenError, fetchProfile } from './discord'

const respond = (status: number, body: unknown = {}) =>
  vi.fn(async () => ({ ok: status < 400, status, json: async () => body }) as Response)

describe('discord', () => {
  it('builds the custom avatar url, or a default one from the user id', () => {
    expect(avatarUrl({ id: '1', avatar: 'h' })).toBe('https://cdn.discordapp.com/avatars/1/h.png?size=128')
    // (80351110224678912 >> 22) % 6 = 5
    expect(avatarUrl({ id: '80351110224678912', avatar: null })).toBe('https://cdn.discordapp.com/embed/avatars/5.png')
  })

  it('prefers the display name and falls back to the username', async () => {
    expect(await fetchProfile('t', respond(200, { id: '1', username: 'u', global_name: 'G' }))).toMatchObject({ username: 'G' })
    expect(await fetchProfile('t', respond(200, { id: '1', username: 'u', global_name: null }))).toMatchObject({ username: 'u' })
  })

  it('returns no profile on an error or a malformed answer', async () => {
    expect(await fetchProfile('t', respond(500))).toBeNull()
    expect(await fetchProfile('t', respond(200, { id: 'x/../evil' }))).toBeNull()
  })

  it('throws on an expired token', async () => {
    await expect(fetchProfile('t', respond(401))).rejects.toBeInstanceOf(ExpiredTokenError)
  })
})
