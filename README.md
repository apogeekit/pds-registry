# pds-registry

> [!WARNING]
> **Work in progress (WIP).** This project is experimental and not ready for production use. APIs and data formats may change.

AT Protocol account hosts and entryways, extracted from [launcher.at](https://github.com/solimaniac/launcher-at). Includes descriptions, regions, and logos.

```sh
npm install @apogeekit/pds-registry@github:apogeekit/pds-registry
```

```ts
import { selectProviders } from '@apogeekit/pds-registry'

const providers = selectProviders({ ids: ['eurosky', 'bluesky'] })
// Pass providers directly to launcher-components.
```

## Hosted signup

`selectProviders()` suggests enabled hosts for account creation. Use `getProvider(id)` or `providers` for the full directory. Keep sign-in by handle independent of signup suggestions.

On December 31, 2026 (UTC), [Blacksky](https://blacksky.app/.well-known/oauth-authorization-server) advertised `create`, but its **Create a new account** link opened the [community homepage](https://blacksky.community/) without the OAuth request. [Blacksky’s server](https://github.com/blacksky-algorithms/rsky/blob/a0c62596b48508b255573a98bdc870534a3f2d95/rsky-pds/src/ui/mod.rs#L104-L115) supports both external and in-flow registration. Blacksky remains in the directory with Spaces support and `enabled: false`. People who register separately can sign in by handle.

Before enabling a signup host, start a fresh OAuth request with [`prompt=create`](https://openid.net/specs/openid-connect-prompt-create-1_0.html) and check that the authorization page leads to registration within that request. Stop before submitting account details. A healthy server, open registration and advertised prompt support alone cannot confirm this path.

## Regional signup suggestions

Use trusted, IP-derived country metadata from your own edge or backend. Only the coarse region and ordered IDs need to reach the app. Keep personal responses out of shared caches.

```ts
import { regionForCountry, selectProviders } from '@apogeekit/pds-registry'
import { checkProviderAvailability } from '@apogeekit/pds-registry/health'

export async function recommendations(country?: string) {
  const region = regionForCountry(country)
  const availability = await checkProviderAvailability()
  const ids = selectProviders({ near: region, availability }).map(p => p.id)
  return { region, ids }
}
```

The root import works offline on web and native. Within each availability group, European or North American hosts in the visitor’s region come first, then other hosts. Ties and unmatched countries use name order. Regions are editorial estimates, with no latency or residency guarantees.

The optional Node-only `/health` entry checks enabled, bundled hosts concurrently with a three-second deadline and a one-minute shared cache. It accepts no URLs and follows no redirects.

- **Available** requires a [health version](https://github.com/bluesky-social/pds/blob/main/README.md) and a [server description](https://github.com/bluesky-social/atproto/blob/main/lexicons/com/atproto/server/describeServer.json) with a DID, domains and `inviteCodeRequired: false`. Signup remains the host’s decision.
- **Unavailable** covers invite requirements, connection failures, timeouts and server failures. These hosts are omitted even if none remain.
- **Unknown** covers missing data, unsupported endpoints and malformed replies. These hosts follow confirmed ones.

## AT Protocol Spaces

`selectProviders({ requireSpaces: true })` includes only enabled hosts with published support. Apply the same option to local fallback lists and server recommendations. Omit it to keep all enabled hosts.

The [public beta announcement](https://atproto.com/blog/the-spaces-public-beta-is-now-live) confirms Blacksky, Bluesky, Eurosky and selfhosted.social. [Margin confirmed margin.cafe](https://bsky.app/profile/margin.at/post/3n4fnzy4rlc2w) separately. For npmx and Spark, support is unconfirmed.

Set `supportsSpaces` to `true` or `false` only with explicit evidence. Omit it for unknown hosts. To find confirmed exclusions, use `selectProviders().filter(p => p.supportsSpaces === false)`. Older strict parsers need updating before reading the new field from a mirror.

After sign-in, check the granted permissions and try the app’s required read on the account’s actual PDS, including for entryways and custom hosts. The directory can’t verify account access or sync.

## Directory

Each provider has its own directory:

```text
providers/bluesky/
  provider.json
  bluesky.svg
```

Only add providers that allow signup without an invite code. Check that the provider's `/xrpc/com.atproto.server.describeServer` endpoint returns `false` for `inviteCodeRequired` before adding it.

Copy an existing directory, match its name to the provider's `id`, and edit `provider.json` using the fields in `schema.json#/items`. Include the referenced logo in that directory. Also update the root `providers.json`, which is maintained manually and exported as `@apogeekit/pds-registry/providers.json`. Tests verify that it matches every provider record.

Individual records and logos are available at `@apogeekit/pds-registry/providers/<id>/provider.json` and `@apogeekit/pds-registry/providers/<id>/<logo>`. Copy provider directories into your app's public assets if needed; logo filenames are relative to their provider's directory. Names and logos belong to their owners.

The registry is a curated snapshot. Signup requirements and availability can change. If you load a snapshot from a mirror, `parseProviders` rejects fields outside the published schema.

For development, use Node.js 22.18+ on the 22.x line, 24.11+ on the 24.x line, or 26+. Run `npm ci && npm run check`.
