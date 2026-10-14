'use strict';
// Concept-level questions, answered from the rxnorm tables: find a drug by name, walk one
// concept to its ingredient, and gather everything related to a concept the way RxNav does.
//
// Every query keeps RxNorm's own rows (sab = 'RXNORM') and reads rxnrel right to left:
// the concept already known is rxcui2, the concept found is rxcui1.

const { InputError, literal, containsPattern, integer, intArray } = require('./db');
const { toSteps } = require('./graph');

const SYNONYMS = "('SY', 'TMSY', 'PSN', 'ET')";
const ALIAS = { IN: 'ing', MIN: 'multi', PIN: 'pin', DF: 'df', DFG: 'dfg' };
const SEARCH_LIMIT = 30;
const PATH_ROW_LIMIT = 400;
const PER_LEVEL = 8;

function words(text) {
  const list = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (list.length === 0) throw new InputError('Type part of a drug name');
  if (list.length > 8 || String(text).length > 200) throw new InputError('That name is too long to search for');
  return list;
}

function aliases(types) {
  const used = new Set();
  return types.map((tty) => {
    const base = ALIAS[tty] || tty.toLowerCase();
    let name = base, n = 2;
    while (used.has(name)) { name = `${base}${n}`; n += 1; }
    used.add(name);
    return name;
  });
}

// One query that walks a concept along its term type's default path to the ingredient.
function pathSql(rxcui, name, types, steps) {
  const names = aliases(types);
  const columns = names.map((alias) => `${alias}.rxcui AS ${alias}_rxcui, ${alias}.str AS ${alias}_name`);
  const lines = [
    `-- From one ${types[0]} concept to its ingredient${types.length > 1 ? `, along RxNav's default path: ${types.join(' => ')}` : ''}.`,
    `-- Tables: rxnorm.rxnconso (names and term types)${steps.length ? ', rxnorm.rxnrel (one join per hop)' : ''}.`,
    "-- sab = 'RXNORM' keeps RxNorm's own rows. An rxnrel row reads right to left:",
    '-- rxcui2 RELA rxcui1, so the concept already known is rxcui2.',
    `SELECT ${columns.join(',\n       ')}`,
    `FROM rxnorm.rxnconso AS ${names[0]}`,
  ];
  steps.forEach((step, i) => {
    const from = names[i], to = names[i + 1];
    lines.push(
      `JOIN rxnorm.rxnrel AS r${i + 1}             -- hop ${i + 1}: ${step.from} ${step.relationship} ${step.to}`,
      `  ON r${i + 1}.rxcui2 = ${from}.rxcui AND r${i + 1}.rela = ${literal(step.relationship)} AND r${i + 1}.sab = 'RXNORM'`,
      `JOIN rxnorm.rxnconso AS ${to}`,
      `  ON ${to}.rxcui = r${i + 1}.rxcui1 AND ${to}.sab = 'RXNORM' AND ${to}.tty = ${literal(step.to)}`,
    );
  });
  lines.push(
    `WHERE ${names[0]}.rxcui = ${integer(rxcui)}      -- ${String(name).replace(/[\r\n]/g, ' ')}`,
    `  AND ${names[0]}.sab = 'RXNORM'`,
    `  AND ${names[0]}.tty = ${literal(types[0])}`,
    `ORDER BY ${names.map((alias) => `${alias}.str`).join(', ')}`,
    `LIMIT ${PATH_ROW_LIMIT};`,
  );
  return { sql: lines.join('\n'), names };
}

async function lookup(backend, ids) {
  if (ids.length === 0) return [];
  const [rows] = await backend.queryMany([[
    'SELECT c.rxcui, c.tty, c.str, c.suppress',
    'FROM rxnorm.rxnconso AS c',
    "WHERE c.sab = 'RXNORM'",
    `  AND c.tty NOT IN ${SYNONYMS}`,
    `  AND c.rxcui = ANY(${intArray(ids)})`,
    'ORDER BY c.str;',
  ].join('\n')]);
  return rows.map((row) => ({ rxcui: Number(row.rxcui), tty: row.tty, name: row.str, suppress: row.suppress }));
}

