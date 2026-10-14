'use strict';
// RxNorm path-to-ingredient viewer. No dependencies: Node's built-in http server.
//
//   npm start                 then open http://127.0.0.1:4173
//   PORT=5000 npm start       to use another port
//
// The server listens on 127.0.0.1 only, unless HOST says otherwise (the Docker image sets
// HOST=0.0.0.0 and publishes the port on the host's 127.0.0.1 only). The first tab needs only data/graph.json. The
// "Drug types" and "RxNav search" tabs read the rxnorm schema through psql, read-only:
//   RXNORM_APP_DB_URL   default postgresql://omop_agent_ro@localhost:5432/ohdsi_learning
//   PSQL_BIN            default psql (on PATH)

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { loadGraph, termTypes, describe } = require('./lib/graph');
const { createPsqlBackend, InputError, DatabaseError } = require('./lib/db');
const concepts = require('./lib/concepts');

const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
                '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'",
};

function send(res, status, body, type) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SECURITY });
  res.end(body);
}
const sendJson = (res, status, value) => send(res, status, JSON.stringify(value), 'application/json; charset=utf-8');

function createHandler(graph = loadGraph(), backend = createPsqlBackend()) {
  const known = new Set(graph.data.nodes.map((node) => node.tty));

  // The endpoints that read the database. Each returns a value, or null for "not found".
  const database = {
    '/api/concepts': (q) => concepts.findDrugs(backend, graph, q.get('q'), { contains: q.get('contains') === '1' }),
    '/api/concept-path': (q) => concepts.conceptPath(backend, graph, q.get('rxcui')),
    '/api/rxnav/search': (q) => concepts.resolve(backend, q.get('q')),
    '/api/rxnav/related': (q) => concepts.allRelated(backend, graph, q.get('rxcui'), { activeOnly: q.get('obsolete') !== '1' }),
  };
  async function answer(res, work) {
    try {
      const value = await work();
      if (value === null) return sendJson(res, 404, { error: 'No RxNorm concept has that RXCUI' });
      return sendJson(res, 200, value);
    } catch (error) {
      if (error instanceof InputError) return sendJson(res, 400, { error: error.message });
      if (error instanceof DatabaseError) return sendJson(res, 503, { error: error.message });
      console.error(error);
      return sendJson(res, 500, { error: 'Unexpected error; see the server log' });
    }
  }

  return function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Only GET is supported' });
    const url = new URL(req.url, 'http://localhost');

    if (url.pathname === '/api/term-types') {
      return sendJson(res, 200, { release: graph.data.release, termTypes: termTypes(graph) });
    }
    if (url.pathname === '/api/path') {
      const from = (url.searchParams.get('from') || '').toUpperCase();
      const mode = url.searchParams.get('mode') === 'all' ? 'all' : 'default';
      if (!known.has(from)) return sendJson(res, 404, { error: `Unknown term type: ${from || '(none given)'}` });
      return sendJson(res, 200, describe(graph, from, mode));
    }
    if (database[url.pathname]) return answer(res, () => database[url.pathname](url.searchParams));
    if (url.pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'No such endpoint' });

    // Static files, confined to the public folder.
    // Browsers ask for /favicon.ico on their own; give them the PNG.
    const asked = url.pathname === '/favicon.ico' ? '/favicon-32.png' : url.pathname;
    const relative = asked === '/' ? 'index.html' : decodeURIComponent(asked.slice(1));
    const file = path.resolve(PUBLIC, relative);
    if (!file.startsWith(PUBLIC + path.sep) || !TYPES[path.extname(file)]) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
    fs.readFile(file, (error, body) => {
      if (error) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      return send(res, 200, body, TYPES[path.extname(file)]);
    });
    return undefined;
  };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 4173;
  const host = process.env.HOST || '127.0.0.1';
  const server = http.createServer(createHandler());
  server.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Try: PORT=${port + 1} npm start` : error.message);
    process.exit(1);
  });
  server.listen(port, host, () => console.log(`RxNorm path-to-ingredient viewer: http://127.0.0.1:${port}`));
}

module.exports = { createHandler };
