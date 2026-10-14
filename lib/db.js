'use strict';
// Read-only access to the RxNorm tables through the psql program. No database driver.
//
// Every statement the app runs is a SELECT that it builds itself. Two further guards:
// the session is forced read-only, and values typed by the user are quoted here.

const { execFile } = require('node:child_process');

class DatabaseError extends Error {}
// Something wrong with what was typed, as opposed to a problem reaching the database.
class InputError extends Error {}

// A text value as a SQL string literal. Postgres uses standard-conforming strings, so
// doubling the quote is the complete escape; NUL cannot appear in a literal at all.
function literal(value) {
  const text = String(value);
  if (text.includes('\0')) throw new InputError('Text contains a NUL character');
  return `'${text.replace(/'/g, "''")}'`;
}

// A "contains" pattern for ILIKE ... ESCAPE '\', with the user's own % and _ made literal.
function containsPattern(term) {
  return literal(`%${String(term).replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`);
}

function integer(value) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0 || number > 2147483647) throw new InputError(`Not a valid RXCUI: ${value}`);
  return number;
}

function intArray(values) {
  return `'{${values.map(integer).join(',')}}'::int[]`;
}

// Minimal RFC 4180 reader for psql --csv output.
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch !== '\r') field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  if (rows.length === 0) return [];
  const [header, ...body] = rows;
  return body.map((values) => Object.fromEntries(header.map((name, i) => [name, values[i] ?? ''])));
}

function explain(stderr) {
  const text = String(stderr || '').trim();
  if (/role ".*" does not exist/.test(text)) return `${text.split('\n')[0]}. Set RXNORM_APP_DB_URL to a role that can read the rxnorm schema.`;
  if (/Connection refused|could not connect|No such file or directory/.test(text)) return 'Postgres is not reachable on this machine. Is the server running?';
  if (/relation "rxnorm\./.test(text) || /schema "rxnorm" does not exist/.test(text)) return 'The rxnorm schema is not loaded in this database.';
  return text.split('\n')[0] || 'The database query failed';
}

function createPsqlBackend(options = {}) {
  const psql = options.psql || process.env.PSQL_BIN || 'psql';
  const url = options.url || process.env.RXNORM_APP_DB_URL || 'postgresql://omop_agent_ro@localhost:5432/ohdsi_learning';
  const env = {
    ...process.env,
    PGOPTIONS: '-c default_transaction_read_only=on -c statement_timeout=20000',
    PGCONNECT_TIMEOUT: '5',
  };
  const run = (sql) => new Promise((resolve, reject) => {
    execFile(psql, ['-X', '-v', 'ON_ERROR_STOP=1', '-d', url, '--csv', '-c', sql],
      { env, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error && error.code === 'ENOENT') return reject(new DatabaseError(`psql was not found (${psql}). Set PSQL_BIN to its full path.`));
        if (error) return reject(new DatabaseError(explain(stderr || error.message)));
        return resolve(parseCsv(stdout));
      });
  });
  return { name: 'psql', describe: () => url.replace(/\/\/([^@/]+)@/, '//$1@'), queryMany: (statements) => Promise.all(statements.map(run)) };
}

module.exports = { DatabaseError, InputError, literal, containsPattern, integer, intArray, parseCsv, createPsqlBackend };
