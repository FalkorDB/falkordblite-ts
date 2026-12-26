import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ServerManager } from '../src/server-manager';
import { ConfigGenerator } from '../src/config-generator';
import {
  getTestBinaryPaths,
  makeTempDir,
  onCleanup,
  cleanupAll,
} from './helpers';

jest.setTimeout(30_000);

let valkeyServerPath: string;
let falkordbModulePath: string;

beforeAll(async () => {
  const paths = await getTestBinaryPaths();
  valkeyServerPath = paths.valkeyServerPath;
  falkordbModulePath = paths.falkordbModulePath;
});

afterAll(async () => {
  await cleanupAll();
});

/** Create a config + socketPath for a fresh server in the given dbDir. */
function makeConfig(dbDir: string) {
  const gen = new ConfigGenerator({ dbDir, falkordbModulePath });
  return { config: gen.generate(), socketPath: gen.getSocketPath() };
}

describe('ServerManager', () => {
  // -----------------------------------------------------------------------
  // Start and stop
  // -----------------------------------------------------------------------

  describe('start and stop', () => {
    it('starts a server that reports isRunning and has a PID', async () => {
      const dbDir = await makeTempDir();
      const { config, socketPath } = makeConfig(dbDir);

      const server = new ServerManager({ valkeyServerPath, config, socketPath });
      onCleanup(() => server.stop());

      await server.start();

      expect(server.isRunning()).toBe(true);
      expect(server.getPid()).toBeDefined();
      expect(typeof server.getPid()).toBe('number');
      expect(server.socketPath).toBe(socketPath);

      await server.stop();

      expect(server.isRunning()).toBe(false);
    });

    it('explains a glibc mismatch when the server cannot start', async () => {
      const dbDir = await makeTempDir();
      const { config, socketPath } = makeConfig(dbDir);
      const incompatible = join(dbDir, 'valkey-server');
      await writeFile(
        incompatible,
        `#!/bin/sh\necho "libc.so.6: version \\\`GLIBC_2.38' not found" >&2\nexit 1\n`,
        { mode: 0o755 },
      );

      const server = new ServerManager({
        valkeyServerPath: incompatible,
        config,
        socketPath,
      });

      await expect(server.start()).rejects.toThrow(/require glibc 2\.38 or later/);
    });

    it('accepts the deprecated redisServerPath option', async () => {
      const dbDir = await makeTempDir();
      const { config, socketPath } = makeConfig(dbDir);

      const server = new ServerManager({
        redisServerPath: valkeyServerPath,
        config,
        socketPath,
      });
      onCleanup(() => server.stop());

      await server.start();
      expect(server.isRunning()).toBe(true);
      await server.stop();
    });

    it('cleans up the socket file after stop', async () => {
      const dbDir = await makeTempDir();
      const { config, socketPath } = makeConfig(dbDir);

      const server = new ServerManager({ valkeyServerPath, config, socketPath });
      onCleanup(() => server.stop());

      await server.start();
      expect(existsSync(socketPath)).toBe(true);

      await server.stop();
      expect(existsSync(socketPath)).toBe(false);
    });

    it('stop is idempotent — calling twice does not throw', async () => {
      const dbDir = await makeTempDir();
      const { config, socketPath } = makeConfig(dbDir);

      const server = new ServerManager({ valkeyServerPath, config, socketPath });
      onCleanup(() => server.stop());

      await server.start();
      await server.stop();
      await expect(server.stop()).resolves.toBeUndefined();
    });
  });

  // -----------------------------------------------------------------------
  // Stale socket cleanup
  // -----------------------------------------------------------------------

  describe('stale socket cleanup', () => {
    it('removes a stale socket file before starting', async () => {
      const dbDir = await makeTempDir();
      const { config, socketPath } = makeConfig(dbDir);

      // Plant a stale file at the socket path.
      await writeFile(socketPath, 'stale');
      expect(existsSync(socketPath)).toBe(true);

      const server = new ServerManager({ valkeyServerPath, config, socketPath });
      onCleanup(() => server.stop());

      await server.start();
      expect(server.isRunning()).toBe(true);

      await server.stop();
    });
  });

  // -----------------------------------------------------------------------
  // Error handling
  // -----------------------------------------------------------------------

  describe('error handling', () => {
    it('throws when valkey-server binary does not exist', async () => {
      const dbDir = await makeTempDir();
      const { config, socketPath } = makeConfig(dbDir);

      const server = new ServerManager({
        valkeyServerPath: '/nonexistent/valkey-server',
        config,
        socketPath,
        startupTimeoutMs: 3_000,
      });

      await expect(server.start()).rejects.toThrow('Failed to spawn');
    });

    it('reports server output when it exits before becoming ready', async () => {
      const dbDir = await makeTempDir();
      const server = new ServerManager({
        valkeyServerPath: process.execPath,
        config: 'console.log("unsupported graph encoding");',
        socketPath: join(dbDir, 'test.sock'),
        startupTimeoutMs: 3_000,
      });

      await expect(server.start()).rejects.toThrow(
        /exited with code 0 before becoming ready[\s\S]*unsupported graph encoding/,
      );
    });

    it('throws when the loaded module does not exist', async () => {
      const dbDir = await makeTempDir();
      const socketPath = join(dbDir, 'test.sock');

      // Build a config that references a nonexistent module.
      const badConfig = [
        `unixsocket ${socketPath}`,
        'unixsocketperm 700',
        'port 0',
        'bind 127.0.0.1',
        'loadmodule /nonexistent/falkordb.so',
        `dir ${dbDir}`,
        'daemonize no',
      ].join('\n');

      const server = new ServerManager({
        valkeyServerPath,
        config: badConfig,
        socketPath,
        startupTimeoutMs: 5_000,
      });

      await expect(server.start()).rejects.toThrow();
    });
  });

  // -----------------------------------------------------------------------
  // Multiple concurrent servers
  // -----------------------------------------------------------------------

  describe('multiple concurrent servers', () => {
    it('runs two servers at the same time on different sockets', async () => {
      const dbDir1 = await makeTempDir();
      const dbDir2 = await makeTempDir();
      const cfg1 = makeConfig(dbDir1);
      const cfg2 = makeConfig(dbDir2);

      const server1 = new ServerManager({
        valkeyServerPath,
        config: cfg1.config,
        socketPath: cfg1.socketPath,
      });
      const server2 = new ServerManager({
        valkeyServerPath,
        config: cfg2.config,
        socketPath: cfg2.socketPath,
      });
      onCleanup(() => server1.stop());
      onCleanup(() => server2.stop());

      await Promise.all([server1.start(), server2.start()]);

      expect(server1.isRunning()).toBe(true);
      expect(server2.isRunning()).toBe(true);
      expect(server1.getPid()).not.toBe(server2.getPid());
      expect(server1.socketPath).not.toBe(server2.socketPath);

      await Promise.all([server1.stop(), server2.stop()]);

      expect(server1.isRunning()).toBe(false);
      expect(server2.isRunning()).toBe(false);
    });
  });

  // -----------------------------------------------------------------------
  // SHUTDOWN SAVE
  // -----------------------------------------------------------------------

  describe('save on shutdown', () => {
    it('stops cleanly with save=true', async () => {
      const dbDir = await makeTempDir();
      const { config, socketPath } = makeConfig(dbDir);

      const server = new ServerManager({ valkeyServerPath, config, socketPath });
      onCleanup(() => server.stop());

      await server.start();
      await server.stop(true); // SHUTDOWN SAVE

      expect(server.isRunning()).toBe(false);
    });
  });
});
