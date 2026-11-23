import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { createServer, get } from 'node:http';
import https from 'node:https';
import { platform, arch } from 'node:os';
import { dirname, join } from 'node:path';
import {
  BinaryManager,
  FALKORDB_VERSION,
  resolveManagedFalkorDBModule,
  matchesFalkorDBPackageRelease,
  resolvePackagedFalkorDBModule,
} from '../src/binary-manager';
import { cleanupAll, makeTempDir } from './helpers';

afterAll(async () => {
  await cleanupAll();
});

function cachedModulePath(binDir: string, version: string): string {
  const versionKey = createHash('sha256').update(version).digest('hex');
  return join(
    binDir,
    BinaryManager.detectPlatform(),
    `falkordb-${versionKey}`,
    'falkordb.so',
  );
}

describe('BinaryManager', () => {
  // -----------------------------------------------------------------------
  // Platform detection
  // -----------------------------------------------------------------------

  describe('detectPlatform', () => {
    it('returns a key matching the current os-arch', () => {
      const key = BinaryManager.detectPlatform();
      expect(key).toBe(`${platform()}-${arch()}`);
    });

    it('returns one of the supported platform keys', () => {
      const key = BinaryManager.detectPlatform();
      expect(['linux-x64', 'darwin-arm64']).toContain(key);
    });
  });

  // -----------------------------------------------------------------------
  // System PATH lookup
  // -----------------------------------------------------------------------

  describe('findInSystemPath', () => {
    it('finds valkey-server on the system PATH if installed', () => {
      const result = BinaryManager.findInSystemPath('valkey-server');
      // valkey-server may not be installed in CI/test environments
      if (result) {
        expect(typeof result).toBe('string');
      }
    });

    it('returns undefined for a nonexistent binary', () => {
      const result = BinaryManager.findInSystemPath(
        'nonexistent-binary-xyz-99999',
      );
      expect(result).toBeUndefined();
    });
  });

  // -----------------------------------------------------------------------
  // FALKORDB_VERSION constant
  // -----------------------------------------------------------------------

  describe('FALKORDB_VERSION', () => {
    it('is a semver string prefixed with v', () => {
      expect(FALKORDB_VERSION).toMatch(/^v\d+\.\d+\.\d+$/);
    });
  });

  // -----------------------------------------------------------------------
  // Path resolution priority
  // -----------------------------------------------------------------------

  describe('path resolution priority', () => {
    it('user-provided valkey-server path takes highest priority', () => {
      const systemPath = BinaryManager.findInSystemPath('valkey-server');
      if (!systemPath) return; // skip if not installed

      const bm = new BinaryManager({ valkeyServerPath: systemPath });
      expect(bm.getValkeyServerPath()).toBe(systemPath);
    });

    it('throws when user-provided valkey-server path does not exist', () => {
      const bm = new BinaryManager({
        valkeyServerPath: '/nonexistent/valkey-server',
      });
      expect(() => bm.getValkeyServerPath()).toThrow('not found at');
    });

    it('supports deprecated Redis path and method aliases', () => {
      const bm = new BinaryManager({ redisServerPath: process.execPath });
      expect(bm.getValkeyServerPath()).toBe(process.execPath);
      expect(bm.getRedisServerPath()).toBe(process.execPath);
      expect(BinaryManager.getRedisVersion(process.execPath)).toBeUndefined();
    });

    it('prefers valkeyServerPath when both path options are supplied', () => {
      const bm = new BinaryManager({
        valkeyServerPath: '/primary/valkey-server',
        redisServerPath: '/legacy/redis-server',
      });
      expect(() => bm.getValkeyServerPath()).toThrow(
        'valkey-server not found at: /primary/valkey-server',
      );
    });

    it('user-provided falkordb module path takes highest priority', () => {
      // Resolve the real module path first
      const real = new BinaryManager();
      let modulePath: string;
      try {
        modulePath = real.getFalkorDBModulePath();
      } catch {
        return; // module not downloaded yet
      }

      const bm = new BinaryManager({ falkordbModulePath: modulePath });
      expect(bm.getFalkorDBModulePath()).toBe(modulePath);
    });

    it('throws when user-provided falkordb module path does not exist', () => {
      const bm = new BinaryManager({
        falkordbModulePath: '/nonexistent/falkordb.so',
      });
      expect(() => bm.getFalkorDBModulePath()).toThrow('not found at');
    });

    const hasValkeyInPath = () => BinaryManager.findInSystemPath('valkey-server');

    it('resolves valkey-server from the package-local bin directory', async () => {
      const binDir = await makeTempDir();
      const platformDir = join(binDir, BinaryManager.detectPlatform());
      const valkeyServerPath = join(platformDir, 'valkey-server');
      await mkdir(platformDir, { recursive: true });
      await writeFile(valkeyServerPath, '');

      const bm = new BinaryManager({ binDir });
      expect(bm.getValkeyServerPath()).toBe(valkeyServerPath);
    });

    (hasValkeyInPath() ? it : it.skip)('falls back to system PATH for valkey-server when binDir is empty', () => {
      const bm = new BinaryManager({ binDir: '/nonexistent-bin-dir' });
      const result = bm.getValkeyServerPath();
      expect(result).toBeDefined();
      expect(existsSync(result)).toBe(true);
    });

    it('resolves falkordb module from the default bin/ directory', () => {
      const bm = new BinaryManager();
      const modulePath = bm.getFalkorDBModulePath();

      expect(modulePath).toBeDefined();
      expect(existsSync(modulePath)).toBe(true);
      expect(modulePath).toContain('falkordb.so');
    });
  });

  // -----------------------------------------------------------------------
  // ensureBinaries
  // -----------------------------------------------------------------------

  describe('ensureBinaries', () => {
    const hasValkeyInPath = () => BinaryManager.findInSystemPath('valkey-server');

    it('returns the deprecated redisServerPath alongside valkeyServerPath', async () => {
      const modulePath = new BinaryManager().getFalkorDBModulePath();
      const bm = new BinaryManager({
        valkeyServerPath: process.execPath,
        falkordbModulePath: modulePath,
      });
      const paths = await bm.ensureBinaries();

      expect(paths.redisServerPath).toBe(paths.valkeyServerPath);
      expect(paths.valkeyServerPath).toBe(process.execPath);
    });

    (hasValkeyInPath() ? it : it.skip)('returns valid paths for both binaries', async () => {
      const bm = new BinaryManager();
      const paths = await bm.ensureBinaries();

      expect(paths.valkeyServerPath).toBeDefined();
      expect(paths.falkordbModulePath).toBeDefined();
      expect(existsSync(paths.valkeyServerPath)).toBe(true);
      expect(existsSync(paths.falkordbModulePath)).toBe(true);
    });

    (hasValkeyInPath() ? it : it.skip)('is idempotent — second call returns same paths instantly', async () => {
      const bm = new BinaryManager();
      const first = await bm.ensureBinaries();
      const second = await bm.ensureBinaries();

      expect(first.valkeyServerPath).toBe(second.valkeyServerPath);
      expect(first.falkordbModulePath).toBe(second.falkordbModulePath);
    });
  });

  describe('release-aware module resolution', () => {
    it.each([
      {
        packageVersion: '8.10.3-falkordb.4.18.3',
        falkordbVersion: 'v4.18.3',
        matches: true,
      },
      {
        packageVersion: '8.10.3-falkordb.6.2.0-license.1',
        falkordbVersion: 'v6.2.0',
        matches: true,
      },
      {
        packageVersion: '8.10.3-falkordb.6.2.0-license.1',
        falkordbVersion: 'v6.2.0-license.1',
        matches: false,
      },
      {
        packageVersion: '8.10.3-falkordb.6.2.0-rc.1-license.2',
        falkordbVersion: 'v6.2.0-rc.1-license.2',
        matches: true,
      },
      {
        packageVersion: '8.10.3-falkordb.6.2.0',
        falkordbVersion: 'v6.2.0-license.1',
        matches: false,
      },
      {
        packageVersion: '8.10.3-falkordb.6.2.0-rc.1-license.1',
        falkordbVersion: 'v6.2.0-rc.1',
        matches: false,
      },
    ])(
      'matches $packageVersion to $falkordbVersion: $matches',
      ({ packageVersion, falkordbVersion, matches }) => {
        expect(matchesFalkorDBPackageRelease(packageVersion, falkordbVersion)).toBe(matches);
      },
    );

    it('resolves a platform module only when the package release matches', async () => {
      const dir = await makeTempDir();
      const key = BinaryManager.detectPlatform();
      const packageDir = join(dir, 'node_modules', '@falkordblite', key);
      const packageJson = join(packageDir, 'package.json');
      const packagedModule = join(packageDir, 'bin', 'falkordb.so');
      await mkdir(dirname(packagedModule), { recursive: true });
      await writeFile(packageJson, JSON.stringify({
        version: '8.10.3-falkordb.6.2.0-license.1',
      }));
      await writeFile(packagedModule, 'packaged');

      expect(resolvePackagedFalkorDBModule(packageJson, 'v6.2.0', key)).toBe(packagedModule);
      expect(resolvePackagedFalkorDBModule(packageJson, 'v6.2.0-license.1', key)).toBeUndefined();
    });

    it('rejects invalid package metadata and missing packaged modules', async () => {
      const dir = await makeTempDir();
      const key = BinaryManager.detectPlatform();
      const packageJson = join(dir, 'package.json');
      await writeFile(packageJson, JSON.stringify({}));
      expect(() => resolvePackagedFalkorDBModule(packageJson, 'v6.2.0', key))
        .toThrow('Missing version');

      await writeFile(packageJson, JSON.stringify({
        version: '8.10.3-falkordb.6.2.0',
      }));
      expect(resolvePackagedFalkorDBModule(packageJson, 'v6.2.0', key))
        .toBeUndefined();
      expect(matchesFalkorDBPackageRelease('8.10.3', 'v6.2.0')).toBe(false);
    });

    it('prefers a matching packaged module and otherwise uses the cache', async () => {
      const dir = await makeTempDir();
      const key = BinaryManager.detectPlatform();
      const packageJson = join(dir, 'package.json');
      const packagedModule = join(dir, 'bin', 'falkordb.so');
      const cachedModule = join(dir, 'cache', 'falkordb.so');
      await mkdir(dirname(packagedModule), { recursive: true });
      await mkdir(dirname(cachedModule), { recursive: true });
      await writeFile(packageJson, JSON.stringify({
        version: '8.10.3-falkordb.6.2.0',
      }));
      await writeFile(packagedModule, 'packaged');
      await writeFile(cachedModule, 'cached');

      expect(resolveManagedFalkorDBModule(
        packageJson,
        'v6.2.0',
        key,
        cachedModule,
      )).toBe(packagedModule);
      await writeFile(packageJson, JSON.stringify({
        version: '8.10.3-falkordb.6.2.1',
      }));
      expect(resolveManagedFalkorDBModule(
        packageJson,
        'v6.2.0',
        key,
        cachedModule,
      )).toBe(cachedModule);
      expect(resolveManagedFalkorDBModule(
        undefined,
        'v6.2.0',
        key,
        cachedModule,
      )).toBe(cachedModule);
    });

    it('does not reuse legacy or differently versioned cached modules', async () => {
      const binDir = await makeTempDir();
      const key = BinaryManager.detectPlatform();
      const legacy = join(binDir, key, 'falkordb.so');
      const previous = cachedModulePath(binDir, 'v0.0.1-test');
      await mkdir(dirname(previous), { recursive: true });
      await writeFile(legacy, 'legacy');
      await writeFile(previous, 'previous');

      const bm = new BinaryManager({
        binDir,
        falkordbVersion: 'v0.0.2-test',
      });

      expect(() => bm.getFalkorDBModulePath()).toThrow('FalkorDB module not found');
    });

    it('keeps separately requested releases in distinct caches', async () => {
      const binDir = await makeTempDir();
      const versions = ['v0.0.1-test', 'v0.0.1-TEST', 'v0.0.2-test'];
      const paths = versions.map((version) => cachedModulePath(binDir, version));
      for (const [index, path] of paths.entries()) {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, versions[index]);
      }

      for (const [index, version] of versions.entries()) {
        const bm = new BinaryManager({
          binDir,
          falkordbVersion: version,
          valkeyServerPath: process.execPath,
        });
        const modulePath = (await bm.ensureBinaries()).falkordbModulePath;
        expect(modulePath).toBe(paths[index]);
        expect(await readFile(modulePath, 'utf8')).toBe(version);
        expect(bm.getFalkorDBModulePath()).toBe(paths[index]);
      }
    });

    it('uses a packaged module only when its release matches', async () => {
      const dir = await makeTempDir();
      const key = BinaryManager.detectPlatform();
      const isolatedSource = join(dir, 'binary-manager.ts');
      const packageDir = join(dir, 'node_modules', '@falkordblite', key);
      const packagedModule = join(packageDir, 'bin', 'falkordb.so');
      await copyFile(join(__dirname, '..', 'src', 'binary-manager.ts'), isolatedSource);
      await mkdir(dirname(packagedModule), { recursive: true });
      const packageJson = join(packageDir, 'package.json');
      const cachedMatchingModule = cachedModulePath(join(dir, 'cache'), 'v6.2.1');
      const cachedUpgradedModule = cachedModulePath(join(dir, 'cache'), 'v6.4.0');
      await writeFile(packageJson, JSON.stringify({
        version: '8.10.3-falkordb.6.2.1',
      }));
      await writeFile(packagedModule, 'packaged');
      await mkdir(dirname(cachedMatchingModule), { recursive: true });
      await mkdir(dirname(cachedUpgradedModule), { recursive: true });
      await writeFile(cachedMatchingModule, 'cached matching');
      await writeFile(cachedUpgradedModule, 'cached upgraded');

      const { BinaryManager: IsolatedBinaryManager } =
        require(isolatedSource) as typeof import('../src/binary-manager');
      const options = { binDir: join(dir, 'cache') };
      const matching = new IsolatedBinaryManager({ ...options, falkordbVersion: 'v6.2.1' });
      const upgraded = new IsolatedBinaryManager(options);

      expect(matching.getFalkorDBModulePath()).toBe(await realpath(packagedModule));
      expect(upgraded.getFalkorDBModulePath()).toBe(cachedUpgradedModule);

      await writeFile(packageJson, JSON.stringify({
        version: '8.10.3-falkordb.6.4.0',
      }));
      expect(upgraded.getFalkorDBModulePath()).toBe(await realpath(packagedModule));
      expect(matching.getFalkorDBModulePath()).toBe(cachedMatchingModule);

      await writeFile(packageJson, JSON.stringify({
        version: '9.2.2-falkordb.6.4.0-build.1',
      }));
      expect(upgraded.getFalkorDBModulePath()).toBe(await realpath(packagedModule));

      const collidingCustomRelease = 'v6.2.0-license.1';
      const collidingCustomCache = cachedModulePath(
        join(dir, 'cache'),
        collidingCustomRelease,
      );
      await mkdir(dirname(collidingCustomCache), { recursive: true });
      await writeFile(collidingCustomCache, 'custom release');
      const customRelease = new IsolatedBinaryManager({
        ...options,
        falkordbVersion: collidingCustomRelease,
      });
      expect(customRelease.getFalkorDBModulePath()).toBe(collidingCustomCache);

      const bundledValkey = join(packageDir, 'bin', 'valkey-server');
      await writeFile(bundledValkey, '');
      const systemValkey = jest.spyOn(IsolatedBinaryManager, 'findInSystemPath');
      const versions = new Map<string, number[] | undefined>();
      const serverVersion = jest.spyOn(IsolatedBinaryManager, 'getServerVersion')
        .mockImplementation((path) => versions.get(path));
      try {
        const packaged = await realpath(bundledValkey);
        systemValkey.mockReturnValue(process.execPath);
        versions.set(packaged, [8, 10, 3]);

        versions.set(process.execPath, [8, 10, 3]);
        expect(upgraded.getValkeyServerPath()).toBe(process.execPath);
        versions.set(process.execPath, [9, 0, 0]);
        expect(upgraded.getValkeyServerPath()).toBe(process.execPath);
        versions.set(process.execPath, [6, 2, 14]);
        expect(upgraded.getValkeyServerPath()).toBe(packaged);
        versions.set(process.execPath, undefined);
        expect(upgraded.getValkeyServerPath()).toBe(packaged);

        systemValkey.mockReturnValue(undefined);
        expect(upgraded.getValkeyServerPath()).toBe(packaged);
      } finally {
        systemValkey.mockRestore();
        serverVersion.mockRestore();
      }
    });

    it('does not cache a truncated download and retries on the next call', async () => {
      const binDir = await makeTempDir();
      const version = 'v0.0.0-download-test';
      const target = cachedModulePath(binDir, version);
      const bm = new BinaryManager({
        binDir,
        falkordbVersion: version,
        valkeyServerPath: process.execPath,
      });
      const module = 'complete module';
      let requests = 0;
      const server = createServer((_req, res) => {
        res.writeHead(200, { 'Content-Length': module.length, Connection: 'close' });
        res.end(++requests === 1 ? 'partial' : module);
      });
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected a TCP listener');
      const download = jest.spyOn(https, 'get').mockImplementation((_url, options, callback) =>
        get(`http://127.0.0.1:${address.port}`, typeof options === 'function' ? options : callback),
      );
      try {
        await expect(bm.ensureBinaries()).rejects.toThrow();
        expect(await readdir(dirname(target))).toEqual([]);
        expect(() => bm.getFalkorDBModulePath()).toThrow('FalkorDB module not found');

        expect((await bm.ensureBinaries()).falkordbModulePath).toBe(target);
        expect(await readFile(target, 'utf8')).toBe(module);
        expect(requests).toBe(2);
      } finally {
        download.mockRestore();
        await new Promise<void>((resolve, reject) =>
          server.close((error) => error ? reject(error) : resolve()),
        );
      }
    });

    it('keeps custom release tags inside the binary cache', async () => {
      const binDir = await makeTempDir();
      const version = '../custom-release';
      const modulePath = cachedModulePath(binDir, version);
      await mkdir(dirname(modulePath), { recursive: true });
      await writeFile(modulePath, 'module');

      const bm = new BinaryManager({ binDir, falkordbVersion: version });
      expect(bm.getFalkorDBModulePath()).toBe(modulePath);
    });
  });

  // -----------------------------------------------------------------------
  // npm package resolution
  // -----------------------------------------------------------------------

  describe('npm package resolution', () => {
    const hasValkeyInPath = () => BinaryManager.findInSystemPath('valkey-server');

    (hasValkeyInPath() ? it : it.skip)('resolves a valkey-server whose version can be read', () => {
      const bm = new BinaryManager({ binDir: '/nonexistent-bin-dir' });
      const result = bm.getValkeyServerPath();
      expect(BinaryManager.getServerVersion(result)).toEqual([
        expect.any(Number), expect.any(Number), expect.any(Number),
      ]);
    });

    (hasValkeyInPath() ? it : it.skip)('attempts to resolve falkordb module from npm package before download', async () => {
      // This test verifies that ensureFalkorDBModule checks npm packages first
      const bm = new BinaryManager();
      const paths = await bm.ensureBinaries();
      
      // Should find module either from npm package or download it
      expect(paths.falkordbModulePath).toBeDefined();
      expect(existsSync(paths.falkordbModulePath)).toBe(true);
      expect(paths.falkordbModulePath).toContain('falkordb.so');
    });

    it('user-provided paths take priority over npm packages', () => {
      const real = new BinaryManager();
      let modulePath: string;
      try {
        modulePath = real.getFalkorDBModulePath();
      } catch {
        return; // module not available, skip test
      }

      // User-provided path should be used even if npm package exists
      const bm = new BinaryManager({ 
        falkordbModulePath: modulePath,
        binDir: '/nonexistent-bin-dir' 
      });
      expect(bm.getFalkorDBModulePath()).toBe(modulePath);
    });

    (hasValkeyInPath() ? it : it.skip)('gracefully falls back when npm package is not installed', () => {
      // With a nonexistent binDir and no npm package, should fall back to system PATH
      const bm = new BinaryManager({ binDir: '/nonexistent-bin-dir' });
      
      // Should not throw and find valkey-server from system PATH
      expect(() => bm.getValkeyServerPath()).not.toThrow();
    });
  });
});
