import { EventEmitter } from 'node:events'
import type { LookupFunction } from 'node:net'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { providers, selectProviders } from '../src/index'
let checkProviderAvailability: typeof import('../src/health').checkProviderAvailability

const { get, lookup } = vi.hoisted(() => ({ get: vi.fn(), lookup: vi.fn() }))
vi.mock('node:https', () => ({ get }))
vi.mock('node:dns', () => ({ lookup }))

const enabled = providers.filter(p => p.enabled)
const health = { version: '1' }
const open = { did: 'did:web:example.com', availableUserDomains: ['.example.com'], inviteCodeRequired: false }
function response(body: unknown, statusCode = 200) {
  return Object.assign(Readable.from([Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]), {
    statusCode,
    headers: { location: 'https://127.0.0.1' },
  })
}

beforeEach(async () => {
  vi.resetModules()
  checkProviderAvailability = (await import('../src/health')).checkProviderAvailability
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 1, 1))
  get.mockImplementation((url, _options, resolve) => {
    resolve(response(url.pathname.endsWith('_health') ? health : open))
    return new EventEmitter()
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

test('checks just the bundled hosts concurrently and shares a short cache, independent of visitors', async () => {
  const checks = checkProviderAvailability()
  expect(get.mock.calls.map(([url]) => url.href)).toEqual(
    enabled.flatMap(p =>
      ['_health', 'com.atproto.server.describeServer'].map(endpoint => p.serviceUrl + '/xrpc/' + endpoint),
    ),
  )
  expect(checkProviderAvailability()).toBe(checks)
  const result = await checks
  expect(Object.isFrozen(result)).toBe(true)
  expect(enabled.every(p => result[p.id] === 'available')).toBe(true)
  expect(checkProviderAvailability()).toBe(checks)
  vi.setSystemTime(Date.now() + 60_000)
  expect(checkProviderAvailability()).not.toBe(checks)
  await checkProviderAvailability()
})

test.each([
  [503, health, 200, open, 'unavailable'],
  [200, health, 502, {}, 'unavailable'],
  [200, health, 200, { ...open, inviteCodeRequired: true }, 'unavailable'],
  [404, {}, 200, { ...open, inviteCodeRequired: true }, 'unavailable'],
  [501, {}, 200, open, 'unknown'],
  [302, {}, 200, open, 'unknown'],
  [200, 'not json', 200, open, 'unknown'],
  [200, { version: 'x'.repeat(65536) }, 200, open, 'unknown'],
  [200, health, 200, { ...open, inviteCodeRequired: undefined }, 'unknown'],
  [200, health, 200, { ...open, did: '' }, 'unknown'],
] as const)('combines health and signup signals (case %#)', async (status, info, code, description, expected) => {
  get.mockImplementation((url, _options, resolve) => {
    resolve(url.pathname.endsWith('_health') ? response(info, status) : response(description, code))
    return new EventEmitter()
  })
  const availability = await checkProviderAvailability()
  expect(enabled.every(p => availability[p.id] === expected)).toBe(true)
  expect(selectProviders({ availability })).toHaveLength(expected === 'unavailable' ? 0 : enabled.length)
  expect(get).toHaveBeenCalledTimes(enabled.length * 2)
})

test('a timed-out host is excluded without losing the rest of the directory', async () => {
  const abort = new AbortController()
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(abort.signal)
  get.mockImplementationOnce((_url, { signal }, _resolve) => {
    const request = new EventEmitter()
    signal.addEventListener('abort', () => request.emit('error', new Error('timeout')))
    return request
  })
  const result = checkProviderAvailability()
  expect(timeout).toHaveBeenCalledWith(3000)
  abort.abort()
  expect(selectProviders({ availability: await result }).map(p => p.id)).toEqual(
    selectProviders()
      .filter(p => p.id !== enabled[0]!.id)
      .map(p => p.id),
  )
})

test('the socket uses only public DNS answers, including when the answer set is mixed', async () => {
  await checkProviderAvailability()
  const socketLookup: LookupFunction = get.mock.calls[0]![1].lookup
  const done = vi.fn()
  const local = ['::1', '127.0.0.1', '10.1.2.3', '::ffff:192.168.1.1', '169.254.169.254', 'fd00::1'].map(address => ({
    address,
    family: address.includes(':') ? 6 : 4,
  }))
  const publicIP = { address: '1.1.1.1', family: 4 }
  lookup.mockImplementationOnce((_host, _options, cb) => cb(null, local))
  socketLookup('host.example', { all: true }, done)
  expect(done).toHaveBeenCalledWith(expect.any(Error), [])
  lookup.mockImplementationOnce((_host, _options, cb) => cb(null, [...local, publicIP]))
  socketLookup('host.example', { all: true }, done)
  expect(done).toHaveBeenLastCalledWith(null, [publicIP])
})
