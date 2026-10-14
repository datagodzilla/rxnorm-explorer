'use strict';
// The tab strip, the "Drug types" tab and the "RxNav search" tab.
// Both tabs read the rxnorm schema through the server; all text is inserted with textContent.

(function () {
  const { NS, svgEl, htmlEl, clear, getJson, fmt } = window.RxApp;
  const $ = (id) => document.getElementById(id);
  const STATUS = { N: 'Active', O: 'Obsolete', E: 'Suppressed' };
  const LEDE = {
    paths: 'Pick a term type to see how a concept of that type leads to its ingredient.',
    drugs: 'Type a drug name. The app works out its term type and RXCUI, then walks it to its ingredient.',
    rxnav: 'Search for a drug and browse everything RxNorm relates it to, grouped by term type.',
  };

  // ---------------------------------------------------------------- tabs
  const tabs = ['paths', 'drugs', 'rxnav'];
  function openTab(name) {
    tabs.forEach((tab) => {
      const on = tab === name;
      $(`tab-${tab}`).setAttribute('aria-selected', String(on));
      $(`tab-${tab}`).tabIndex = on ? 0 : -1;
      $(`panel-${tab}`).hidden = !on;
    });
    document.body.dataset.tab = name;
    $('lede').textContent = LEDE[name];
  }
  tabs.forEach((tab, index) => {
    $(`tab-${tab}`).addEventListener('click', () => openTab(tab));
    $(`tab-${tab}`).addEventListener('keydown', (event) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      const next = tabs[(index + step + tabs.length) % tabs.length];
      openTab(next);
      $(`tab-${next}`).focus();
    });
  });

  function setStatus(id, text, isError) {
    $(id).textContent = text || '';
    $(id).classList.toggle('error', Boolean(isError));
  }
  function statusPill(parent, suppress) {
    if (suppress && suppress !== 'N') htmlEl('span', 'tagpill', STATUS[suppress] || suppress, parent);
  }

  // Up to three lines of about `width` characters.
  function wrapLines(text, width, max) {
    const lines = [''];
    text.split(' ').forEach((word) => {
      const last = lines.length - 1;
      if (lines[last] && (lines[last] + ' ' + word).length > width) lines.push(word);
      else lines[last] = lines[last] ? lines[last] + ' ' + word : word;
    });
    if (lines.length > max) {
      lines.length = max;
      lines[max - 1] = lines[max - 1].slice(0, width - 1) + '…';
    }
    return lines.map((line) => (line.length > width + 6 ? line.slice(0, width + 5) + '…' : line));
  }

  // ---------------------------------------------------------------- Drug types
  const BOX_W = 240, BOX_H = 100, COL_W = 340, GAP = 18, HEAD = 58, PAD = 28;
  let searchSql = '';
  let pathView = null;

  function drawLevels(stage, view) {
    clear(stage);
    const tallest = Math.max(...view.levels.map((level) => level.nodes.length));
    const anyHidden = view.levels.some((level) => level.hidden > 0);
    const width = PAD * 2 + (view.levels.length - 1) * COL_W + BOX_W;
    const height = HEAD + tallest * (BOX_H + GAP) + (anyHidden ? 26 : 0) + PAD;
    const svg = svgEl('svg', { xmlns: NS, width, height, viewBox: `0 0 ${width} ${height}` }, stage);
    const defs = svgEl('defs', {}, svg);
    const marker = svgEl('marker', { id: 'concept-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 11, markerHeight: 11, markerUnits: 'userSpaceOnUse', orient: 'auto' }, defs);
    svgEl('path', { d: 'M0,0 L10,5 L0,10 z', fill: '#23272e' }, marker);
    const lines = svgEl('g', {}, svg);
    const boxes = svgEl('g', {}, svg);
    const spots = new Map();

    view.levels.forEach((level, i) => {
      const x = PAD + i * COL_W;
      const top = HEAD + ((tallest - level.nodes.length) * (BOX_H + GAP)) / 2;
      svgEl('text', { class: 'colhead', x: x + BOX_W / 2, y: 20 }, svg, level.tty);
      svgEl('text', { class: 'colhead sub', x: x + BOX_W / 2, y: 36 }, svg, level.short);
      if (i > 0) {
        const label = view.steps[i - 1].relationship;
        const mid = x - (COL_W - BOX_W) / 2, w = label.length * 7.4 + 18;
        const pill = svgEl('g', { class: 'relpill' }, svg);
        svgEl('rect', { x: mid - w / 2, y: 8, width: w, height: 24, rx: 12 }, pill);
        svgEl('text', { x: mid, y: 24 }, pill, label);
        svgEl('title', {}, pill, `${view.steps[i - 1].from} ${label} ${view.steps[i - 1].to}: the ${view.steps[i - 1].from} concept ${view.steps[i - 1].meaning}.`);
      }
      level.nodes.forEach((node, row) => {
        const y = top + row * (BOX_H + GAP);
        spots.set(node.rxcui, { x, y });
        const group = svgEl('g', { class: `cnode${node.isStart ? ' start' : ''}${node.isTarget ? ' target' : ''}` }, boxes);
        svgEl('rect', { x, y, width: BOX_W, height: BOX_H, rx: 12, fill: node.colour }, group);
        const cx = x + BOX_W / 2;
        svgEl('text', { class: 'tty', x: cx, y: y + 20 }, group, node.tty);
        wrapLines(node.name, 34, 3).forEach((line, n) => svgEl('text', { class: 'name', x: cx, y: y + 38 + n * 14 }, group, line));
        svgEl('text', { class: 'rxcui', x: cx, y: y + BOX_H - 9 }, group, `RXCUI ${node.rxcui}`);
        svgEl('title', {}, group, `${node.tty} ${node.rxcui}: ${node.name}`);
      });
      if (level.hidden > 0) {
        svgEl('text', { class: 'more', x: x + BOX_W / 2, y: top + level.nodes.length * (BOX_H + GAP) + 10 }, svg,
          `+ ${fmt(level.hidden)} more ${level.tty} not drawn`);
      }
    });
    view.edges.forEach((edge) => {
      const a = spots.get(edge.from), b = spots.get(edge.to);
      if (!a || !b) return;
      const sx = a.x + BOX_W, sy = a.y + BOX_H / 2, tx = b.x, ty = b.y + BOX_H / 2, reach = (tx - sx) * 0.5;
      const path = svgEl('path', { class: 'cedge', d: `M${sx},${sy} C${sx + reach},${sy} ${tx - reach},${ty} ${tx},${ty}`, 'marker-end': 'url(#concept-arrow)' }, lines);
      svgEl('title', {}, path, `${edge.from} ${edge.relationship} ${edge.to}`);
    });
  }

  // The term type and RXCUI of the concept being drawn, shown under the search box.
  function showPicked(concept) {
    const box = $('dt-picked');
    clear(box);
    box.hidden = !concept;
    if (!concept) return;
    const add = (label, value) => {
      const cell = htmlEl('div', 'fact', undefined, box);
      htmlEl('span', 'k', label, cell);
      htmlEl('span', 'v', value, cell);
    };
    add('Term type', `${concept.tty} · ${concept.short || ''}`.replace(/ · $/, ''));
    add('RXCUI', String(concept.rxcui));
    add('Status', STATUS[concept.suppress] || concept.suppress);
    add('Name', concept.name);
  }

  async function showConcept(rxcui) {
    $('dt-sql-box').hidden = true;
    $('dt-sql-button').disabled = true;
    try {
      const view = await getJson(`/api/concept-path?rxcui=${rxcui}`);
      pathView = view;
      showPicked({ ...view.concept, short: view.levels[0].short });
      drawLevels($('dt-stage'), view);
      $('dt-headline').textContent = view.concept.name;
      const who = `${view.concept.tty} ${view.concept.rxcui}${view.concept.suppress !== 'N' ? ` (${(STATUS[view.concept.suppress] || '').toLowerCase()})` : ''}`;
      if (view.concept.tty === 'IN') {
        $('dt-subline').textContent = `${who} is an ingredient: the end of every path.`;
      } else if (view.reachesIngredient) {
        const names = view.ingredients.map((item) => `${item.name} (${item.rxcui})`).join(', ');
        const cut = view.rowCount >= view.rowLimit ? ` Only the first ${fmt(view.rowLimit)} rows were read.` : '';
        $('dt-subline').textContent = `${who} leads to ${view.ingredients.length === 1 ? 'the ingredient' : `${view.ingredients.length} ingredients:`} ${names}, by ${view.types.join(' → ')}.${cut}`;
      } else if (view.types.length === 1) {
        $('dt-subline').textContent = `${who}: a ${view.concept.tty} is shared by many drugs, so it does not lead to one ingredient.`;
      } else {
        $('dt-subline').textContent = `${who}: no ingredient was reached along ${view.types.join(' → ')}.`;
      }
      $('dt-sql-button').disabled = false;
    } catch (error) {
      setStatus('dt-status', error.message, true);
    }
  }

  function resetDrawing(headline, subline) {
    pathView = null;
    clear($('dt-stage'));
    showPicked(null);
    $('dt-sql-box').hidden = true;
    $('dt-sql-button').disabled = true;
    $('dt-headline').textContent = headline;
    $('dt-subline').textContent = subline;
  }

  // Several concepts match: one row each, with a checkbox. Only one can be ticked at a time.
  function showChoices(found) {
    const box = $('dt-results');
    clear(box);
    box.hidden = false;
    const table = htmlEl('table', '', undefined, box);
    const caption = htmlEl('caption', '', `${found.concepts.length} concepts in ${found.termTypes.length} term type${found.termTypes.length === 1 ? '' : 's'}: ${found.termTypes.join(', ')}`, table);
    caption.id = 'dt-caption';
    const head = htmlEl('tr', '', undefined, htmlEl('thead', '', undefined, table));
    ['Draw', 'Term type', 'Name', 'RXCUI', 'Status'].forEach((title) => { htmlEl('th', '', title, head).scope = 'col'; });
    const body = htmlEl('tbody', '', undefined, table);
    const boxes = [];
    let previous = '';
    found.concepts.forEach((concept) => {
      const row = htmlEl('tr', concept.tty !== previous ? 'first' : '', undefined, body);
      previous = concept.tty;
      const tick = document.createElement('input');
      tick.type = 'checkbox';
      tick.id = `dt-pick-${concept.rxcui}`;
      tick.dataset.rxcui = String(concept.rxcui);
      tick.setAttribute('aria-label', `Draw ${concept.tty} ${concept.rxcui}, ${concept.name}`);
      htmlEl('td', 'pick', undefined, row).appendChild(tick);
      const type = htmlEl('td', 'type', undefined, row);
      htmlEl('b', '', concept.tty, type);
      htmlEl('span', '', ` ${concept.short}`, type);
      const name = htmlEl('td', 'name', undefined, row);
      const label = htmlEl('label', '', concept.name, name);
      label.htmlFor = tick.id;
      htmlEl('td', 'num', String(concept.rxcui), row);
      htmlEl('td', concept.suppress === 'N' ? '' : 'muted', STATUS[concept.suppress] || concept.suppress, row);
      boxes.push({ tick, row });
      tick.addEventListener('change', () => {
        boxes.forEach((other) => {
          if (other.tick !== tick) other.tick.checked = false;
          other.row.classList.toggle('on', other.tick.checked);
        });
        if (tick.checked) showConcept(concept.rxcui);
        else resetDrawing('Tick a concept to draw its path', 'Only one can be ticked at a time.');
      });
    });
  }

  async function findDrugs(event, contains) {
    if (event) event.preventDefault();
    const name = $('dt-name').value.trim();
    if (!name) { setStatus('dt-status', 'Type a drug name first.', true); return; }
    setStatus('dt-status', 'Searching…');
    $('dt-results').hidden = true;
    clear($('dt-results'));
    resetDrawing('Searching…', '');
    try {
      const found = await getJson(`/api/concepts?q=${encodeURIComponent(name)}${contains ? '&contains=1' : ''}`);
      searchSql = found.sql;
      if (found.concepts.length === 0) {
        setStatus('dt-status', `Nothing in RxNorm matches "${found.query}". Try fewer words.`);
        resetDrawing('No match', 'Check the spelling, or type just the ingredient or the brand.');
        return;
      }
      const how = { RXCUI: 'by RXCUI', 'exact name': 'by its whole name', 'part of a name': 'by names containing every word' }[found.by];
      if (found.concepts.length === 1) {
        const only = found.concepts[0];
        setStatus('dt-status', `Found ${how}: one concept, term type ${only.tty}, RXCUI ${only.rxcui}.`);
        await showConcept(only.rxcui);
      } else {
        const capped = found.concepts.length >= found.limit ? ` Showing the first ${found.limit}; add a word to narrow it.` : '';
        setStatus('dt-status', `Found ${how}: ${found.concepts.length} concepts.${capped} Tick one to draw it.`);
        showChoices(found);
        resetDrawing('Tick a concept to draw its path', 'Only one can be ticked at a time.');
      }
      if (found.by === 'exact name') {
        const wider = htmlEl('button', 'linklike', 'Show every name containing these words instead', $('dt-status'));
        wider.type = 'button';
        wider.addEventListener('click', () => findDrugs(null, true));
      }
    } catch (error) {
      setStatus('dt-status', error.message, true);
      resetDrawing('The search could not run', '');
    }
  }

  function sqlText() {
    if (!pathView) return '';
    const parts = [pathView.sql];
    if (searchSql) parts.push('', '-- The search that found this concept and worked out its term type and RXCUI.', searchSql);
    return parts.join('\n');
  }
  $('dt-sql-button').addEventListener('click', () => {
    $('dt-sql').textContent = sqlText();
    $('dt-sql-box').hidden = false;
    $('dt-copy').textContent = 'Copy';
    if ($('dt-sql-box').scrollIntoView) $('dt-sql-box').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  $('dt-copy').addEventListener('click', async () => {
    const text = $('dt-sql').textContent;
    try {
      await navigator.clipboard.writeText(text);
      $('dt-copy').textContent = 'Copied';
    } catch (error) {
      // Clipboard access can be refused; select the text so Cmd+C works.
      const range = document.createRange();
      range.selectNodeContents($('dt-sql'));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      $('dt-copy').textContent = 'Selected: press Cmd+C';
    }
    setTimeout(() => { $('dt-copy').textContent = 'Copy'; }, 2500);
  });
  $('dt-form').addEventListener('submit', findDrugs);

  // ---------------------------------------------------------------- RxNav search
  const COLUMNS = [
    { title: 'Clinical (generic)', types: ['SCDC', 'SCD', 'GPCK', 'SCDF', 'SCDG', 'SCDFP', 'SCDGP'] },
    { title: 'Ingredients and forms', types: ['IN', 'PIN', 'MIN', 'DF', 'DFG'] },
    { title: 'Branded', types: ['BN', 'SBDC', 'SBD', 'BPCK', 'SBDF', 'SBDG', 'SBDFP'] },
  ];
  const LIST_CAP = 300;
  let centre = null;

  function renderRelated(view) {
    const card = $('rn-concept');
    clear(card);
    card.hidden = false;
    htmlEl('h3', '', view.concept.name, card);
    const line = htmlEl('p', '', `${view.concept.tty} · RXCUI ${view.concept.rxcui} · ${STATUS[view.concept.suppress] || view.concept.suppress} · `, card);
    const link = htmlEl('a', '', 'Open in NLM RxNav', line);
    link.href = `https://mor.nlm.nih.gov/RxNav/search?searchBy=RXCUI&searchTerm=${view.concept.rxcui}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    line.appendChild(document.createTextNode(' · '));
    const jump = htmlEl('a', '', 'Draw its path to the ingredient', line);
    jump.href = '#';
    jump.addEventListener('click', (event) => {
      event.preventDefault();
      $('dt-name').value = view.concept.name;
      $('dt-results').hidden = true;
      clear($('dt-results'));
      searchSql = '';
      setStatus('dt-status', `From the RxNav tab: term type ${view.concept.tty}, RXCUI ${view.concept.rxcui}.`);
      openTab('drugs');
      showConcept(view.concept.rxcui);
    });

    const grid = $('rn-grid');
    clear(grid);
    const byType = new Map(view.groups.map((group) => [group.tty, group]));
    COLUMNS.forEach((column) => {
      const holder = htmlEl('div', 'rxcol', undefined, grid);
      htmlEl('h3', '', column.title, holder);
      column.types.forEach((tty) => {
        const group = byType.get(tty);
        if (!group) return;
        const box = htmlEl('section', 'rxbox', undefined, holder);
        const head = htmlEl('header', '', undefined, box);
        head.style.setProperty('background', group.colour);
        head.title = group.path ? `RxNav default path: ${group.path.join(' → ')}` : 'RxNav defines no path to this term type from here';
        htmlEl('span', '', `${tty} · ${group.short}`, head);
        htmlEl('span', 'n', fmt(group.concepts.length), head);
        if (group.concepts.length === 0) { htmlEl('div', 'none', 'none', box); return; }
        const list = htmlEl('ul', '', undefined, box);
        group.concepts.slice(0, LIST_CAP).forEach((concept) => {
          const item = htmlEl('li', '', undefined, list);
          const button = htmlEl('button', concept.suppress !== 'N' ? 'gone' : '', concept.name, item);
          button.type = 'button';
          button.title = `${concept.tty} ${concept.rxcui}${concept.suppress !== 'N' ? ` (${STATUS[concept.suppress] || concept.suppress})` : ''}`;
          if (concept.rxcui === view.concept.rxcui) button.setAttribute('aria-current', 'true');
          button.addEventListener('click', () => loadRelated(concept.rxcui));
        });
        if (group.concepts.length > LIST_CAP) htmlEl('div', 'none', `and ${fmt(group.concepts.length - LIST_CAP)} more`, box);
      });
    });
  }

  async function loadRelated(rxcui) {
    centre = rxcui;
    setStatus('rn-status', 'Loading related concepts…');
    [...$('rn-matches').querySelectorAll('button')].forEach((button) => button.setAttribute('aria-pressed', String(Number(button.dataset.rxcui) === rxcui)));
    try {
      const view = await getJson(`/api/rxnav/related?rxcui=${rxcui}${$('rn-obsolete').checked ? '&obsolete=1' : ''}`);
      renderRelated(view);
      const total = view.groups.reduce((sum, group) => sum + group.concepts.length, 0);
      setStatus('rn-status', `${fmt(total)} related concepts, ${view.activeOnly ? 'active only, as RxNav shows them' : 'including obsolete and suppressed ones'}. Click any concept to centre on it.`);
    } catch (error) {
      setStatus('rn-status', error.message, true);
    }
  }

  async function searchRxnav(event) {
    event.preventDefault();
    const term = $('rn-q').value.trim();
    if (!term) { setStatus('rn-status', 'Type a drug name or an RXCUI first.', true); return; }
    setStatus('rn-status', 'Searching…');
    clear($('rn-matches'));
    try {
      const found = await getJson(`/api/rxnav/search?q=${encodeURIComponent(term)}`);
      if (found.concepts.length === 0) {
        $('rn-concept').hidden = true;
        clear($('rn-grid'));
        setStatus('rn-status', `Nothing in RxNorm matches "${found.query}".`);
        return;
      }
      if (found.concepts.length > 1) {
        found.concepts.forEach((concept) => {
          const item = htmlEl('li', '', undefined, $('rn-matches'));
          const button = htmlEl('button', '', `${concept.tty} · ${concept.name}`, item);
          button.type = 'button';
          button.dataset.rxcui = String(concept.rxcui);
          htmlEl('span', 'id', String(concept.rxcui), button);
          statusPill(button, concept.suppress);
          button.addEventListener('click', () => loadRelated(concept.rxcui));
        });
      }
      await loadRelated(found.concepts[0].rxcui);
    } catch (error) {
      setStatus('rn-status', error.message, true);
    }
  }
  $('rn-form').addEventListener('submit', searchRxnav);
  $('rn-obsolete').addEventListener('change', () => { if (centre) loadRelated(centre); });

  // ---------------------------------------------------------------- start
  openTab('paths');
}());
