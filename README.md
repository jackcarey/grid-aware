# grid-aware

Combines [Electricity Maps](https://electricitymaps.com) (global grid carbon intensity) with the
[NESO Carbon Intensity API](https://carbonintensity.org.uk) (UK DNO regions) behind one API, falling back to Electricity Maps' annual averages via [CO2.js](https://www.thegreenwebfoundation.org/co2-js/) when live data is unavailable, plus a tiny browser package that reflects the current intensity as a `data-grid-aware` attribute on a page. A Cloudflare wrapper is set up, so with no explicit zone/postcode/regionid, the API defaults to its detected location.

## Packages

_version numbers are synced across packages_

- [`worker/`](worker) - the Cloudflare Worker API (Hono + `@hono/zod-openapi`), host-agnostic core
  with a thin Cloudflare-specific adapter in `src/platform/cloudflare.ts`.
- [`packages/grid-aware/`](packages/grid-aware) - `@web-components/grid-aware` on JSR, a small
  client + `<script>`-tag widget consuming the worker's API.
- [`packages/cli/`](packages/cli) - a `grid-aware` command that wraps the Green Web Foundation's
  [`grid-intensity`](https://developers.thegreenwebfoundation.org/grid-intensity-cli/commands/) CLI and adds GB DNO regions.

## Getting started

```
npm install
npm run generate      # writes worker/openapi.json, worker/src/pages/index.html.ts,
                       # worker/src/pages/widget.js.ts, and packages/grid-aware/src/client.gen.ts
npm run typecheck
npm test
```

### Running locally

```
cd worker
cp .dev.vars.example .dev.vars   # fill in ELECTRICITY_MAPS_TOKEN and ALLOWED_ORIGINS
npx wrangler dev
```

`/v2/*` and `/v1/*` requests need a matching `Origin`/`Referer` header.

`ELECTRICITY_MAPS_TOKEN` is optional. Without it, non-GB zones (and GB when NESO fails) are served
from CO2.js's bundled annual averages, with `source: "co2js"` and a `fallback.reason`, and
`/v2/zones` lists CO2.js's zones instead. Those figures are Electricity Maps data under ODbL, so
the `fallback.reason` text credits them.

### API versions

`/v2` is current. `/v1` returns the 1.x response shapes (no `attribution`, `surplus` or `suggestedWindow`, and
`/v1/zones` is a bare map), with `Deprecation: true` and a `Link` header pointing to the `/v2`
equivalent.

### Surplus (GB only)

`/v2/intensity?surplus=true` adds a `surplus` object to NESO responses. Pass a job length in
minutes instead of `true` (e.g. `surplus=90`, max 2880) to size `suggested.window`; `true` means 30.

| Field | |
| --- | --- |
| `bmrs.forecast[]` | NESO's National Surplus Forecast ([BMRS](https://bmrs.elexon.co.uk/surplus-forecast-and-margin) OCNMFD): MW at each day's peak half hour, 2-14 days ahead. GB-wide. |
| `derived.forecast[].percentageOfDemand` | Surplus as a % of forecast national demand (BMRS NDFD). |
| `derived.forecast[].windPercentageOfCapacity` | Average forecast wind output as a % of wind capacity ([NESO 14-day wind forecast](https://www.neso.energy/data-portal/14-days-ahead-wind-forecasts)). Transmission-connected wind only. |
| `derived.forecast[].dayRank` | Rank for running deferrable compute, 1 being best. See [Day ranking](#day-ranking). |
| `derived.regional.renewablePercentage` | Wind + solar + hydro share of the region's current mix. Regional requests only. |
| `derived.suggested.window` | Best time in the next 48 hours. See [Suggested times](#suggested-times). |
| `derived.suggested.day` | Best day 2-14 days ahead. See [Suggested times](#suggested-times). |

`derived` figures are calculated by grid-aware, not published by NESO or Elexon. BMRS and wind
data are cached for an hour. If either source is down, the fields based on it are left out.
Responses say how long they stay fresh in the `Cache-Control` and `Expires` headers.

#### Suggested times

| Field | For jobs that can wait | Picks |
| --- | --- | --- |
| `window` | Up to 48 hours | Lowest average carbon intensity period that fits the job, from NESO's half-hourly forecast for the region (or GB). Earliest wins in there is a tie and `from` may be the current half-hour. |
| `day` | 2-14 days | The day with `dayRank` 1. |

For the next 48 hours, ask with `?window=90` (job length in minutes) and read `suggestedWindow`.
For longer waits, ask with `?surplus=true` and read `surplus.derived.suggested.day`.

Trimmed to the relevant fields, `?window=90` returns:

```json
{
  "suggestedWindow": {
    "from": "2026-10-25T18:30Z",
    "to": "2026-10-25T20:00Z",
    "averageIntensity": 67,
    "unit": "gCO2eq/kWh"
  }
}
```

and `?surplus=true`:

```json
{
  "surplus": {
    "derived": {
      "suggested": {
        "day": {
          "date": "2026-10-29",
          "surplus": 9000,
          "percentageOfDemand": 30,
          "windPercentageOfCapacity": 58.4
        }
      }
    }
  }
}
```

#### Day ranking

Days are scored by:

1. Spare capacity (`surplus` above 0) first, so extra load doesn't land on a grid short of capacity.
2. Most wind, as a stand-in for lower carbon, since there's no intensity forecast this far ahead. Wind is used because it's the only generation type with a 14-day forecast in NESO's data portal. Days without a wind forecast come last.
3. The earlier date, so no two days share a rank and compute happens sooner.

### CLI

`packages/cli` builds a `grid-aware` command with the same shape as the Green Web Foundation's
[`grid-intensity`](https://developers.thegreenwebfoundation.org/grid-intensity-cli/commands/)
(`--provider`, `--location`, `provider list`, `exporter`). `--provider NESO` adds GB DNO regions;
everything else is handed to the `grid-intensity` binary unchanged. The binary is downloaded and
checked on first use, so there's nothing else to install.

```
deno run -A jsr:@web-components/grid-aware-cli --provider NESO --location 13
npx jsr run @web-components/grid-aware-cli --provider NESO --location SW1A --window 90   # best time in the next 48h for a 90 minute job
npx jsr run @web-components/grid-aware-cli --location PT                                # plain grid-intensity
```

See [`packages/cli/README.md`](packages/cli/README.md) for locations, defaults, exit codes and how to
update the pinned `grid-intensity` version.

For the same suggested window from the browser package, see
[`getSuggestedWindow`](packages/grid-aware/README.md#suggested-time-to-run-a-job).

### Attribution

Responses include an `attribution` array with the credit text and licence link for each source
used. Keep these with the data if you display or redistribute it.

| `source` | Data | Terms |
| --- | --- | --- |
| `neso` | [NESO Carbon Intensity API](https://carbonintensity.org.uk) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), [terms of use](https://github.com/carbon-intensity/terms/) |
| `electricitymaps` | [Electricity Maps](https://electricitymaps.com) | [Terms of service](https://electricitymaps.com/terms-of-service) |
| `co2js` | Electricity Maps annual averages via [CO2.js](https://www.thegreenwebfoundation.org/co2-js/) | [ODbL](https://opendatacommons.org/licenses/odbl/) |
| `neso-data-portal` | [NESO 14-day wind forecast](https://www.neso.energy/data-portal/14-days-ahead-wind-forecasts) | [NESO Open Data Licence](https://www.neso.energy/data-portal/neso-open-licence) |
| `bmrs` | [Elexon BMRS](https://bmrs.elexon.co.uk) | [BMRS data licence](https://www.elexon.co.uk/bsc/data/balancing-mechanism-reporting-agent/copyright-licence-bmrs-data/) |

### Deploying

```
cd worker
npx wrangler login                        # once
npx wrangler secret put ELECTRICITY_MAPS_TOKEN
npx wrangler secret put ALLOWED_ORIGINS
npx wrangler deploy
```

If you add a custom domain via a `routes` entry in `wrangler.toml`, also set `workers_dev = true`
explicitly - otherwise Wrangler disables the `*.workers.dev` subdomain as soon as any route is
declared. The same `routes` entry also changes what `wrangler dev` reports as the request origin
locally (it simulates the configured hostname), so local testing against `localhost` can behave
differently once a custom domain is configured.

### Publishing the browser package and CLI

Requires the `web-components` scope on jsr.io and that scope's GitHub repo linked as a Trusted
Publisher. Publishing is automatic: bump the version in root `package.json` and push to `main` (see
Versioning below) - CI tags the release, and `npx jsr publish` runs from there. To publish locally
instead:

```
cd packages/grid-aware
npx jsr publish
```

The CLI publishes the same way as `@web-components/grid-aware-cli` (it needs its own JSR package
under the scope and the same Trusted Publisher link). JSR gets the bundled `dist/cli.js`, so run
`npm run build:cli` before `npx jsr publish` in `packages/cli`.

## Versioning

Root `package.json`'s `version` is the single source of truth for the whole repo. `npm run
generate` (run in CI, and in the pre-commit hook) copies it into `worker/package.json`,
`packages/grid-aware/package.json`, `packages/grid-aware/jsr.json`, `packages/cli/package.json` and
`packages/cli/jsr.json` via `scripts/sync-version.mjs`;
the OpenAPI `info.version` in `worker/src/app.ts` reads `worker/package.json` directly. So bumping
the version only means editing root `package.json` and committing the files the pre-commit hook
regenerates. Pushing that to `main` makes CI's `release` job cut the matching git tag / GitHub
release automatically, which triggers the JSR publishes.

## License

[MIT](LICENSE)

Data sources have their own terms; see [Attribution](#attribution).
