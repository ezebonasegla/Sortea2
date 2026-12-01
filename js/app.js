/* Sortea2 — UI y lógica del sorteo */
(function () {
  'use strict';

  const STORAGE_KEY = 'sortea2:v1';
  const PALETTE = [
    '#22d3ee', '#a78bfa', '#f472b6', '#facc15', '#34d399', '#fb923c',
    '#60a5fa', '#f87171', '#4ade80', '#e879f9', '#2dd4bf', '#fbbf24',
    '#818cf8', '#fb7185', '#a3e635', '#38bdf8',
  ];

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const rnd = (n) => {
    const u = new Uint32Array(1);
    crypto.getRandomValues(u);
    return Math.floor((u[0] / 4294967296) * n);
  };
  const shuffle = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = rnd(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtTime = (t) => new Date(t).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  /* ------------------------------------------------------------ estado */

  const defaults = () => ({
    a: ['Ana', 'Bruno', 'Carla', 'Diego', 'Elena', 'Facundo'].map((label, i) => ({ id: uid(), label, out: false, color: PALETTE[i] })),
    b: ['Equipo Rojo', 'Equipo Azul', 'Equipo Verde', 'Equipo Naranja', 'Equipo Violeta'].map((label) => ({ id: uid(), label, out: false })),
    config: { removeA: true, removeB: false, speed: 1, perDrop: 1 },
    history: [],
    round: 0,
    colorSeq: 6,
  });

  let state = load();
  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return Object.assign(defaults(), JSON.parse(raw));
    } catch (e) { /* ignore */ }
    return defaults();
  }
  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  const activeA = () => state.a.filter((o) => !o.out);
  const activeB = () => state.b.filter((o) => !o.out);

  /* ------------------------------------------------------------ tablero */

  const board = new window.Sortea2Board($('#board'), { onLand });
  let roundActive = false;
  let inFlight = 0;
  let boardDirty = false;
  let roundIndex = 0;
  let roundSize = 0;
  const resultQueue = [];
  let currentResult = null;

  function syncBoard() {
    if (roundActive) { boardDirty = true; return; }
    boardDirty = false;
    board.clearBalls();
    board.setSlots(activeB().map((o) => ({ id: o.id, label: o.label })));
  }

  /* ------------------------------------------------------------ listas */

  function addOptions(kind, labels, { dedupe = true, replace = false } = {}) {
    const list = state[kind];
    if (replace) list.length = 0;
    const seen = new Set(list.map((o) => o.label.toLowerCase()));
    let added = 0;
    for (let label of labels) {
      label = label.trim();
      if (!label) continue;
      if (dedupe && seen.has(label.toLowerCase())) continue;
      seen.add(label.toLowerCase());
      const item = { id: uid(), label, out: false };
      if (kind === 'a') item.color = PALETTE[state.colorSeq++ % PALETTE.length];
      list.push(item);
      added++;
    }
    save();
    renderLists();
    if (kind === 'b' || replace) syncBoard();
    updateControls();
    return added;
  }

  function splitInput(text) {
    return text.split(/\r?\n|[,;\t]/).map((s) => s.trim()).filter(Boolean);
  }

  function renderLists() {
    for (const kind of ['a', 'b']) {
      const card = $(`.card[data-list="${kind}"]`);
      const ul = $('.opt-list', card);
      const list = state[kind];
      const act = list.filter((o) => !o.out).length;
      const out = list.length - act;
      $('[data-count]', card).textContent = list.length
        ? `${act} activa${act === 1 ? '' : 's'}${out ? ` · ${out} eliminada${out === 1 ? '' : 's'}` : ''}`
        : 'Sin opciones';
      if (!list.length) {
        ul.innerHTML = `<li class="empty">${kind === 'a' ? 'Agregá las opciones que van a caer como pelotitas' : 'Agregá las casillas donde caen las pelotitas'}</li>`;
        continue;
      }
      let bi = 0;
      ul.innerHTML = list
        .map((o) => {
          const lead = kind === 'a'
            ? `<span class="dot" style="background:${o.color};color:${o.color}"></span>`
            : `<span class="num">${o.out ? '–' : ++bi}</span>`;
          const hits = state.history.filter((h) => (kind === 'a' ? h.aId : h.bId) === o.id).length;
          return `<li class="opt${o.out ? ' out' : ''}" data-id="${o.id}">
            ${lead}
            <span class="label" title="${esc(o.label)}">${esc(o.label)}</span>
            ${hits ? `<span class="meta" title="Veces sorteada">×${hits}</span>` : ''}
            ${o.out
              ? `<button class="icon-btn x" data-act="restore" title="Restaurar"><svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5"/></svg></button>`
              : `<button class="icon-btn x" data-act="remove" title="Quitar"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`}
          </li>`;
        })
        .join('');
    }
  }

  // quick add + acciones por tarjeta
  for (const kind of ['a', 'b']) {
    const card = $(`.card[data-list="${kind}"]`);
    const form = $('.quick-add', card);
    const input = $('input', form);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const items = splitInput(input.value);
      if (!items.length) return;
      const n = addOptions(kind, items);
      if (!n) toast('Esa opción ya existe');
      else if (n > 1) toast(`Se agregaron ${n} opciones`);
      input.value = '';
      input.focus();
    });
    input.addEventListener('paste', (e) => {
      const text = (e.clipboardData || window.clipboardData).getData('text');
      if (/[\n,;\t]/.test(text)) {
        e.preventDefault();
        const n = addOptions(kind, splitInput(text));
        toast(`Se agregaron ${n} opciones`);
      }
    });
    $('[data-action="bulk"]', card).addEventListener('click', () => openBulk(kind));
    $('[data-action="clear"]', card).addEventListener('click', () => {
      if (!state[kind].length) return;
      if (!armed(`clear-${kind}`, `Hacé clic de nuevo para borrar todas las ${kind === 'a' ? 'pelotitas' : 'casillas'}`)) return;
      state[kind] = [];
      save();
      renderLists();
      if (kind === 'b') syncBoard();
      updateControls();
    });
    $('.opt-list', card).addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const id = btn.closest('.opt').dataset.id;
      const idx = state[kind].findIndex((o) => o.id === id);
      if (idx < 0) return;
      if (btn.dataset.act === 'remove') state[kind].splice(idx, 1);
      else state[kind][idx].out = false;
      save();
      renderLists();
      if (kind === 'b') syncBoard();
      updateControls();
    });
  }

  $('#btn-restore-all').addEventListener('click', () => {
    let n = 0;
    for (const o of [...state.a, ...state.b]) if (o.out) { o.out = false; n++; }
    save();
    renderLists();
    syncBoard();
    updateControls();
    toast(n ? `Se restauraron ${n} opciones` : 'No hay opciones eliminadas');
  });

  /* ------------------------------------------------------------ config */

  const cfgA = $('#cfg-remove-a');
  const cfgB = $('#cfg-remove-b');
  const cfgSpeed = $('#cfg-speed');
  const cfgPer = $('#cfg-per');

  function applyConfig() {
    const c = state.config;
    cfgA.checked = c.removeA;
    cfgB.checked = c.removeB;
    cfgSpeed.value = c.speed;
    $('#cfg-speed-out').textContent = `${c.speed}×`;
    cfgPer.value = c.perDrop;
    board.timeScale = c.speed;
    board.exclusive = c.removeB;
  }
  cfgA.addEventListener('change', () => { state.config.removeA = cfgA.checked; save(); updateControls(); });
  cfgB.addEventListener('change', () => { state.config.removeB = cfgB.checked; board.exclusive = cfgB.checked; save(); updateControls(); });
  cfgSpeed.addEventListener('input', () => {
    state.config.speed = parseFloat(cfgSpeed.value);
    board.timeScale = state.config.speed;
    $('#cfg-speed-out').textContent = `${state.config.speed}×`;
    save();
  });
  function setPer(v) {
    state.config.perDrop = Math.max(1, Math.min(20, parseInt(v, 10) || 1));
    cfgPer.value = state.config.perDrop;
    save();
    updateControls();
  }
  cfgPer.addEventListener('change', () => setPer(cfgPer.value));
  $$('.stepper [data-step]').forEach((b) => b.addEventListener('click', () => setPer(state.config.perDrop + +b.dataset.step)));

  /* ------------------------------------------------------------ sorteo */

  function plannedCount() {
    const c = state.config;
    let k = c.perDrop;
    if (c.removeA) k = Math.min(k, activeA().length);
    if (c.removeB) k = Math.min(k, activeB().length);
    return k;
  }

  function updateControls() {
    const btn = $('#btn-launch');
    const status = $('#status');
    const a = activeA().length;
    const b = activeB().length;
    const k = plannedCount();
    const hint = $('#cfg-per-hint');
    hint.textContent = k < state.config.perDrop && a && b ? `se lanzarán ${k}` : '';

    board.emptyMessage = '';
    if (roundActive) {
      btn.disabled = true;
      status.innerHTML = `Ronda <b>${roundIndex}</b> · cayendo <b>${inFlight}</b> pelotita${inFlight === 1 ? '' : 's'}…`;
      return;
    }
    btn.disabled = !a || !b;
    $('span', btn).textContent = k > 1 ? `Lanzar ${k}` : 'Lanzar';
    if (!state.a.length || !state.b.length) {
      status.textContent = 'Agregá pelotitas (A) y casillas (B) para empezar';
    } else if (!a || !b) {
      status.innerHTML = `<b>Sorteo terminado</b> · no quedan ${!a ? 'pelotitas' : 'casillas'} activas`;
      if (state.b.length && !b) board.emptyMessage = 'Todas las casillas fueron ocupadas';
    } else {
      status.innerHTML = `<b>${a}</b> pelotita${a === 1 ? '' : 's'} · <b>${b}</b> casilla${b === 1 ? '' : 's'} disponibles`;
    }
  }

  function launch() {
    if (roundActive || !$('#result-modal').hidden || !$('#bulk-modal').hidden) return;
    const pool = activeA();
    if (!pool.length || !activeB().length) {
      toast('Faltan opciones activas');
      return;
    }
    const k = plannedCount();
    let picks = shuffle(pool).slice(0, k);
    while (picks.length < k) picks.push(pool[rnd(pool.length)]); // con repetición si no alcanza

    roundActive = true;
    roundIndex = ++state.round;
    roundSize = k;
    inFlight = k;
    board.clearLanded();
    board.exclusive = state.config.removeB;
    board.drop(picks.map((o, i) => ({ id: o.id, label: o.label, color: o.color, meta: { order: i + 1 } })));
    save();
    updateControls();
  }

  function onLand(ball, slot) {
    const a = state.a.find((o) => o.id === ball.id);
    const b = state.b.find((o) => o.id === slot.id);
    const res = {
      n: state.history.length + 1,
      round: roundIndex,
      order: ball.meta ? ball.meta.order : 1,
      of: roundSize,
      aId: ball.id,
      aLabel: a ? a.label : ball.label,
      bId: slot.id,
      bLabel: b ? b.label : slot.label,
      slotNum: slot.index + 1,
      slotCount: board.slots.length,
      color: ball.color,
      time: Date.now(),
      removedA: false,
      removedB: false,
    };
    if (state.config.removeA && a && !a.out) { a.out = true; res.removedA = true; }
    if (state.config.removeB && b && !b.out) { b.out = true; res.removedB = true; board.sealSlot(slot.id); }
    state.history.push(res);
    inFlight--;
    save();
    renderLists();
    renderHistory(true);
    updateControls();

    resultQueue.push(res);
    if (!currentResult) showNextResult();
  }

  function endRoundIfDone() {
    if (!roundActive || inFlight > 0 || currentResult) return;
    roundActive = false;
    // Re-arma el tablero solo si cambió el set de casillas activas
    const want = activeB().map((o) => o.id).join('|');
    const have = board.slots.filter((s) => !s.sealed).map((s) => s.id).join('|');
    if (boardDirty || want !== have || board.slots.some((s) => s.sealed)) syncBoard();
    updateControls();
  }

  /* ------------------------------------------------------------ modal resultado */

  const modal = $('#result-modal');

  function showNextResult() {
    currentResult = resultQueue.shift() || null;
    if (!currentResult) {
      modal.hidden = true;
      board.paused = false;
      endRoundIfDone();
      return;
    }
    board.paused = true;
    const r = currentResult;
    $('#result-eyebrow').textContent = `Resultado #${r.n} · Ronda ${r.round}${r.of > 1 ? ` · Pelotita ${r.order} de ${r.of}` : ''}`;
    $('#result-ball').style.setProperty('--ball', r.color);
    $('#result-a').textContent = r.aLabel;
    $('#result-b').textContent = r.bLabel;
    $('#result-slot-num').textContent = r.slotNum;

    const timesA = state.history.filter((h) => h.aId === r.aId).length;
    const timesB = state.history.filter((h) => h.bId === r.bId).length;
    const timesPair = state.history.filter((h) => h.aId === r.aId && h.bId === r.bId).length;
    const badges = [];
    badges.push(r.removedA ? '<span class="badge red">Pelotita eliminada</span>' : '<span class="badge">Pelotita sigue en juego</span>');
    badges.push(r.removedB ? '<span class="badge red">Casilla cerrada</span>' : '<span class="badge">Casilla sigue abierta</span>');
    if (timesPair > 1) badges.push(`<span class="badge green">Combinación repetida ×${timesPair}</span>`);
    $('#result-badges').innerHTML = badges.join('');

    const stats = [
      ['Hora', fmtTime(r.time)],
      ['Casilla', `${r.slotNum} de ${r.slotCount}`],
      ['Veces que salió esta A', timesA],
      ['Pelotitas en esta B', timesB],
      ['Pelotitas A activas', `${activeA().length} / ${state.a.length}`],
      ['Casillas B activas', `${activeB().length} / ${state.b.length}`],
    ];
    $('#result-stats').innerHTML = stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('');

    const pending = resultQueue.length + Math.max(0, inFlight);
    $('#btn-continue span').textContent = resultQueue.length ? `Siguiente (${resultQueue.length})` : pending ? 'Seguir cayendo' : 'Continuar';

    modal.hidden = false;
    confetti(r.color);
    setTimeout(() => $('#btn-continue').focus(), 50);
  }

  function confetti(color) {
    const box = $('.confetti', modal);
    box.innerHTML = '';
    const colors = [color, '#7c8cff', '#f472b6', '#facc15', '#ffffff'];
    for (let i = 0; i < 46; i++) {
      const el = document.createElement('i');
      el.style.left = `${Math.random() * 100}%`;
      el.style.background = colors[i % colors.length];
      el.style.setProperty('--dx', `${(Math.random() - 0.5) * 160}px`);
      el.style.setProperty('--rot', `${Math.random() * 720 - 360}deg`);
      el.style.animationDelay = `${Math.random() * 0.25}s`;
      box.appendChild(el);
    }
  }

  $('#btn-continue').addEventListener('click', () => showNextResult());
  $('#btn-copy-result').addEventListener('click', () => {
    if (!currentResult) return;
    copy(`${currentResult.aLabel} → ${currentResult.bLabel}`);
  });
  modal.addEventListener('click', (e) => { if (e.target === modal) showNextResult(); });

  /* ------------------------------------------------------------ historial */

  function renderHistory(fresh = false) {
    const ol = $('#history');
    const h = state.history;
    $('#history-count').textContent = h.length ? `${h.length} resultado${h.length === 1 ? '' : 's'}` : 'Todavía no hay resultados';
    if (!h.length) {
      ol.innerHTML = '<li class="empty" style="display:block">Los resultados aparecen acá</li>';
      return;
    }
    ol.innerHTML = h
      .slice()
      .reverse()
      .slice(0, 300)
      .map((r, i) => `<li class="${fresh && i === 0 ? 'fresh' : ''}">
        <span class="n">#${r.n}</span>
        <span class="pair"><span class="dot" style="background:${r.color}"></span><span title="${esc(r.aLabel)}">${esc(r.aLabel)}</span><span class="arrow">→</span><span class="b" title="${esc(r.bLabel)}">${esc(r.bLabel)}</span></span>
        <time>${fmtTime(r.time)}</time>
      </li>`)
      .join('');
  }

  $('#btn-copy-history').addEventListener('click', () => {
    if (!state.history.length) return toast('El historial está vacío');
    copy(state.history.map((r) => `#${r.n}\t${r.aLabel}\t→\t${r.bLabel}`).join('\n'));
  });
  $('#btn-csv').addEventListener('click', () => {
    if (!state.history.length) return toast('El historial está vacío');
    const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const rows = [['#', 'Ronda', 'Pelotita (A)', 'Casilla (B)', 'Fecha y hora'].map(q).join(',')];
    for (const r of state.history) rows.push([r.n, r.round, r.aLabel, r.bLabel, new Date(r.time).toLocaleString('es')].map(q).join(','));
    const blob = new Blob(['﻿' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sortea2-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
  $('#btn-clear-history').addEventListener('click', () => {
    if (!state.history.length || !armed('clear-history', 'Hacé clic de nuevo para limpiar el historial')) return;
    state.history = [];
    state.round = 0;
    save();
    renderHistory();
    renderLists();
  });

  /* ------------------------------------------------------------ carga masiva */

  const bulk = $('#bulk-modal');
  const bulkText = $('#bulk-text');
  let bulkTarget = 'a';

  function openBulk(kind) {
    bulkTarget = kind;
    $$('#bulk-target button').forEach((b) => b.classList.toggle('active', b.dataset.target === kind));
    bulkText.value = '';
    $('#bulk-replace').checked = false;
    updateBulkPreview();
    bulk.hidden = false;
    setTimeout(() => bulkText.focus(), 30);
  }
  function closeBulk() { bulk.hidden = true; }
  function updateBulkPreview() {
    const n = splitInput(bulkText.value).length;
    $('#bulk-preview').textContent = n ? `${n} opción${n === 1 ? '' : 'es'} detectada${n === 1 ? '' : 's'}` : '';
    $('#btn-bulk-add').disabled = !n;
  }
  $$('#bulk-target button').forEach((b) => b.addEventListener('click', () => {
    bulkTarget = b.dataset.target;
    $$('#bulk-target button').forEach((x) => x.classList.toggle('active', x === b));
  }));
  bulkText.addEventListener('input', updateBulkPreview);
  $$('[data-close]', bulk).forEach((b) => b.addEventListener('click', closeBulk));
  bulk.addEventListener('click', (e) => { if (e.target === bulk) closeBulk(); });
  $('#btn-gen').addEventListener('click', () => {
    const from = parseInt($('#gen-from').value, 10);
    const to = parseInt($('#gen-to').value, 10);
    if (Number.isNaN(from) || Number.isNaN(to)) return;
    const step = from <= to ? 1 : -1;
    const count = Math.abs(to - from) + 1;
    if (count > 1000) return toast('Máximo 1000 números por vez');
    const prefix = $('#gen-prefix').value;
    const items = [];
    for (let i = from; step > 0 ? i <= to : i >= to; i += step) items.push(`${prefix}${prefix && !/\s$/.test(prefix) ? ' ' : ''}${i}`);
    bulkText.value = (bulkText.value.trim() ? bulkText.value.trim() + '\n' : '') + items.join('\n');
    updateBulkPreview();
  });
  $('#btn-bulk-add').addEventListener('click', () => {
    const items = splitInput(bulkText.value);
    if (!items.length) return;
    if (roundActive && bulkTarget === 'b' && $('#bulk-replace').checked) return toast('Esperá a que termine la ronda');
    const n = addOptions(bulkTarget, items, { dedupe: $('#bulk-dedupe').checked, replace: $('#bulk-replace').checked });
    closeBulk();
    toast(`Se agregaron ${n} ${bulkTarget === 'a' ? 'pelotitas' : 'casillas'}`);
  });

  /* ------------------------------------------------------------ utilidades */

  // Confirmación por doble clic (funciona también donde confirm() está bloqueado)
  let armedKey = null;
  let armedTimer;
  function armed(key, msg) {
    if (armedKey === key) {
      armedKey = null;
      clearTimeout(armedTimer);
      return true;
    }
    armedKey = key;
    clearTimeout(armedTimer);
    armedTimer = setTimeout(() => { armedKey = null; }, 3000);
    toast(msg);
    return false;
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }
  function copy(text) {
    const done = () => toast('Copiado al portapapeles');
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { toast('No se pudo copiar'); }
    ta.remove();
  }

  /* ------------------------------------------------------------ teclado */

  $('#btn-launch').addEventListener('click', launch);
  document.addEventListener('keydown', (e) => {
    if (!modal.hidden) {
      if (e.key === 'Enter' || e.key === 'Escape' || e.key === ' ') {
        e.preventDefault();
        showNextResult();
      }
      return;
    }
    if (!bulk.hidden) {
      if (e.key === 'Escape') closeBulk();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $('#btn-bulk-add').click();
      return;
    }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) && document.activeElement.type !== 'checkbox' && document.activeElement.type !== 'range';
    if (e.code === 'Space' && !typing) {
      e.preventDefault();
      launch();
    }
  });

  /* ------------------------------------------------------------ init */

  applyConfig();
  renderLists();
  renderHistory();
  syncBoard();
  updateControls();
})();
