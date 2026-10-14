'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGraph, termTypes, routesTowardIngredient, describe, layers } = require('../lib/graph');

const graph = loadGraph();

test('lists all 19 term types', () => {
  const types = termTypes(graph);
  assert.equal(types.length, 19);
  assert.ok(types.every((type) => type.tty && type.short && type.concepts > 0));
});

test('every default path ends at IN and every step is a real relationship', () => {
  for (const [start, types] of Object.entries(graph.data.default_paths)) {
    const view = describe(graph, start);
    assert.equal(types[0], start);
    assert.equal(types.at(-1), 'IN');
    assert.equal(view.defaultSteps.length, types.length - 1);
    view.defaultSteps.forEach((step, i) => {
      assert.equal(step.from, types[i]);
      assert.equal(step.to, types[i + 1]);
      assert.ok(step.rows > 0 && step.relationship && step.inverse);
    });
  }
});

test('SBD: default path is consists_of then has_ingredient', () => {
  const view = describe(graph, 'SBD');
  assert.deepEqual(view.defaultPath, ['SBD', 'SCDC', 'IN']);
  assert.deepEqual(view.defaultSteps.map((step) => step.relationship), ['consists_of', 'has_ingredient']);
  assert.deepEqual(view.nodes.map((node) => node.tty), ['SBD', 'SCDC', 'IN']);
  assert.ok(view.edges.every((edge) => edge.onDefaultPath));
  assert.ok(view.alternativeCount > 0);
});

test('BPCK: the longest default path, four steps', () => {
  const view = describe(graph, 'BPCK');
  assert.deepEqual(view.defaultSteps.map((step) => `${step.from} ${step.relationship} ${step.to}`), [
    'BPCK tradename_of GPCK', 'GPCK contains SCD', 'SCD consists_of SCDC', 'SCDC has_ingredient IN',
  ]);
});

test('all-routes mode adds routes, keeps the default first, and every route ends at IN', () => {
  const view = describe(graph, 'SBD', 'all');
  assert.ok(view.routes.length > 1);
  assert.ok(view.routes[0].isDefault);
  assert.equal(view.routes.filter((route) => route.isDefault).length, 1);
  assert.ok(view.routes.every((route) => route.types[0] === 'SBD' && route.types.at(-1) === 'IN'));
  assert.ok(view.nodes.some((node) => node.tty === 'BN'));
  assert.ok(view.edges.some((edge) => !edge.onDefaultPath));
});

test('columns strictly decrease along every edge, so arrows always point toward IN', () => {
  for (const type of termTypes(graph)) {
    const view = describe(graph, type.tty, 'all');
    const column = Object.fromEntries(view.nodes.map((node) => [node.tty, node.column]));
    view.edges.forEach((edge) => assert.ok(column[edge.from] > column[edge.to], `${type.tty}: ${edge.from} -> ${edge.to}`));
    if (view.reachesIngredient) assert.equal(column.IN, 0);
  }
});

test('IN, DF and DFG are handled without a path', () => {
  const ingredient = describe(graph, 'IN');
  assert.deepEqual(ingredient.defaultPath, ['IN']);
  assert.equal(ingredient.edges.length, 0);
  for (const tty of ['DF', 'DFG']) {
    const view = describe(graph, tty, 'all');
    assert.equal(view.reachesIngredient, false);
    assert.deepEqual(view.nodes.map((node) => node.tty), [tty]);
    assert.ok(view.neighbours.length > 0);
  }
});

test('routes never revisit a term type', () => {
  for (const type of termTypes(graph)) {
    for (const route of routesTowardIngredient(graph, type.tty)) assert.equal(new Set(route).size, route.length);
  }
});

test('each example follows its default path and ends at an ingredient', () => {
  for (const [start, types] of Object.entries(graph.data.default_paths)) {
    const example = graph.data.examples[start];
    assert.deepEqual(example.map((concept) => concept.tty), types);
    assert.ok(example.every((concept) => Number.isInteger(concept.rxcui) && concept.name));
  }
});

test('unknown term type gives null; layers handles a single node', () => {
  assert.equal(describe(graph, 'NOPE'), null);
  assert.deepEqual(layers(['IN'], []), { IN: 0 });
});
