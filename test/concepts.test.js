'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { literal, containsPattern, integer, intArray, parseCsv, InputError, DatabaseError } = require('../lib/db');
const { loadGraph, toSteps } = require('../lib/graph');
const concepts = require('../lib/concepts');
const { createHandler } = require('../server');

const graph = loadGraph();

// A backend that records each statement and answers from a list of canned results.
function fakeBackend(answers) {
  const seen = [];
  return {
    seen,
    async queryMany(statements) {
      return statements.map((sql) => {
        seen.push(sql);
        const next = answers.shift();
        if (next instanceof Error) throw next;
        return next || [];
      });
    },
  };
}

function request(handler, url) {
  return new Promise((resolve) => {
    const res = {
      status: 0,
      writeHead(status) { this.status = status; },
      end(body) { resolve({ status: this.status, body: JSON.parse(body.toString()) }); },
    };
    handler({ method: 'GET', url }, res);
  });
}

test('text typed by the user is quoted, never spliced in raw', () => {
  assert.equal(literal("O'Brien"), "'O''Brien'");
  assert.equal(literal("x'; DROP TABLE rxnorm.rxnconso; --"), "'x''; DROP TABLE rxnorm.rxnconso; --'");
  assert.equal(containsPattern('50%_a\\b'), "'%50\\%\\_a\\\\b%'");
  assert.throws(() => literal('a\0b'), InputError);
});

test('RXCUIs must be positive integers that fit the column', () => {
  assert.equal(integer('860975'), 860975);
  for (const bad of ['', 'abc', '1; SELECT 1', '-4', '0', '1.5', '99999999999']) assert.throws(() => integer(bad), InputError, bad);
  assert.equal(intArray([1, 2, 3]), "'{1,2,3}'::int[]");
  assert.throws(() => intArray([1, 'x']), InputError);
});

test('psql CSV output is parsed, including quotes, commas and newlines inside a value', () => {
  const rows = parseCsv('rxcui,str\n1,"a, ""quoted"" name"\n2,"two\nlines"\n3,\n');
  assert.deepEqual(rows, [{ rxcui: '1', str: 'a, "quoted" name' }, { rxcui: '2', str: 'two\nlines' }, { rxcui: '3', str: '' }]);
  assert.deepEqual(parseCsv(''), []);
  assert.deepEqual(parseCsv('rxcui\n'), []);
});

test('drug search: whole name first, hostile text stays inside a literal, rows grouped by term type', async () => {
  const backend = fakeBackend([[], [
    { rxcui: '861007', tty: 'SCD', str: 'metformin hydrochloride 500 MG Oral Tablet', suppress: 'N' },
    { rxcui: '860974', tty: 'SCDC', str: 'metformin hydrochloride 500 MG', suppress: 'N' },
    { rxcui: '861008', tty: 'SBD', str: 'metformin hydrochloride 500 MG Oral Tablet [Glucophage]', suppress: 'O' },
  ]]);
  const found = await concepts.findDrugs(backend, graph, "metformin 500 x'y");
  assert.equal(found.by, 'part of a name');
  assert.deepEqual(found.concepts.map((concept) => concept.tty), ['SCDC', 'SCD', 'SBD']);
  assert.deepEqual(found.termTypes, ['SCDC', 'SCD', 'SBD']);
  assert.equal(found.concepts[0].short, 'Clinical drug component');
  const [exact, partial] = backend.seen;
  assert.match(exact, /lower\(s\.str\) = lower\('metformin 500 x''y'\)/);
  assert.equal((partial.match(/ILIKE/g) || []).length, 3);
  assert.match(partial, /'%x''y%'/);
  assert.equal(found.sql, partial);
  assert.ok(!/c\.tty = /.test(partial), 'no term type filter: every term type is searched');
  assert.equal((partial.match(/sab = 'RXNORM'/g) || []).length, 2);
});

test('drug search: an exact name wins; contains mode skips it; digits are an RXCUI', async () => {
  const metformin = [{ rxcui: '6809', tty: 'IN', str: 'metformin', suppress: 'N' }];
  const exact = fakeBackend([metformin, [...metformin, { rxcui: '235743', tty: 'PIN', str: 'metformin hydrochloride', suppress: 'N' }]]);
  const one = await concepts.findDrugs(exact, graph, 'Metformin');
  assert.equal(one.by, 'exact name');
  assert.equal(one.concepts.length, 1);
  const wide = fakeBackend([[...metformin, { rxcui: '235743', tty: 'PIN', str: 'metformin hydrochloride', suppress: 'N' }]]);
  const many = await concepts.findDrugs(wide, graph, 'Metformin', { contains: true });
  assert.equal(many.by, 'part of a name');
  assert.equal(many.concepts.length, 2);
  assert.equal(wide.seen.length, 1);
  const byId = fakeBackend([metformin]);
  const id = await concepts.findDrugs(byId, graph, '6809');
  assert.equal(id.by, 'RXCUI');
  assert.match(byId.seen[0], /c\.rxcui = 6809;/);
  await assert.rejects(() => concepts.findDrugs(fakeBackend([]), graph, '   '), InputError);
  await assert.rejects(() => concepts.findDrugs(fakeBackend([]), graph, 'a '.repeat(20)), InputError);
});