// The concept-level graph for one concept: every concept met on the way to the ingredient.
async function conceptPath(backend, graph, rxcuiInput) {
  const rxcui = integer(rxcuiInput);
  const [concept] = await lookup(backend, [rxcui]);
  if (!concept) return null;
  const types = concept.tty === 'IN' ? ['IN'] : (graph.data.default_paths[concept.tty] || [concept.tty]);
  const reaches = types[types.length - 1] === 'IN';
  const steps = toSteps(graph, types);
  const { sql, names } = pathSql(rxcui, concept.name, types, steps);
  const [rows] = await backend.queryMany([sql]);

  const levels = types.map(() => new Map());
  const edges = new Map();
  rows.forEach((row) => {
    names.forEach((alias, i) => {
      const id = Number(row[`${alias}_rxcui`]);
      levels[i].set(id, { rxcui: id, tty: types[i], name: row[`${alias}_name`] });
      if (i > 0) {
        const from = Number(row[`${names[i - 1]}_rxcui`]);
        edges.set(`${from}>${id}`, { from, to: id, relationship: steps[i - 1].relationship });
      }
    });
  });
  if (rows.length === 0) levels[0].set(rxcui, { rxcui, tty: concept.tty, name: concept.name });

  // Keep the graph readable: at most PER_LEVEL concepts per column, the ingredient column whole.
  const hidden = [];
  const kept = levels.map((level, i) => {
    const all = [...level.values()];
    const cap = i === levels.length - 1 ? all.length : PER_LEVEL;
    hidden.push(Math.max(0, all.length - cap));
    return all.slice(0, cap);
  });
  const visible = new Set(kept.flat().map((node) => node.rxcui));
  const colour = (tty) => graph.nodes.get(tty).colour;
  return {
    concept, types, steps, reachesIngredient: reaches && rows.length > 0,
    levels: kept.map((level, i) => ({
      tty: types[i], short: graph.nodes.get(types[i]).short, hidden: hidden[i],
      nodes: level.map((node) => ({ ...node, colour: colour(node.tty), isStart: node.rxcui === rxcui && i === 0, isTarget: node.tty === 'IN' })),
    })),
    edges: [...edges.values()].filter((edge) => visible.has(edge.from) && visible.has(edge.to)),
    ingredients: reaches ? [...levels[levels.length - 1].values()] : [],
    rowCount: rows.length, rowLimit: PATH_ROW_LIMIT, sql,
  };
}

// Find the concepts a typed name refers to, across every term type.
//   * digits are read as an RXCUI;
//   * otherwise a whole-name match is tried first (the name or any RxNorm synonym);
//   * failing that, or when `contains` is set, names containing every word typed.
// Returns the query that produced the rows, so the page can show it.
async function resolve(backend, text, { contains = false, limit = SEARCH_LIMIT } = {}) {
  const term = String(text || '').trim();
  if (!term) throw new InputError('Type a drug name or an RXCUI');
  const shape = (rows) => rows.map((row) => ({ rxcui: Number(row.rxcui), tty: row.tty, name: row.str, suppress: row.suppress }));
  if (/^\d{1,10}$/.test(term)) {
    const id = integer(term);
    const sql = [
      'SELECT c.rxcui, c.tty, c.str, c.suppress',
      'FROM rxnorm.rxnconso AS c',
      "WHERE c.sab = 'RXNORM'",
      `  AND c.tty NOT IN ${SYNONYMS}`,
      `  AND c.rxcui = ${id};`,
    ].join('\n');
    const [rows] = await backend.queryMany([sql]);
    return { query: term, by: 'RXCUI', sql, limit, concepts: shape(rows) };
  }
  const select = (conditions) => [
    'SELECT c.rxcui, c.tty, c.str, c.suppress',
    'FROM rxnorm.rxnconso AS c',
    "WHERE c.sab = 'RXNORM'",
    `  AND c.tty NOT IN ${SYNONYMS}       -- the defining name of each concept`,
    '  AND EXISTS (                    -- match that name or any of its RxNorm synonyms',
    '      SELECT 1',
    '      FROM rxnorm.rxnconso AS s',
    '      WHERE s.rxcui = c.rxcui',
    "        AND s.sab = 'RXNORM'",
    ...conditions,
    '  )',
    "ORDER BY (c.suppress <> 'N'), length(c.str), c.str   -- active first, shortest name first",
    `LIMIT ${limit};`,
  ].join('\n');
  const exact = select([`        AND lower(s.str) = lower(${literal(term)})`]);
  const partial = select(words(term).map((word) => `        AND s.str ILIKE ${containsPattern(word)} ESCAPE '\\'`));
  if (contains) {
    const [rows] = await backend.queryMany([partial]);
    return { query: term, by: 'part of a name', sql: partial, limit, concepts: shape(rows) };
  }
  const [exactRows, partialRows] = await backend.queryMany([exact, partial]);
  const hit = exactRows.length > 0;
  return { query: term, by: hit ? 'exact name' : 'part of a name', sql: hit ? exact : partial, limit, concepts: shape(hit ? exactRows : partialRows) };
}

