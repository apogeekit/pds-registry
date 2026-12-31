import { expect, test } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import snapshot from '../providers.json'
import {
  providers,
  getProvider,
  parseProviders,
  selectProviders,
  regionForCountry,
  resolveProviderLogo,
  type PdsProvider,
} from '../src/index'

const fixture: PdsProvider = {
  id: 'example',
  name: 'Example host',
  serviceUrl: 'https://pds.example',
  description: 'A fictional account host for API tests.',
  region: 'Test region',
  enabled: true,
  logo: 'example.svg',
}

test('the exported snapshot matches every source provider record', () => {
  const directory = new URL('../providers/', import.meta.url)
  const ids = readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
  expect(providers.map(p => p.id).sort()).toEqual(ids.sort())
  for (const id of ids) {
    const data = JSON.parse(readFileSync(new URL(`${id}/provider.json`, directory), 'utf8'))
    expect(snapshot.find(provider => provider.id === id)).toEqual(data)
    const provider = getProvider(id)
    expect(provider).toEqual(parseProviders([data])[0])
    expect(Object.isFrozen(provider)).toBe(true)
  }
  expect(getProvider('')).toBeUndefined()
  expect(
    selectProviders()
      .map(p => p.id)
      .sort(),
  ).toEqual(
    providers
      .filter(p => p.enabled)
      .map(p => p.id)
      .sort(),
  )
})

test('Blacksky remains discoverable while registration happens outside OAuth', () => {
  expect(getProvider('blacksky')).toMatchObject({ serviceUrl: 'https://blacksky.app', supportsSpaces: true })
  expect(selectProviders({ ids: ['blacksky'] })).toEqual([])
  const ids = selectProviders({ requireSpaces: true, availability: { blacksky: 'available' } }).map(p => p.id)
  expect(ids).not.toContain('blacksky')
  expect(ids).toContain('bluesky')
})

test('allowlists are strict, including empty lists and disabled hosts', () => {
  const directory = [fixture]
  expect(selectProviders({ ids: [] }, directory)).toEqual([])
  expect(() => selectProviders({ ids: ['missing'] }, directory)).toThrow('Unknown provider')
  expect(selectProviders({ ids: [fixture.id] }, directory).map(p => p.id)).toEqual([fixture.id])
  expect(selectProviders({ ids: [fixture.id] }, [{ ...fixture, enabled: false }])).toEqual([])
})

test('selection combines ID and region filters before sorting by name', () => {
  const directory = [
    { ...fixture, id: 'a', name: 'Zulu' },
    { ...fixture, id: 'b', name: 'Beta', region: 'Other' },
    { ...fixture, id: 'c', name: 'Charlie' },
    { ...fixture, id: 'd', name: 'Delta' },
  ]
  const query = { ids: ['a', 'b', 'd'], regions: [fixture.region] }
  expect(selectProviders(query, directory).map(p => p.id)).toEqual(['d', 'a'])
  expect(selectProviders({ ...query, sort: 'za' }, directory).map(p => p.id)).toEqual(['a', 'd'])
})

test('Spaces support distinguishes an explicit no from an unknown host in older snapshots', () => {
  const directory = parseProviders([
    { ...fixture, id: 'a', serviceUrl: 'https://a.example', supportsSpaces: true },
    { ...fixture, id: 'b', serviceUrl: 'https://b.example', supportsSpaces: false },
    fixture,
  ])
  expect(directory.map(p => p.supportsSpaces)).toEqual([true, false, undefined])
  expect(selectProviders({}, directory)).toEqual(directory)
  expect(selectProviders({ requireSpaces: false }, directory)).toEqual(directory)
  expect(selectProviders({ requireSpaces: true }, directory)).toEqual([directory[0]])
  for (const supportsSpaces of ['false', 'true', 1, null]) {
    expect(() => parseProviders([{ ...fixture, supportsSpaces }])).toThrow('supportsSpaces')
  }
})

test('requiring Spaces preserves region order and never falls back to an ineligible host', () => {
  const directory = [
    { ...fixture, id: 'a', name: 'Alpha', region: 'Canada', supportsSpaces: true },
    { ...fixture, id: 'b', name: 'Beta', region: 'European Union', supportsSpaces: true },
    { ...fixture, id: 'c', enabled: false, supportsSpaces: true },
    { ...fixture, id: 'd', supportsSpaces: false },
    fixture,
  ]
  const query = { requireSpaces: true, near: regionForCountry('FR') }
  expect(selectProviders(query, directory).map(p => p.id)).toEqual(['b', 'a'])
  expect(selectProviders({ ...query, ids: ['a', 'c', 'd', fixture.id] }, directory).map(p => p.id)).toEqual(['a'])
  expect(selectProviders({ ...query, availability: { a: 'unavailable', b: 'unavailable' } }, directory)).toEqual([])
})

test('rejects unsupported fields in mirrored provider records', () => {
  expect(() => parseProviders([{ ...fixture, requiresInvite: true }])).toThrow('Unknown provider field')
})

test('rejects unsafe data and equivalent duplicate service endpoints', () => {
  for (const serviceUrl of [
    'http://example.com',
    'javascript:alert(1)',
    'https://user:pass@example.com',
    'https://host.test/#token',
  ]) {
    expect(() => parseProviders([{ ...fixture, serviceUrl }])).toThrow()
  }
  expect(() => parseProviders([fixture, { ...fixture, id: 'alias', serviceUrl: `${fixture.serviceUrl}/` }])).toThrow(
    'Duplicate',
  )
  expect(() => parseProviders([{ ...fixture, logo: '../escape.svg' }])).toThrow()
  expect(resolveProviderLogo(fixture, 'https://app.example/assets')).toBe('https://app.example/assets/example.svg')
})

test('prefer the matching region, then fall back to alphabetical order without dropping other regions', () => {
  const directory = ['Canada', 'European Union', 'United States', 'Elsewhere'].map((region, i) => ({
    ...fixture,
    id: String(i),
    name: ['Zulu', 'Beta', 'Charlie', 'Alpha'][i]!,
    region,
  }))
  const order = (country?: string) => selectProviders({ near: regionForCountry(country) }, directory).map(p => p.id)
  for (const country of ['DE', ' gb ', 'NO', 'CH']) expect(order(country)).toEqual(['1', '3', '2', '0'])
  for (const country of ['MX', 'CA', 'US']) expect(order(country)).toEqual(['2', '0', '3', '1'])
  for (const country of [undefined, 'XX', 'T1', 'AU', '']) expect(order(country)).toEqual(['3', '1', '2', '0'])
})

test('known availability outranks proximity, unknowns remain eligible, and outages never override filters', () => {
  const directory = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({
    ...fixture,
    id,
    name: id,
    region: i === 2 ? 'United States' : 'European Union',
    enabled: i !== 4,
  }))
  const query = {
    near: regionForCountry('FR'),
    availability: { b: 'unavailable', c: 'available', d: 'unknown' },
  } as const
  expect(selectProviders(query, directory).map(p => p.id)).toEqual(['c', 'a', 'd'])
  expect(selectProviders({ ...query, sort: 'za', regions: ['European Union'] }, directory).map(p => p.id)).toEqual([
    'd',
    'a',
  ])
  expect(selectProviders({ ...query, ids: ['b', 'e'] }, directory)).toEqual([])
  expect(() => selectProviders({ ...query, ids: ['retired'] }, directory)).toThrow('Unknown provider')
})