test('path SQL names every hop and reads rxnrel right to left', () => {
  const types = graph.data.default_paths.BPCK;
  const { sql, names } = concepts.pathSql(834023, 'Medrol Dosepak', types, toSteps(graph, types));
  assert.deepEqual(names, ['bpck', 'gpck', 'scd', 'scdc', 'ing']);
  for (const rela of ['tradename_of', 'contains', 'consists_of', 'has_ingredient']) assert.match(sql, new RegExp(`rela = '${rela}'`));
  assert.match(sql, /r1\.rxcui2 = bpck\.rxcui/);
  assert.match(sql, /gpck\.rxcui = r1\.rxcui1/);
  assert.match(sql, /WHERE bpck\.rxcui = 834023/);
  assert.ok(!/^\s*(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE)\b/im.test(sql));
});

test('concept path: builds levels and edges from the query rows', async () => {
  const backend = fakeBackend([
    [{ rxcui: '1664321', tty: 'SBD', str: 'Synjardy 5/500', suppress: 'N' }],
    [
      { sbd_rxcui: '1664321', sbd_name: 'Synjardy 5/500', scdc_rxcui: '1664310', scdc_name: 'empagliflozin 5 MG', ing_rxcui: '1545653', ing_name: 'empagliflozin' },
      { sbd_rxcui: '1664321', sbd_name: 'Synjardy 5/500', scdc_rxcui: '860974', scdc_name: 'metformin hydrochloride 500 MG', ing_rxcui: '6809', ing_name: 'metformin' },
    ],
  ]);
  const view = await concepts.conceptPath(backend, graph, '1664321');
  assert.deepEqual(view.types, ['SBD', 'SCDC', 'IN']);
  assert.deepEqual(view.levels.map((level) => level.nodes.length), [1, 2, 2]);
  assert.equal(view.edges.length, 4);
  assert.deepEqual(view.ingredients.map((item) => item.rxcui).sort(), [6809, 1545653].sort());
  assert.ok(view.levels[0].nodes[0].isStart && view.levels[2].nodes.every((node) => node.isTarget));
  assert.equal(backend.seen.length, 2);
  assert.equal(view.sql, backend.seen[1]);
});

test('concept path: unknown RXCUI gives null; a dose form has no path', async () => {
  assert.equal(await concepts.conceptPath(fakeBackend([[]]), graph, 123), null);
  const view = await concepts.conceptPath(fakeBackend([[{ rxcui: '317541', tty: 'DF', str: 'Oral Tablet', suppress: 'N' }], [{ df_rxcui: '317541', df_name: 'Oral Tablet' }]]), graph, 317541);
  assert.equal(view.reachesIngredient, false);
  assert.deepEqual(view.types, ['DF']);
});

test('related concepts: active-only walk adds a suppress filter, and shared prefixes are fetched once', async () => {
  const start = [{ rxcui: '861007', tty: 'SCD', str: 'metformin hydrochloride 500 MG Oral Tablet', suppress: 'N' }];
  const active = fakeBackend([start]);
  const view = await concepts.allRelated(active, graph, 861007);
  assert.equal(view.groups.length, 19);
  assert.equal(view.activeOnly, true);
  const hops = active.seen.filter((sql) => /FROM rxnorm\.rxnrel/.test(sql));
  assert.ok(hops.length > 0 && hops.every((sql) => /c\.suppress = 'N'/.test(sql)));
  assert.equal(new Set(hops).size, hops.length);
  const all = fakeBackend([start]);
  await concepts.allRelated(all, graph, 861007, { activeOnly: false });
  assert.ok(all.seen.filter((sql) => /FROM rxnorm\.rxnrel/.test(sql)).every((sql) => !/suppress/.test(sql)));
});

test('endpoints map problems to the right status', async () => {
  const ok = createHandler(graph, fakeBackend([[{ rxcui: '6809', tty: 'IN', str: 'metformin', suppress: 'N' }], []]));
  const good = await request(ok, '/api/concepts?q=metformin');
  assert.equal(good.status, 200);
  assert.equal(good.body.concepts[0].rxcui, 6809);
  assert.deepEqual(good.body.termTypes, ['IN']);

  const any = createHandler(graph, fakeBackend([]));
  assert.equal((await request(any, '/api/concepts?q=')).status, 400);
  assert.equal((await request(any, '/api/concepts')).status, 400);
  assert.equal((await request(any, '/api/concept-path?rxcui=abc')).status, 400);
  assert.equal((await request(any, '/api/rxnav/related?rxcui=1%3BDROP')).status, 400);
  assert.equal((await request(createHandler(graph, fakeBackend([[]])), '/api/concept-path?rxcui=5')).status, 404);

  const down = createHandler(graph, fakeBackend([new DatabaseError('Postgres is not reachable on this machine. Is the server running?')]));
  const failed = await request(down, '/api/rxnav/search?q=metformin');
  assert.equal(failed.status, 503);
  assert.match(failed.body.error, /not reachable/);
});
