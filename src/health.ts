import { lookup } from 'node:dns'
import type { IncomingMessage } from 'node:http'
import { get } from 'node:https'
import { isIP, type LookupFunction } from 'node:net'
import ipaddr from 'ipaddr.js'
import { providers, type ProviderAvailability } from './index'

const TIMEOUT_MS = 3_000
const CACHE_MS = 60_000
const MAX_BYTES = 64 * 1024

// Filter at socket lookup, so there is no second DNS resolution after validation.
const publicLookup: LookupFunction = (host, options, done) => {
  lookup(host, { all: true }, (error, addresses) => {
    if (error) return done(error, [])
    const safe = addresses.filter(({ address }) => ipaddr.parse(address).range() === 'unicast')
    const first = safe[0]
    if (!first) return done(new Error('No public addresses'), [])
    if (options.all) done(null, safe)
    else done(null, first.address, first.family)
  })
}

function classify(data: unknown, health: boolean): ProviderAvailability {
  if (!data || typeof data !== 'object') return 'unknown'
  if (health) {
    return 'version' in data && typeof data.version === 'string' && data.version.trim() ? 'available' : 'unknown'
  }
  if (!('inviteCodeRequired' in data)) return 'unknown'
  if (data.inviteCodeRequired === true) return 'unavailable'
  if (
    data.inviteCodeRequired !== false ||
    !('did' in data) ||
    typeof data.did !== 'string' ||
    !/^did:[a-z0-9]+:\S+$/.test(data.did) ||
    !('availableUserDomains' in data) ||
    !Array.isArray(data.availableUserDomains) ||
    !data.availableUserDomains.length ||
    !data.availableUserDomains.every(d => typeof d === 'string' && d.trim())
  )
    return 'unknown'
  return 'available'
}

async function probe(url: URL, health: boolean, signal: AbortSignal): Promise<ProviderAvailability> {
  try {
    // Only bundled HTTPS names. Node does not follow redirects. Never forward visitor headers.
    if (isIP(url.hostname) || url.hostname.startsWith('[')) return 'unavailable'
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      get(url, { agent: false, lookup: publicLookup, signal }, resolve).on('error', reject)
    })
    const status = response.statusCode!
    if (status !== 200) {
      response.destroy()
      return status >= 500 && status !== 501 ? 'unavailable' : 'unknown'
    }
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of response) {
      size += chunk.length
      if (size > MAX_BYTES) return 'unknown'
      chunks.push(chunk)
    }
    try {
      return classify(JSON.parse(Buffer.concat(chunks).toString()), health)
    } catch {
      return 'unknown'
    }
  } catch {
    return 'unavailable'
  }
}

async function checkHost(serviceUrl: string): Promise<ProviderAvailability> {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  const checks = await Promise.all([
    probe(new URL(serviceUrl + '/xrpc/_health'), true, signal),
    probe(new URL(serviceUrl + '/xrpc/com.atproto.server.describeServer'), false, signal),
  ])
  if (checks.includes('unavailable')) return 'unavailable'
  return checks.includes('unknown') ? 'unknown' : 'available'
}

type Availability = Readonly<Record<string, ProviderAvailability>>
let cached: { expires: number; result: Promise<Availability> } | undefined

/** Node only. One shared check per minute for the enabled, bundled signup hosts. */
export function checkProviderAvailability(): Promise<Availability> {
  const now = Date.now()
  if (cached && now < cached.expires) return cached.result
  const checks = providers.filter(p => p.enabled).map(async p => [p.id, await checkHost(p.serviceUrl)] as const)
  const result = Promise.all(checks).then(entries => Object.freeze(Object.fromEntries(entries)))
  cached = { expires: now + CACHE_MS, result }
  return result
}
