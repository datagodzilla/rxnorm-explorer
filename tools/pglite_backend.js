'use strict';
// A development backend: runs the app's SQL in the tutorial's in-process Postgres (PGlite)
// instead of the live database. Used to check the queries where localhost:5432 is not reachable.
// It needs tutorial/.work/ (see tutorial/prepare_data.py and `node tutorial/pg_runner.js init`).

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RUNNER = path.join(__dirname, '..', '..', '..', 'tutorial', 'pg_runner.js');

function createPgliteBackend() {
  return {
    name: 'pglite',
    describe: () => 'in-process Postgres (PGlite), RxNorm rows only',
    async queryMany(statements) {
      if (statements.length === 0) return [];
      const file = path.join(os.tmpdir(), `rxapp-${process.pid}-${Date.now()}.json`);
      fs.writeFileSync(file, JSON.stringify(statements.map((sql, i) => ({ id: String(i), sql: sql.replace(/;\s*$/, '') }))));
      try {
        const out = execFileSync('node', ['--max-old-space-size=8192', RUNNER, 'run', file], { maxBuffer: 256 * 1024 * 1024 });
        return JSON.parse(out).map((result) => {
          if (result.error) throw new Error(result.error);
          return result.rows.map((row) => Object.fromEntries(result.columns.map((name, i) => [name, row[i]])));
        });
      } finally {
        fs.unlinkSync(file);
      }
    },
  };
}

module.exports = { createPgliteBackend };
