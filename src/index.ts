import source from '../providers.json'
import schema from '../schema.json'

/** A signup entrypoint may be a PDS or an entryway serving multiple PDSs. */
export interface PdsProvider {
  readonly id: string
  readonly name: string
  readonly serviceUrl: string
  /** Plain text, never a locale key or HTML. */
  readonly description: string
  /** Editorial hosting region; not a residency or jurisdiction guarantee. */
  readonly region: string
  readonly enabled: boolean
  /** Published Spaces support for this host. Omitted when unconfirmed. */
  readonly supportsSpaces?: boolean
  /** Filename beside providers/<id>/provider.json; not a URL. */
  readonly logo?: string
}

export type ProviderRegion = 'Europe' | 'North America'
export type ProviderAvailability = 'available' | 'unavailable' | 'unknown'

// Broad matches for the regions represented in the directory. No IP or location API needed.
const europe = new Set(
  'AD AL AT AX BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM UA VA XK'.split(
    ' ',
  ),
)
const northAmerica = new Set(
  'AG AI AW BB BL BM BQ BS BZ CA CR CU CW DM DO GD GL GP GT HN HT JM KN KY LC MF MQ MS MX NI PA PM PR SV SX TC TT US VC VG VI'.split(
    ' ',
  ),
)

/** Map a trusted country code to a preference. Unknown or unmatched countries have no preference. */
export function regionForCountry(country?: string | null): ProviderRegion | undefined {
  const code = country?.trim().toUpperCase()
  if (code && europe.has(code)) return 'Europe'
  if (code && northAmerica.has(code)) return 'North America'
}

function hostingRegion(label: string): ProviderRegion | undefined {
  if (label === 'European Union' || label === 'Europe') return 'Europe'
  if (['United States', 'Canada', 'Mexico', 'North America'].includes(label)) return 'North America'
}

export interface ProviderQuery {
  /** Omitted: all enabled hosts. Empty: no hosts. Unknown IDs throw. */
  ids?: readonly string[]
  regions?: readonly string[]
  sort?: 'az' | 'za'
  /** Only suggest hosts with confirmed Spaces support. Defaults to false. */
  requireSpaces?: boolean
  /** Prefer this broad hosting region within each availability group. */
  near?: ProviderRegion
  /** Latest check by provider ID. Missing entries are unknown. */
  availability?: Readonly<Record<string, ProviderAvailability>>
}

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const LOGO = /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.(?:svg|png|webp|jpe?g)$/

export function normalizeServiceUrl(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('serviceUrl must be a string')
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new TypeError('serviceUrl must be HTTPS without credentials, query or fragment')
  }
  return url.pathname === '/' ? url.origin : url.href.replace(/\/$/, '')
}

/** Validate JSON obtained from a file or a remote mirror before using it. */
export function parseProviders(value: unknown): readonly PdsProvider[] {
  if (!Array.isArray(value)) throw new TypeError('Expected a provider array')
  const ids = new Set<string>()
  const urls = new Set<string>()
  return Object.freeze(
    value.map((entry: unknown) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new TypeError('Invalid provider')
      const p = entry as Record<string, unknown>
      for (const key of Object.keys(p)) {
        if (!Object.hasOwn(schema.items.properties, key)) throw new TypeError(`Unknown provider field: ${key}`)
      }
      const text = (key: string): string => {
        if (typeof p[key] !== 'string' || !(p[key] as string).trim()) throw new TypeError(`Invalid ${key}`)
        return (p[key] as string).trim()
      }
      const id = text('id')
      if (!ID.test(id) || ids.has(id)) throw new TypeError('Invalid or duplicate provider ID')
      const serviceUrl = normalizeServiceUrl(p.serviceUrl)
      if (urls.has(serviceUrl)) throw new TypeError('Duplicate provider URL')
      if (typeof p.enabled !== 'boolean') throw new TypeError('enabled must be a boolean')
      if (p.supportsSpaces !== undefined && typeof p.supportsSpaces !== 'boolean')
        throw new TypeError('supportsSpaces must be a boolean')
      if (p.logo !== undefined && (typeof p.logo !== 'string' || !LOGO.test(p.logo) || p.logo.includes('..')))
        throw new TypeError('Invalid logo filename')
      ids.add(id)
      urls.add(serviceUrl)
      return Object.freeze({
        id,
        name: text('name'),
        serviceUrl,
        description: text('description'),
        region: text('region'),
        enabled: p.enabled,
        ...(p.supportsSpaces !== undefined ? { supportsSpaces: p.supportsSpaces } : {}),
        ...(p.logo !== undefined ? { logo: p.logo as string } : {}),
      })
    }),
  )
}

/** An immutable, bundled snapshot. Importing this module performs no network requests. */
export const providers = parseProviders(source)

export function getProvider(id: string): PdsProvider | undefined {
  return providers.find(provider => provider.id === id)
}

export function selectProviders(
  query: ProviderQuery = {},
  directory: readonly PdsProvider[] = providers,
): readonly PdsProvider[] {
  for (const id of query.ids ?? [])
    if (!directory.some(p => p.id === id)) throw new TypeError(`Unknown provider: ${id}`)
  const rank = (provider: PdsProvider) => {
    const confirmed = query.availability?.[provider.id] === 'available'
    const nearby = query.near && hostingRegion(provider.region) === query.near
    return (confirmed ? 0 : 2) + (nearby ? 0 : 1)
  }
  return directory
    .filter(
      p =>
        p.enabled &&
        (!query.requireSpaces || p.supportsSpaces === true) &&
        query.availability?.[p.id] !== 'unavailable' &&
        (!query.ids || query.ids.includes(p.id)) &&
        (!query.regions?.length || query.regions.includes(p.region)),
    )
    .sort((a, b) => rank(a) - rank(b) || (query.sort === 'za' ? -1 : 1) * a.name.localeCompare(b.name, 'en'))
}

/** Supply the HTTPS directory where this provider's logo is hosted. */
export function resolveProviderLogo(provider: PdsProvider, baseUrl: string | URL): string | undefined {
  if (!provider.logo) return undefined
  if (!LOGO.test(provider.logo) || provider.logo.includes('..')) throw new TypeError('Invalid logo filename')
  const base = new URL(baseUrl)
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash)
    throw new TypeError('Expected an HTTPS asset directory')
  if (!base.pathname.endsWith('/')) base.pathname += '/'
  return new URL(provider.logo, base).href
}
