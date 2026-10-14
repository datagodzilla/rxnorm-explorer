'use strict';
// Draws, for one RxNorm term type, the graph of how it leads to the ingredient (IN).
// Data comes from the server's /api endpoints; all text is inserted with textContent.

(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const NODE_W = 184, NODE_H = 88, COL_W = 372, ROW_H = 176, PAD_X = 48, PAD_Y = 84;
  const INK = { edge: '#9099a6', strong: '#23272e', lit: '#c2410c' };
  // Styles copied into a downloaded SVG, which cannot see the page's stylesheet.
  const EXPORT_CSS = [
    'text{font-family:Helvetica,Arial,sans-serif}',
    '.node rect{stroke:#5b6470;stroke-width:1.4}',
    '.node.start rect{stroke:#1f5fa8;stroke-width:3.5}',
    '.node.target rect{stroke:#b8860b;stroke-width:3.5}',
    '.node text{fill:#14171a;text-anchor:middle}',
    '.node .tty{font-size:17px;font-weight:700}.node .name{font-size:12px}',
    '.node .count{font-size:11px;fill:#3d444d}',
    '.node .flag{font-size:10.5px;font-weight:700;letter-spacing:.08em;fill:#1f5fa8}',
    '.node.target .flag{fill:#b8860b}',
    '.edge path{fill:none;stroke:#9099a6;stroke-width:1.8}',
    '.edge.default path{stroke:#23272e;stroke-width:3.2}',
    '.edge .plate{fill:#fff;stroke:#dfe3e8}',
    '.edge text{text-anchor:middle;font-size:12px;fill:#2b3037;font-family:Menlo,monospace}',
    '.edge text.rows{font-size:10.5px;fill:#5d6673;font-family:Helvetica,Arial,sans-serif}',
  ].join('');

  const $ = (id) => document.getElementById(id);
  const fmt = (n) => Number(n).toLocaleString('en-US');
  const plural = (n, word) => `${fmt(n)} ${word}${n === 1 ? '' : 's'}`;

  function svgEl(name, attrs, parent, text) {
    const node = document.createElementNS(NS, name);
    Object.keys(attrs || {}).forEach((key) => node.setAttribute(key, attrs[key]));
    if (text !== undefined) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }
  function htmlEl(tag, className, text, parent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  async function getJson(url) {
    const response = await fetch(url);
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || response.statusText);
    return body;
  }

  // Break a label into at most two lines of about `width` characters.
  function wrap(text, width) {
    const words = text.split(' ');
    const lines = [''];
    words.forEach((word) => {
      const last = lines.length - 1;
      if (lines[last] && (lines[last] + ' ' + word).length > width && lines.length < 2) lines.push(word);
      else lines[last] = lines[last] ? lines[last] + ' ' + word : word;
    });
    if (lines[lines.length - 1].length > width + 4) lines[lines.length - 1] = lines[lines.length - 1].slice(0, width + 3) + '…';
    return lines;
  }

  // Columns run right to left by distance from the ingredient; the default path keeps the middle row.
  function place(view) {
    const maxColumn = Math.max(...view.nodes.map((node) => node.column));
    const byColumn = new Map();
    view.nodes.forEach((node) => {
      if (!byColumn.has(node.column)) byColumn.set(node.column, []);
      byColumn.get(node.column).push(node);
    });
    const offsets = new Map();
    byColumn.forEach((members) => {
      const main = members.filter((node) => node.onDefaultPath || node.isStart);
      const rest = members.filter((node) => !main.includes(node)).sort((a, b) => a.tty.localeCompare(b.tty));
      // The middle row is kept for the default path, so its long arrows cross no other node.
      if (main.length) offsets.set(main[0].tty, 0);
      main.slice(1).concat(rest).forEach((node, i) => offsets.set(node.tty, (i % 2 === 0 ? 1 : -1) * (Math.floor(i / 2) + 1)));
    });
    const values = [...offsets.values()];
    const top = Math.min(0, ...values), bottom = Math.max(0, ...values);
    const centre = PAD_Y + (-top) * ROW_H + NODE_H / 2;
    const spots = new Map();
    view.nodes.forEach((node) => {
      spots.set(node.tty, {
        x: PAD_X + (maxColumn - node.column) * COL_W,
        y: centre + offsets.get(node.tty) * ROW_H - NODE_H / 2,
        column: node.column,
        row: offsets.get(node.tty),
      });
    });
    return {
      spots, centre,
      width: PAD_X * 2 + maxColumn * COL_W + NODE_W,
      height: PAD_Y * 2 + (bottom - top) * ROW_H + NODE_H,
    };
  }

  function bezierPoint(p0, p1, p2, p3, t) {
    const u = 1 - t;
    return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
  }

  function drawGraph(view) {
    const stage = $('stage');
    clear(stage);
    const plan = place(view);
    const svg = svgEl('svg', { xmlns: NS, width: plan.width, height: plan.height, viewBox: `0 0 ${plan.width} ${plan.height}` }, stage);
    const defs = svgEl('defs', {}, svg);
    Object.keys(INK).forEach((key) => {
      const marker = svgEl('marker', { id: `arrow-${key}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 13, markerHeight: 13, markerUnits: 'userSpaceOnUse', orient: 'auto' }, defs);
      svgEl('path', { d: 'M0,0 L10,5 L0,10 z', fill: INK[key] }, marker);
    });
    const lines = svgEl('g', {}, svg);
    const boxes = svgEl('g', {}, svg);
    const labels = svgEl('g', {}, svg);
    const edgeParts = [];

    const nodeRects = [...plan.spots.values()].map((spot) => ({ x: spot.x - 6, y: spot.y - 6, w: NODE_W + 12, h: NODE_H + 12 }));
    const plates = [];
    const overlaps = (r, q) => r.x < q.x + q.w && q.x < r.x + r.w && r.y < q.y + q.h && q.y < r.y + r.h;

    // Default-path arrows are drawn first so their labels get the best positions.
    const ordered = [...view.edges].sort((x, y) => Number(y.onDefaultPath) - Number(x.onDefaultPath));
    ordered.forEach((edge, index) => {
      const a = plan.spots.get(edge.from), b = plan.spots.get(edge.to);
      const sx = a.x + NODE_W, sy = a.y + NODE_H / 2, tx = b.x, ty = b.y + NODE_H / 2;
      const span = a.column - b.column;
      // An arrow that skips a column travels in the empty lane between two rows, never across a node.
      let c1y = sy, c2y = ty;
      if (span > 1) {
        let lane;
        if (a.row !== b.row) lane = sy + Math.sign(ty - sy) * ROW_H / 2;
        else lane = sy + (a.row <= 0 ? -1 : 1) * ROW_H / 2;
        lane += ((index % 3) - 1) * 9;
        const control = (lane - (sy + ty) / 8) / 0.75;
        c1y = control; c2y = control;
      }
      const reach = (tx - sx) * (span > 1 ? 0.3 : 0.45);
      const c1 = [sx + reach, c1y], c2 = [tx - reach, c2y];
      const kind = edge.onDefaultPath ? ' default' : '';
      const line = svgEl('g', { class: `edge${kind}` }, lines);
      svgEl('path', {
        d: `M${sx},${sy} C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${tx},${ty}`,
        'marker-end': `url(#arrow-${edge.onDefaultPath ? 'strong' : 'edge'})`,
      }, line);
      const title = `${edge.from} ${edge.relationship} ${edge.to}: the ${edge.from} concept ${edge.meaning}. `
        + `${fmt(edge.rows)} rows. Inverse: ${edge.to} ${edge.inverse} ${edge.from}.`;
      svgEl('title', {}, line, title);

      // Slide the label along the arrow until it covers no node and no other label.
      const rowsText = `${fmt(edge.rows)} rows`;
      const plateW = Math.max(edge.relationship.length * 7.4, rowsText.length * 6.2) + 18;
      const plateAt = (t) => {
        const x = bezierPoint(sx, c1[0], c2[0], tx, t), y = bezierPoint(sy, c1[1], c2[1], ty, t);
        return { x: x - plateW / 2, y: y - 19, w: plateW, h: 38, cx: x, cy: y };
      };
      const tries = [0.5, 0.4, 0.6, 0.32, 0.68, 0.25, 0.75].map(plateAt);
      const plate = tries.find((rect) => !nodeRects.some((box) => overlaps(rect, box)) && !plates.some((other) => overlaps(rect, other))) || tries[0];
      plates.push(plate);
      const label = svgEl('g', { class: `edge${kind}` }, labels);
      svgEl('rect', { class: 'plate', x: plate.x, y: plate.y, width: plate.w, height: plate.h, rx: 7 }, label);
      svgEl('text', { x: plate.cx, y: plate.cy - 3 }, label, edge.relationship);
      svgEl('text', { class: 'rows', x: plate.cx, y: plate.cy + 12 }, label, rowsText);
      svgEl('title', {}, label, title);
      edgeParts.push({ key: `${edge.from}>${edge.relationship}>${edge.to}`, line, label, onDefault: edge.onDefaultPath });
    });

    view.nodes.forEach((node) => {
      const spot = plan.spots.get(node.tty);
      const group = svgEl('g', { class: `node${node.isStart ? ' start' : ''}${node.isTarget ? ' target' : ''}` }, boxes);
      svgEl('rect', { x: spot.x, y: spot.y, width: NODE_W, height: NODE_H, rx: 14, fill: node.colour }, group);
      const cx = spot.x + NODE_W / 2;
      if (node.isTarget || node.isStart) {
        svgEl('text', { class: 'flag', x: cx, y: spot.y - 9 }, group, node.isTarget ? 'INGREDIENT' : 'YOU START HERE');
      }
      svgEl('text', { class: 'tty', x: cx, y: spot.y + 25 }, group, node.tty);
      const nameLines = wrap(node.short, 26);
      nameLines.forEach((line, i) => svgEl('text', { class: 'name', x: cx, y: spot.y + 43 + i * 14 }, group, line));
      svgEl('text', { class: 'count', x: cx, y: spot.y + NODE_H - 9 }, group, `${fmt(node.concepts)} concepts`);
      svgEl('title', {}, group, `${node.tty}: ${node.meaning}. ${fmt(node.concepts)} concepts, ${fmt(node.active)} active.`);
    });
    return { svg, edgeParts };
  }

  function lightRoute(drawn, steps) {
    const keys = new Set((steps || []).map((step) => `${step.from}>${step.relationship}>${step.to}`));
    drawn.svg.classList.toggle('dimmed', keys.size > 0);
    drawn.edgeParts.forEach((part) => {
      const lit = keys.has(part.key);
      part.line.classList.toggle('lit', lit);
      part.label.classList.toggle('lit', lit);
      const path = part.line.querySelector('path');
      path.setAttribute('marker-end', `url(#arrow-${lit ? 'lit' : (part.onDefault ? 'strong' : 'edge')})`);
    });
  }

  function renderSidebar(view, drawn) {
    const node = view.nodes.find((item) => item.isStart);
    $('tty-help').textContent = `${node.meaning}. ${fmt(node.concepts)} concepts, ${fmt(node.active)} active. `
      + (node.omop_class ? `OMOP concept class: ${node.omop_class}.` : 'No concept class in the OMOP vocabulary used here.');

    const steps = $('steps');
    clear(steps);
    if (!view.defaultSteps.length) {
      htmlEl('li', '', view.start === 'IN' ? 'This is the ingredient. There are no steps to take.'
        : 'RxNav defines no path from this term type to an ingredient.', steps).dataset.n = '–';
    }
    view.defaultSteps.forEach((step, i) => {
      const item = htmlEl('li', '', undefined, steps);
      item.dataset.n = String(i + 1);
      htmlEl('b', '', step.from, item);
      item.appendChild(document.createTextNode(' '));
      htmlEl('span', 'rel', step.relationship, item);
      item.appendChild(document.createTextNode(' '));
      htmlEl('b', '', step.to, item);
      htmlEl('small', '', `The ${step.from} concept ${step.meaning}. ${fmt(step.rows)} rows in rxnrel.`, item);
    });

    const example = $('example');
    clear(example);
    view.example.forEach((concept, i) => {
      const item = htmlEl('li', '', undefined, example);
      item.dataset.n = String(i + 1);
      htmlEl('span', 'tag', concept.tty, item);
      item.appendChild(document.createTextNode(` ${concept.name}`));
      htmlEl('small', '', `RXCUI ${concept.rxcui}${concept.via ? `, reached by ${concept.via}` : ''}`, item);
    });

    const section = $('routes-section');
    const list = $('routes');
    clear(list);
    section.hidden = view.mode !== 'all' || view.routes.length === 0;
    $('routes-title').textContent = `Routes (${view.routes.length})`;
    view.routes.forEach((route) => {
      const item = htmlEl('li', '', undefined, list);
      item.tabIndex = 0;
      item.appendChild(document.createTextNode(route.types.join(' → ')));
      if (route.isDefault) htmlEl('span', 'badge', 'RxNav default', item);
      htmlEl('small', 'help rel', route.steps.map((step) => step.relationship).join(', '), item);
      const on = () => lightRoute(drawn, route.steps), off = () => lightRoute(drawn, []);
      item.addEventListener('mouseenter', on); item.addEventListener('mouseleave', off);
      item.addEventListener('focus', on); item.addEventListener('blur', off);
    });
  }

  function renderSummary(view) {
    const notice = $('notice');
    clear(notice);
    notice.hidden = true;
    if (view.start === 'IN') {
      $('headline').textContent = 'IN is the ingredient: every path ends here';
      $('subline').textContent = 'Pick any other term type to see how it arrives at this one.';
    } else if (view.reachesIngredient && view.defaultPath) {
      $('headline').textContent = `${view.start} reaches the ingredient in ${plural(view.defaultSteps.length, 'step')}`;
      const more = view.mode === 'default' && view.alternativeCount > 0
        ? ` ${plural(view.alternativeCount, 'other route')} also exist${view.alternativeCount === 1 ? 's' : ''}; choose "All routes" to see ${view.alternativeCount === 1 ? 'it' : 'them'}.`
        : (view.mode === 'all' ? ` Showing ${plural(view.routes.length, 'route')}; the heavy arrows are RxNav's default path.` : '');
      $('subline').textContent = `Default path: ${view.defaultPath.join(' → ')}.${more}`;
    } else {
      $('headline').textContent = `${view.start} does not lead to an ingredient`;
      $('subline').textContent = 'RxNav has no default path from this term type to IN, and no chain of ingredient-ward relationships starts here.';
      notice.hidden = false;
      htmlEl('strong', '', 'Why: ', notice);
      notice.appendChild(document.createTextNode('a dose form or dose form group is shared by thousands of drugs with different ingredients, so it cannot point to one. It is connected to:'));
      const list = htmlEl('ul', '', undefined, notice);
      view.neighbours.forEach((link) => htmlEl('li', '', `${view.start} ${link.relationship} ${link.to} (${fmt(link.rows)} rows)`, list));
    }
    $('footer').textContent = `Counts: ${view.release}, RxNorm's own rows only (SAB = RXNORM). Default paths: NLM RxNav Views, fetched ${view.pathsFetched}. `
      + 'This product uses publicly available data from the U.S. National Library of Medicine (NLM), National Institutes of Health, '
      + 'Department of Health and Human Services; NLM is not responsible for the product and does not endorse or recommend this or any other product.';
  }

  let drawnNow = null;
  async function show() {
    const tty = $('tty').value;
    const mode = document.querySelector('input[name="mode"]:checked').value;
    try {
      const view = await getJson(`/api/path?from=${encodeURIComponent(tty)}&mode=${mode}`);
      drawnNow = drawGraph(view);
      drawnNow.start = view.start; drawnNow.mode = view.mode;
      renderSummary(view);
      renderSidebar(view, drawnNow);
      history.replaceState(null, '', `#${tty}${mode === 'all' ? '/all' : ''}`);
    } catch (error) {
      $('headline').textContent = 'The graph could not be loaded';
      $('subline').textContent = error.message;
    }
  }

  function download() {
    if (!drawnNow) return;
    const copy = drawnNow.svg.cloneNode(true);
    copy.classList.remove('dimmed');
    const style = document.createElementNS(NS, 'style');
    style.textContent = EXPORT_CSS;
    copy.insertBefore(style, copy.firstChild);
    const background = document.createElementNS(NS, 'rect');
    background.setAttribute('width', '100%'); background.setAttribute('height', '100%'); background.setAttribute('fill', '#ffffff');
    copy.insertBefore(background, style.nextSibling);
    const blob = new Blob(['<?xml version="1.0" encoding="UTF-8"?>\n', new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `rxnorm_${drawnNow.start}_to_ingredient${drawnNow.mode === 'all' ? '_all_routes' : ''}.svg`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  async function start() {
    try {
      const { termTypes } = await getJson('/api/term-types');
      const select = $('tty');
      termTypes.forEach((type) => {
        const option = htmlEl('option', '', `${type.tty} — ${type.short}`, select);
        option.value = type.tty;
      });
      const [wanted, wantedMode] = decodeURIComponent(location.hash.slice(1)).split('/');
      select.value = termTypes.some((type) => type.tty === wanted) ? wanted : 'SBD';
      if (wantedMode === 'all') document.querySelector('input[name="mode"][value="all"]').checked = true;
      select.addEventListener('change', show);
      document.querySelectorAll('input[name="mode"]').forEach((input) => input.addEventListener('change', show));
      $('download').addEventListener('click', download);
      await show();
    } catch (error) {
      $('headline').textContent = 'The app could not start';
      $('subline').textContent = error.message;
    }
  }

  // Shared with tabs.js, which draws the other two tabs.
  window.RxApp = { NS, svgEl, htmlEl, clear, getJson, fmt, wrap, bezierPoint };

  start();
}());
