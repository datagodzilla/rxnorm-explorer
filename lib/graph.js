'use strict';
// The term-type graph and the routes from any term type to the ingredient (IN).
// Pure functions over data/graph.json; no I/O apart from loadGraph().

const fs = require('node:fs');
const path = require('node:path');

// Relationships that move a concept toward its ingredient. The same six the tutorial's
// capstone query follows.
const TOWARD_INGREDIENT = new Set([
  'consists_of', 'has_ingredient', 'contains', 'tradename_of', 'has_part', 'form_of',
]);
const TARGET = 'IN';

function loadGraph(file = path.join(__dirname, '..', 'data', 'graph.json')) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const nodes = new Map(data.nodes.map((node) => [node.tty, node]));
  const outgoing = new Map();
  for (const edge of data.edges) {
    if (!outgoing.has(edge.subject)) outgoing.set(edge.subject, []);
    outgoing.get(edge.subject).push(edge);
  }
  return { data, nodes, outgoing };
}

function termTypes(graph) {
  return graph.data.nodes.map((node) => ({
    tty: node.tty,
    short: node.short,
    meaning: node.meaning,
    concepts: node.concepts,
    hasDefaultPath: Boolean(graph.data.default_paths[node.tty]),
  }));
}

// The relationship that links two adjacent term types on a path, preferring one that
// moves toward the ingredient when there is a choice.
function linkBetween(graph, from, to) {
  const options = (graph.outgoing.get(from) || []).filter((edge) => edge.object === to);
  if (options.length === 0) return null;
  return options.find((edge) => TOWARD_INGREDIENT.has(edge.relationship)) || options[0];
}

function toSteps(graph, types) {
  const steps = [];
  for (let i = 0; i + 1 < types.length; i += 1) {
    const edge = linkBetween(graph, types[i], types[i + 1]);
    if (!edge) throw new Error(`No relationship links ${types[i]} to ${types[i + 1]}`);
    steps.push({
      from: edge.subject, relationship: edge.relationship, to: edge.object,
      inverse: edge.inverse, rows: edge.rows, meaning: edge.meaning,
    });
  }
  return steps;
}

// Every simple route from a term type to IN that follows only toward-ingredient relationships.
function routesTowardIngredient(graph, start) {
  const found = [];
  const visit = (current, trail) => {
    if (current === TARGET) { found.push([...trail, current]); return; }
    for (const edge of graph.outgoing.get(current) || []) {
      if (!TOWARD_INGREDIENT.has(edge.relationship)) continue;
      if (edge.object === current || trail.includes(edge.object)) continue;
      visit(edge.object, [...trail, current]);
    }
  };
  visit(start, []);
  return found.sort((a, b) => a.length - b.length || a.join('>').localeCompare(b.join('>')));
}

// Longest distance to IN along the given steps: the column each node is drawn in.
function layers(types, steps) {
  const next = new Map(types.map((tty) => [tty, []]));
  for (const step of steps) next.get(step.from).push(step.to);
  const memo = new Map();
  const depth = (tty, seen) => {
    if (memo.has(tty)) return memo.get(tty);
    if (seen.has(tty)) return 0;
    seen.add(tty);
    const value = next.get(tty).length ? 1 + Math.max(...next.get(tty).map((to) => depth(to, seen))) : 0;
    seen.delete(tty);
    memo.set(tty, value);
    return value;
  };
  return Object.fromEntries(types.map((tty) => [tty, depth(tty, new Set())]));
}

// Everything the page needs to draw one term type's way to the ingredient.
function describe(graph, start, mode = 'default') {
  const node = graph.nodes.get(start);
  if (!node) return null;
  const defaultTypes = start === TARGET ? [TARGET] : (graph.data.default_paths[start] || null);
  const routes = routesTowardIngredient(graph, start);
  const chosen = [];
  if (defaultTypes) chosen.push(defaultTypes);
  if (mode === 'all') {
    for (const route of routes) {
      if (!chosen.some((kept) => kept.join('>') === route.join('>'))) chosen.push(route);
    }
  }

  const stepKey = (step) => `${step.from}>${step.relationship}>${step.to}`;
  const defaultSteps = defaultTypes ? toSteps(graph, defaultTypes) : [];
  const onDefault = new Set(defaultSteps.map(stepKey));
  const steps = new Map();
  const types = [];
  for (const route of chosen) {
    for (const tty of route) if (!types.includes(tty)) types.push(tty);
    for (const step of toSteps(graph, route)) {
      if (!steps.has(stepKey(step))) steps.set(stepKey(step), { ...step, onDefaultPath: onDefault.has(stepKey(step)) });
    }
  }
  if (types.length === 0) types.push(start);
  const stepList = [...steps.values()];
  const column = layers(types, stepList);

  return {
    start,
    mode,
    reachesIngredient: chosen.length > 0,
    defaultPath: defaultTypes,
    defaultSteps,
    routes: chosen.map((route) => ({
      types: route,
      steps: toSteps(graph, route),
      isDefault: Boolean(defaultTypes) && route.join('>') === defaultTypes.join('>'),
    })),
    alternativeCount: routes.filter((route) => !defaultTypes || route.join('>') !== defaultTypes.join('>')).length,
    nodes: types.map((tty) => ({
      ...graph.nodes.get(tty),
      column: column[tty],
      onDefaultPath: Boolean(defaultTypes) && defaultTypes.includes(tty),
      isStart: tty === start,
      isTarget: tty === TARGET,
    })),
    edges: stepList,
    example: graph.data.examples[start] || [],
    // For a term type with no way to the ingredient: what it is connected to instead.
    neighbours: (graph.outgoing.get(start) || []).map((edge) => ({
      relationship: edge.relationship, to: edge.object, rows: edge.rows, meaning: edge.meaning,
    })),
    release: graph.data.release,
    pathsSource: graph.data.paths_source,
    pathsFetched: graph.data.paths_fetched,
  };
}

module.exports = { TOWARD_INGREDIENT, loadGraph, termTypes, routesTowardIngredient, toSteps, layers, describe };
