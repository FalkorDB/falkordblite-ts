# falkordblite

[![CI](https://github.com/FalkorDB/falkordblite-ts/actions/workflows/ci.yml/badge.svg)](https://github.com/FalkorDB/falkordblite-ts/actions/workflows/ci.yml)
[![Coverage](https://codecov.io/gh/FalkorDB/falkordblite-ts/branch/main/graph/badge.svg)](https://codecov.io/gh/FalkorDB/falkordblite-ts)
[![npm version](https://img.shields.io/npm/v/falkordblite.svg)](https://www.npmjs.com/package/falkordblite)
[![license](https://img.shields.io/github/license/falkordb/falkordblite-ts.svg)](https://github.com/FalkorDB/falkordblite-ts/blob/main/LICENSE)
[![node](https://img.shields.io/node/v/falkordblite.svg)](package.json)

Embedded FalkorDB for Node.js/TypeScript. Zero-config graph database that runs
locally (valkey-server + FalkorDB module) and connects over a Unix socket.

## Quick start

```ts
import { FalkorDB } from 'falkordblite';

const db = await FalkorDB.open();
await db.selectGraph('quickstart').query('RETURN 1');
await db.close();
```

## Installation

Requires Node.js 22 or later.

```bash
npm install falkordblite
```

The package uses the newer of `valkey-server` on your `PATH` and the pre-built
Valkey binary in the platform package (the system binary wins ties), so an
older system Valkey does not block the module and an older bundle does not
replace a newer system Valkey. It uses a bundled FalkorDB module only when its
release matches the configured version; otherwise, it downloads the requested
module.

The platform packages bundle Valkey 9.2.2 and FalkorDB 6.4.0.

Valkey 9.2.2 cannot load RDB snapshots written by the previously bundled Redis
8.10.3. To open an existing persistent directory, continue using Redis 8.10.3
by passing its executable through the deprecated `redisServerPath` option:

```ts
const db = await FalkorDB.open({
  path: './existing-data',
  redisServerPath: '/path/to/redis-server',
});
```

Do not open and save that directory with Valkey 9.2.2; its RDB format is
incompatible. Keep a backup before switching engines.

If you also want to connect to remote servers, install the upstream client:

```bash
npm install falkordb
```

## Examples

See the `examples/` directory:

- `basic.ts` - minimal usage
- `persistence.ts` - durable data with a path
- `multiple-graphs.ts` - isolated graphs in one DB
- `migration.ts` - 1-line change to remote
- `graphrag-example.ts` - use with GraphRAG tooling

## API reference

### `FalkorDB.open(options?)`

Create a new embedded FalkorDB instance. This resolves binaries, generates a
valkey.conf, starts a local valkey-server process, and connects a falkordb client.

Returns: `Promise<FalkorDB>`

### `FalkorDB` instance methods

- `selectGraph(graphId: string): Graph`
- `list(): Promise<string[]>`
- `info(section?: string): Promise<unknown>` (Redis INFO output)
- `configGet(configKey: string): Promise<unknown>`
- `configSet(configKey: string, value: number | string): Promise<void>`
- `close(): Promise<void>`

### `FalkorDB` getters

- `socketPath: string` - Unix socket path for the embedded server
- `pid: number | undefined` - valkey-server PID
- `isRunning: boolean` - whether the server is still alive

### Graph API (from `falkordb`)

`selectGraph()` returns the exact `Graph` type from the `falkordb` package, and
its methods follow the upstream v7 client API. Compared with v6, query replies
expose `stats` and optional `headers` instead of raw `metadata` lines,
`explain()` and `profile()` return an `ExecutionPlan`, `copy()` returns the new
`Graph`, and vector index creation takes an options object. See the upstream
[v6-to-v7 migration guide](https://github.com/FalkorDB/falkordb-ts/blob/7.1.1/MIGRATION.md)
for details. The client version is independent of the embedded FalkorDB module version.

### Advanced exports

The package also exports internal building blocks for advanced usage:

- `ConfigGenerator`, `ServerManager`, `BinaryManager`
- `registerServer`, `unregisterServer`

These are not required for normal usage but can help with custom embedding.

## Configuration options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `path` | `string` | temp dir | Data directory for persistence. If set, periodic snapshots are enabled. |
| `valkeyServerPath` | `string` | auto | Custom valkey-server binary path. |
| `redisServerPath` | `string` | auto | Deprecated alias for `valkeyServerPath`. |
| `modulePath` | `string` | auto | Custom FalkorDB module (.so) path. |
| `maxMemory` | `string` | unset | Redis maxmemory, e.g. `"256mb"`. |
| `logLevel` | `'debug' \| 'verbose' \| 'notice' \| 'warning'` | unset | Redis log level. |
| `logFile` | `string` | stdout | Redis log file path. |
| `timeout` | `number` | `10000` | Startup timeout in milliseconds. |
| `additionalConfig` | `Record<string, string>` | none | Extra valkey.conf key/value pairs. |
| `falkordbVersion` | `string` | `v6.4.0` | FalkorDB module release tag to download. |
| `inheritStdio` | `boolean` | `false` | Pipe valkey-server stdout/stderr to the parent. |

Tip: use `additionalConfig` to set a TCP port (for external tools) by adding
`{ port: '6379' }`.

Downloaded modules are cached per release. A custom `modulePath` takes
precedence over `falkordbVersion`.

### Upgrading persisted data

Back up existing data before upgrading. FalkorDB 6.4.0 loads data saved by
6.2.x and rebuilds range indexes automatically when a graph loads. Graphs
with more than 65,535 relationship types cannot be loaded by 6.4.0. For
upgrades from 4.x and other behavior changes, see the
[6.4.0 upgrade notes](https://github.com/FalkorDB/FalkorDB/releases/tag/v6.4.0#upgrade-notes).

## Migration guide (embedded -> remote)

Your graph code stays the same. Only the import and connection line changes:

```ts
// Embedded
import { FalkorDB } from 'falkordblite';
const db = await FalkorDB.open();

// Remote (falkordb-ts)
import { FalkorDB } from 'falkordb';
const db = await FalkorDB.connect({
  socket: { host: '127.0.0.1', port: 6379 },
});
```

## Platform support

| Platform | Status |
| --- | --- |
| Linux x64 | ✅ Fully supported (pre-built module available) |
| macOS arm64 | ✅ Fully supported (pre-built module available) |
| macOS x64 | Use system valkey-server + custom module path |
| Windows | Use WSL2 or a remote server |

## Troubleshooting

See [TROUBLESHOOTING.md](TROUBLESHOOTING.md) for common issues and fixes.

## Contributing

Contributions are welcome. Please open an issue for major changes, and ensure
`npm run lint && npm test && npm run build` passes before submitting a PR.

When changing the bundled Valkey or FalkorDB version, run
`packages/update-license-files.sh <valkey_version> <falkordb_version>` (requires
FalkorDB >= v6.2.0, Python >= 3.9, and Cargo >= 1.85.0, the
minimum tested for the edition-2024 manifests) and update
`LICENSE`, `NOTICE`, and this README in the same PR. When the macOS asset's
toolchain changes, also set `MACOS_LLVM_VERSION` and `MACOS_OPENSSL_VERSION`;
when the Linux asset's toolchain changes, set `LINUX_LLVM_VERSION`. Use the
versions recorded by the respective builds and regenerate the platform notices.
The publish workflow and notice generator read
`packages/toolchain-versions.json`; add a reviewed mapping there before using a
new FalkorDB release. After publishing platform packages, update the exact
`@falkordblite/linux-x64` and `@falkordblite/darwin-arm64` versions in
`package.json`, then run `npm install --package-lock-only` and commit both
manifest and lockfile updates.
If the asset's Rust toolchain changes, also update `rust_license_source_ref` in
`packages/update-license-files.sh` before regenerating notices; it pins the
Rust standard-library license and attribution sources.

## License

falkordblite consists of components under different licenses. Where a
component is offered under more than one license, you choose the license that
applies to your use.

| Component | Where it comes from | License |
| --- | --- | --- |
| falkordblite wrapper (this package) | `falkordblite` | MIT — see [LICENSE](LICENSE) |
| Valkey server (`valkey-server`) | bundled in `@falkordblite/linux-x64` / `@falkordblite/darwin-arm64` | BSD-3-Clause — [full text](https://github.com/valkey-io/valkey/blob/9.2.2/COPYING) |
| FalkorDB module (`falkordb.so`, v6.2.0+) | bundled in the platform packages, or downloaded by `postinstall` | SSPLv1 or AGPLv3 (licensee's choice) — [LICENSE](https://github.com/FalkorDB/FalkorDB/blob/v6.4.0/LICENSE), [SSPL](https://github.com/FalkorDB/FalkorDB/blob/v6.4.0/LICENSE-SSPL), [AGPL](https://github.com/FalkorDB/FalkorDB/blob/v6.4.0/LICENSE-AGPL) |

The `falkordblite` package itself contains no Valkey or FalkorDB binaries; it
runs `valkey-server` as a separate process and talks to it over a socket. Each
platform package ships the full license texts, a `NOTICE` listing the exact
bundled versions and source locations, and `THIRD-PARTY-NOTICES.txt` with
notices for embedded dependencies. See also [NOTICE](NOTICE). A
`valkey-server` found on your `PATH` is governed by the license under which you
obtained it.
