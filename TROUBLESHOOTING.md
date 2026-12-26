# Troubleshooting

## Binary not found

**valkey-server not found**

The package now includes pre-built `valkey-server` binaries for supported platforms
(Linux x64, macOS arm64). If the binary is not found:

- Ensure you're on a supported platform
- If using `--no-optional` during install, the platform-specific packages may not
  have been installed. Re-run `npm install` without that flag
- Install Valkey on your system as a fallback:
  - Ubuntu/Debian: `sudo apt install valkey-server`
  - macOS: `brew install valkey`
- Or pass a custom path:
  ```ts
  const db = await FalkorDB.open({ valkeyServerPath: '/path/to/valkey-server' });
  ```

**FalkorDB module not found**

The package now includes pre-built FalkorDB modules for supported platforms.
If the module is not found:

- Ensure you're on a supported platform
- If using `--no-optional` during install, the platform-specific packages may not
  have been installed. Re-run `npm install` without that flag
- As a fallback, the module will be downloaded from GitHub on first run
- Or pass a custom module path:
  ```ts
  const db = await FalkorDB.open({ modulePath: '/path/to/falkordb.so' });
  ```

## Linux: `GLIBC_2.38' not found

The bundled Linux binaries need glibc 2.38 or later. Check your version with
`ldd --version`.

- Debian 13 (glibc 2.41) and Ubuntu 24.04 (2.39) work
- Debian 12 (2.36) and Ubuntu 22.04 (2.35) are too old
- Alpine uses musl instead of glibc and is not supported

In Docker, choose a Debian 13 image explicitly, such as `node:22-trixie` or
`node:22-trixie-slim`. Some default Node.js images are based on Debian 12.

Installing Valkey yourself is not enough, because the FalkorDB module has the
same requirement.

## Download failures

- Check your network/proxy settings and retry `npm run postinstall`.
- Pin a specific module release via `falkordbVersion`.
- Download the module manually and pass `modulePath`.

## Permission errors (EACCES)

- Ensure the binaries are executable:
  ```bash
  chmod +x /path/to/valkey-server /path/to/falkordb.so
  ```
- Confirm the data directory and temp directory are writable by your user.

## macOS libomp requirement

The FalkorDB module may require OpenMP. Install it via Homebrew:

```bash
brew install libomp
```

## Socket file permission issues

- The Unix socket uses permissions `700` by default.
- Remove stale socket files if needed (e.g., `/tmp/falkordblite-*.sock`).
- Ensure the process runs under the same user that owns the socket path.

## Port conflicts

By default, `falkordblite` disables TCP (`port 0`). If you enable a port via
`additionalConfig`, choose a free port and ensure firewall rules allow it.

## Windows / WSL

Embedded binaries are provided for Linux x64 and macOS arm64 only. On Windows:

- Use WSL2 and the Linux binaries, or
- Run a remote FalkorDB server and connect via the `falkordb` client.

## Tests hang or Jest warns about open handles

If Jest reports open handles, re-run with:

```bash
npm test -- --detectOpenHandles
```
