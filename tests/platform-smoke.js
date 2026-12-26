'use strict';

// Runs the built package against a set of platform binaries, without Jest or
// dev dependencies, so it can run inside a minimal container.
// Usage: node tests/platform-smoke.js <directory with valkey-server and falkordb.so>

const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { FalkorDB } = require('../dist');

async function main() {
  const binDir = resolve(process.argv[2]);
  const path = mkdtempSync(join(tmpdir(), 'falkordblite-smoke-'));
  const options = {
    path,
    valkeyServerPath: join(binDir, 'valkey-server'),
    modulePath: join(binDir, 'falkordb.so'),
  };

  try {
    let db = await FalkorDB.open(options);
    try {
      await db.selectGraph('smoke').query('UNWIND range(1, 100) AS i CREATE (:N {i: i})');
    } finally {
      await db.close();
    }

    // Reopen to check that the data was saved and can be loaded.
    db = await FalkorDB.open(options);
    try {
      const { data } = await db.selectGraph('smoke').query('MATCH (n:N) RETURN sum(n.i) AS total');
      assert.equal(data[0].total, 5050);
    } finally {
      await db.close();
    }
  } finally {
    rmSync(path, { recursive: true, force: true });
  }
  console.log('Platform smoke test passed.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