// The Drug types tab's search: the same resolution, with a longer list, each row carrying
// its term type's meaning, and rows grouped in term-type order.
const FIND_LIMIT = 100;
async function findDrugs(backend, graph, text, { contains = false } = {}) {
  const found = await resolve(backend, text, { contains, limit: FIND_LIMIT });
  const order = new Map(graph.data.nodes.map((node, i) => [node.tty, i]));
  const concepts = found.concepts.filter((concept) => order.has(concept.tty))
    .map((concept) => ({ ...concept, short: graph.nodes.get(concept.tty).short }))
    .sort((x, y) => order.get(x.tty) - order.get(y.tty) || Number(x.suppress !== 'N') - Number(y.suppress !== 'N') || x.name.localeCompare(y.name));
  return { ...found, concepts, termTypes: [...new Set(concepts.map((concept) => concept.tty))] };
}

// Everything related to one concept, by term type, following RxNav's default path for each
// pair of term types: the same result RxNav's graph view shows.
//
// RxNav walks through active concepts only, so a brand reached solely through an obsolete
// branded drug is not shown. `activeOnly: true` (the default) does the same; false walks
// through obsolete and suppressed concepts too, which is what historical data needs.
async function allRelated(backend, graph, rxcuiInput, { activeOnly = true } = {}) {
  const rxcui = integer(rxcuiInput);
  const [concept] = await lookup(backend, [rxcui]);
  if (!concept) return null;
  const paths = Object.entries(graph.data.all_paths)
    .filter(([key]) => key.split('>')[0] === concept.tty)
    .map(([key, types]) => ({ target: key.split('>')[1], types }));

  // Paths share their first hops, so each distinct prefix is fetched once, a level at a time.
  const reached = new Map([[concept.tty, [rxcui]]]);
  const longest = Math.max(1, ...paths.map((path) => path.types.length));
  for (let depth = 2; depth <= longest; depth += 1) {
    const wanted = new Map();
    paths.forEach((path) => {
      if (path.types.length < depth) return;
      const key = path.types.slice(0, depth).join('>');
      if (!reached.has(key)) wanted.set(key, { from: path.types.slice(0, depth - 1).join('>'), tty: path.types[depth - 1] });
    });
    const jobs = [...wanted.entries()].filter(([, job]) => (reached.get(job.from) || []).length > 0);
    wanted.forEach((job, key) => { if (!(reached.get(job.from) || []).length) reached.set(key, []); });
    const results = await backend.queryMany(jobs.map(([, job]) => [
      'SELECT DISTINCT c.rxcui',
      'FROM rxnorm.rxnrel AS r',
      'JOIN rxnorm.rxnconso AS c',
      `  ON c.rxcui = r.rxcui1 AND c.sab = 'RXNORM' AND c.tty = ${literal(job.tty)}${activeOnly ? " AND c.suppress = 'N'" : ''}`,
      "WHERE r.sab = 'RXNORM'",
      `  AND r.rxcui2 = ANY(${intArray(reached.get(job.from))});`,
    ].join('\n')));
    jobs.forEach(([key], i) => reached.set(key, results[i].map((row) => Number(row.rxcui))));
  }

  const idsByType = new Map([[concept.tty, [rxcui]]]);
  paths.forEach((path) => idsByType.set(path.target, reached.get(path.types.join('>')) || []));
  const named = new Map((await lookup(backend, [...new Set([...idsByType.values()].flat())])).map((row) => [row.rxcui, row]));
  const groups = graph.data.nodes.map((node) => {
    const concepts = (idsByType.get(node.tty) || []).map((id) => named.get(id)).filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name));
    const path = paths.find((item) => item.target === node.tty);
    return { tty: node.tty, short: node.short, colour: node.colour, path: path ? path.types : (node.tty === concept.tty ? [node.tty] : null), concepts };
  });
  return { concept, activeOnly, groups };
}

module.exports = { pathSql, conceptPath, resolve, findDrugs, allRelated, SEARCH_LIMIT, FIND_LIMIT };
