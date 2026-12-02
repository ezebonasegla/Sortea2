/* Sortea2 — UI y lógica del sorteo */
(function () {
  'use strict';

  const STORAGE_KEY = 'sortea2:v6';
  // Colores de ficha que resaltan sobre la cancha cobalto (sin azules)
  // Colores de aro que resaltan sobre el césped (sin verdes)
  const PALETTE = [
    '#7cc7ff', '#ffd400', '#e63946', '#ffffff', '#ff8a00', '#c084fc',
    '#ff5fa2', '#00d1ff', '#ffe066', '#ff6b6b', '#a0e7ff', '#f9a8d4',
    '#fb923c', '#facc15', '#e879f9', '#60a5fa', '#fda4af', '#fdba74',
    '#38bdf8', '#f472b6', '#fef08a', '#a78bfa', '#fca5a5', '#93c5fd',
  ];
  // Lista por defecto: personas (pelotas A) y equipos (arcos B)
  const DEFAULT_A = ['Bona', 'Nico', 'Messi', 'Joako', 'Lucho', 'Colocho', 'Lean', 'Bruno', 'Brian UY', 'Carrega',
    'Forci', 'Nehue', 'Tomi Giacche', 'Nacho Keyn', 'Harut', 'Mathi', 'Joni', 'Elias David', 'Axel Lombardo',
    'Jaike', 'Rama Palumbo', 'Mati V.', 'Seba', 'Martin Rivas'];
  const DEFAULT_B = ['Wolverhampton (1)', 'West Ham (1)', 'Burnley (3)', 'Southampton (4)', 'Middlesbrough (5)',
    'Sheffield United (5)', 'Watford (5)', 'Norwich City (5)', 'Derby County (9)', 'Birmingham City (9)',
    'Stoke City (9)', 'Swansea City (9)', 'Millwall (9)', 'Wrexham (9)', 'Bristol City (15)',
    'West Bromwich Albion (15)', 'Queens Park Rangers (15)', 'Blackburn Rovers (18)', 'Charlton Athletic (18)',
    'Preston North End (18)', 'Portsmouth (18)', 'Bolton Wanderers (19)', 'Cardiff City (19)', 'Lincoln City (19)'];
  const defaultLists = () => ({
    a: DEFAULT_A.map((label, i) => ({ id: uid(), label, out: false, color: PALETTE[i % PALETTE.length] })),
    b: DEFAULT_B.map((label) => ({ id: uid(), label, out: false })),
  });
  const crestHTML = (label, size) => (window.Sortea2Crests ? window.Sortea2Crests.crestSVG(window.Sortea2Crests.crestFor(label), size) : '');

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
    ...defaultLists(),
    config: { removeA: true, removeB: true, speed: 0.75, perDrop: 1 },
    cfgVersion: 4,
    history: [],
    round: 0,
    colorSeq: 24,
  });

  let state = load();
  // ajustes por defecto nuevos sin borrar listas ni historial de quien ya la usaba
  if ((state.cfgVersion || 1) < 2) {
    state.config.speed = 0.75;
    state.cfgVersion = 2;
    save();
  }
  // Lau Bona → Brian UY (también para quien ya tenía la lista guardada)
  if (state.cfgVersion < 3) {
    for (const o of state.a) if (o.label === 'Lau Bona') o.label = 'Brian UY';
    for (const h of state.history) if (h.aLabel === 'Lau Bona') h.aLabel = 'Brian UY';
    state.cfgVersion = 3;
    save();
  }
  // Martin Rivas sin los signos de pregunta
  if (state.cfgVersion < 4) {
    const fix = (l) => (/^Martin Rivas\s*\(¿\?\)$/.test(l) ? 'Martin Rivas' : l);
    for (const o of state.a) o.label = fix(o.label);
    for (const h of state.history) h.aLabel = fix(h.aLabel);
    state.cfgVersion = 4;
    save();
  }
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

  const slotTip = document.createElement('div');
  slotTip.className = 'slot-tip';
  slotTip.hidden = true;
  document.body.appendChild(slotTip);
  let tipFor = null;
  function onHover(slot, cx, cy) {
    if (!slot) {
      slotTip.hidden = true;
      tipFor = null;
      return;
    }
    if (tipFor !== slot.id) {
      tipFor = slot.id;
      const b = state.b.find((o) => o.id === slot.id);
      const goals = state.history.filter((h) => h.bId === slot.id);
      slotTip.innerHTML = `${crestHTML(slot.label, 64)}<div><strong>${esc(slot.label)}</strong>` +
        `<span>Arco ${slot.index + 1} de ${board.slots.length}${b && b.out ? ' · <em>cerrado</em>' : ''}</span>` +
        (goals.length ? `<span>Gol de ${goals.map((g) => esc(g.aLabel)).join(', ')}</span>` : '') + `</div>`;
    }
    slotTip.hidden = false;
    const w = slotTip.offsetWidth;
    const h = slotTip.offsetHeight;
    slotTip.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, cx - w / 2))}px`;
    slotTip.style.top = `${Math.max(8, cy - h - 18)}px`;
  }

  const board = new window.Sortea2Board($('#board'), { onLand, onHover });
  window.__sortea2Board = board; // para diagnóstico desde la consola
  let roundActive = false;
  let inFlight = 0;
  let boardDirty = false;
  let roundIndex = 0;
  let roundSize = 0;
  const resultQueue = [];
  let currentResult = null;

  const boardSlots = () => state.b.map((o) => ({ id: o.id, label: o.label, sealed: o.out, crestKey: o.crestImg ? o.crestImg.length : 0 }));
  /** Escudos subidos a mano: se guardan con el equipo y tienen prioridad. */
  function applyCustomCrests() {
    if (!window.Sortea2Crests || !window.Sortea2Crests.setCustom) return;
    for (const o of state.b) window.Sortea2Crests.setCustom(o.label, o.crestImg || null);
  }

  function pickCrest(team) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => {
      const file = input.files && input.files[0];
      if (!file) return;
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        // se achica a 160 px para que entre cómodo en el navegador
        const k = Math.min(1, 160 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * k));
        c.height = Math.max(1, Math.round(img.naturalHeight * k));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        team.crestImg = c.toDataURL('image/png');
        save();
        applyCustomCrests();
        renderLists();
        renderHistory();
        syncBoard();
        toast(`Escudo de ${team.label} actualizado`);
      };
      img.onerror = () => toast('No se pudo leer esa imagen');
      img.src = url;
    };
    input.click();
  }

  /** Goles permanentes: cada pelota queda en su arco con el nombre de quien la pateó. */
  function syncGoals() {
    const goals = new Map();
    for (const r of state.history) {
      if (!goals.has(r.bId)) goals.set(r.bId, []);
      goals.get(r.bId).push({ label: r.aLabel, color: r.color });
    }
    board.setGoals(goals);
  }
  function syncBoard() {
    const slots = boardSlots();
    // mismas casillas: solo abre/cierra puertas, sin rearmar (sirve en plena ronda)
    applyCustomCrests();
    syncGoals();
    if (board.slots.length && board.sameSlots(slots)) { board.setSlots(slots); return; }
    if (roundActive) { boardDirty = true; return; }
    boardDirty = false;
    board.clearBalls();
    board.setSlots(slots);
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
        ul.innerHTML = `<li class="empty">${kind === 'a' ? 'Agregá las opciones que van a caer como pelotas' : 'Agregá los arcos donde caen las pelotas'}</li>`;
        continue;
      }
      let bi = 0;
      ul.innerHTML = list
        .map((o) => {
          const lead = kind === 'a'
            ? `<span class="dot" style="background:${o.color};color:${o.color}"></span>`
            : `<span class="num">${o.out ? '–' : ++bi}</span><button type="button" class="crest-btn" data-act="crest" title="Cambiar escudo (subir imagen)">${crestHTML(o.label, 22)}</button>`;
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
      if (!armed(`clear-${kind}`, `Hacé clic de nuevo para borrar ${kind === 'a' ? 'todas las pelotas' : 'todos los arcos'}`)) return;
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
      if (btn.dataset.act === 'crest') return pickCrest(state[kind][idx]);
      if (btn.dataset.act === 'remove') state[kind].splice(idx, 1);
      else state[kind][idx].out = false;
      save();
      renderLists();
      if (kind === 'b') syncBoard();
      updateControls();
    });
  }

  /** Reinicia el sorteo: historial vacío, todos los arcos abiertos y todas las pelotas en juego. */
  function resetAll() {
    if (!armed('reset-all', 'Hacé clic de nuevo para reiniciar todo (historial, arcos y pelotas)')) return;
    clearTimeout(rollTimer);
    roundToken++;
    if (drawState) drawState = null;
    $('#draw-overlay').hidden = true;
    spinning = false;
    shotChain = Promise.resolve();
    shotsLeft = 0;
    aiming = null;
    firing = false;
    $('#aim').classList.remove('busy');
    board.clearBalls();
    board.aim.active = false;
    board.paused = false;
    resultQueue.length = 0;
    currentResult = null;
    $('#result-modal').hidden = true;
    roundActive = false;
    inFlight = 0;
    pending = [];
    for (const o of [...state.a, ...state.b]) o.out = false;
    state.history = [];
    state.round = 0;
    save();
    renderLists();
    renderHistory();
    syncBoard();
    board.shuffleTraps();
    if (openDrawer) setDrawer(null);
    updateControls();
    toast('Listo: sorteo reiniciado');
  }
  $('#btn-reset-all').addEventListener('click', resetAll);
  $('#btn-reset-all-2').addEventListener('click', resetAll);

  $('#btn-restore-all').addEventListener('click', () => {
    let n = 0;
    for (const o of [...state.a, ...state.b]) if (o.out) { o.out = false; n++; }
    save();
    renderLists();
    syncBoard();
    updateControls();
    toast(n ? `Se restauraron ${n} opciones` : 'No hay opciones eliminadas');
  });

  $('#btn-example').addEventListener('click', () => {
    if (roundActive) return toast('Esperá a que termine la ronda');
    if ((state.a.length || state.b.length || state.history.length) &&
        !armed('example', 'Hacé clic de nuevo para volver a la lista original (personas y equipos)')) return;
    Object.assign(state, defaultLists());
    state.colorSeq = 24;
    state.history = [];
    state.round = 0;
    state.config = { ...state.config, removeA: true, removeB: true, perDrop: 1 };
    save();
    applyConfig();
    renderLists();
    renderHistory();
    syncBoard();
    updateControls();
    toast('Lista original cargada: 24 personas y 24 equipos');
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
  function paintForceMode() {
    $$('#cfg-force-mode button').forEach((b) => b.classList.toggle('active', b.dataset.mode === (state.config.forceMode || 'choose')));
  }
  $$('#cfg-force-mode button').forEach((b) => b.addEventListener('click', () => {
    state.config.forceMode = b.dataset.mode;
    save();
    paintForceMode();
  }));
  paintForceMode();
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
    pending = [];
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
    const exp = $('#btn-export-img-2');
    if (exp) {
      exp.hidden = !state.history.length;
      exp.classList.toggle('done', !!state.history.length && (!activeA().length || !activeB().length));
    }
    const btn = $('#btn-launch');
    const status = $('#status');
    const a = activeA().length;
    const b = activeB().length;
    const k = plannedCount();
    const hint = $('#cfg-per-hint');
    hint.textContent = k < state.config.perDrop && a && b ? `se lanzarán ${k}` : '';

    board.emptyMessage = '';
    $('#sb-a').textContent = `${a}/${state.a.length}`;
    $('#sb-b').textContent = `${b}/${state.b.length}`;
    $('#sb-round').textContent = state.round;
    const pill = $('#history-pill');
    pill.hidden = !state.history.length;
    pill.textContent = state.history.length;
    if (!spinning) {
      $('#draw-overlay').hidden = true;
    const pre = validPending().map((id) => state.a.find((o) => o.id === id));
      renderNextUp(pre);
    }
    const aimEl = $('#aim');
    aimEl.hidden = !aiming;
    $('.stage-info').hidden = !!aiming;
    btn.hidden = roundActive;
    $('#btn-shuffle').hidden = roundActive;
    $('#btn-shuffle').disabled = spinning || state.b.length < 2;
    if (spinning) {
      btn.disabled = true;
      return;
    }
    if (roundActive && shotsLeft > 0 && !aiming) {
      btn.disabled = true;
      status.innerHTML = `Ronda <b>${roundIndex}</b> · el cañón dispara… quedan <b>${shotsLeft}</b>`;
      return;
    }
    if (roundActive) {
      btn.disabled = true;
      status.innerHTML = `Ronda <b>${roundIndex}</b> · en juego <b>${inFlight}</b> pelota${inFlight === 1 ? '' : 's'}…`;
      return;
    }
    btn.disabled = !a || !b;
    $('span', btn).textContent = k > 1 ? `Patear ${k}` : 'Patear';
    if (!state.a.length || !state.b.length) {
      status.textContent = 'Abrí Opciones y agregá pelotas (A) y arcos (B)';
    } else if (!a || !b) {
      status.innerHTML = `<b>Sorteo terminado</b> · no quedan ${!a ? 'pelotas' : 'arcos'} disponibles`;
      if (state.history.length) status.insertAdjacentHTML('beforeend', '<br><button class="btn btn-yellow btn-export done" type="button" onclick="document.getElementById(\'btn-export-img\').click()">Descargar imagen de los cruces</button>');
      if (state.b.length && !b) board.emptyMessage = '¡Todos los arcos están cerrados!';
    } else {
      status.innerHTML = `<b>${a}</b> pelota${a === 1 ? '' : 's'} · <b>${b}</b> arco${b === 1 ? '' : 's'} disponibles`;
    }
  }

  /* Pelotitas pre-sorteadas con el botón "Sortear pelotita" (ids de A) */
  let pending = [];
  let spinning = false;

  function pickBalls() {
    const pool = activeA();
    const k = plannedCount();
    const picks = shuffle(pool).slice(0, k);
    while (picks.length < k) picks.push(pool[rnd(pool.length)]); // con repetición si no alcanza
    return picks;
  }

  function validPending() {
    const act = new Set(activeA().map((o) => o.id));
    pending = pending.filter((id) => act.has(id)).slice(0, plannedCount());
    return pending;
  }

  function renderNextUp(items, spin = false) {
    const box = $('#next-up');
    const key = (spin ? 's:' : '') + items.map((o) => o.id).join('|');
    if (!spin && box.dataset.key === key) return; // evita re-animar lo mismo
    box.dataset.key = key;
    if (!items.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = `<span class="lead">${spin ? 'Sorteando…' : items.length > 1 ? 'Van a caer:' : 'Va a caer:'}</span>` +
      items.map((o) => `<span class="chip${spin ? ' spin' : ''}"><i style="background:${o.color}"></i><span>${esc(o.label)}</span></span>`).join('');
  }

  /* ------------------------------------------------------------ cinta del sorteo */

  let drawState = null; // { skip(), skipping }
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

  function ribbonCard(o) {
    return `<div class="r-card"><span class="r-ball" style="--c:${o.color}"></span><span class="r-name">${esc(o.label)}</span></div>`;
  }

  function ribbonBurst(color) {
    const box = $('.draw-confetti');
    box.innerHTML = '';
    const colors = [color, '#ffd400', '#ffffff', '#e63946', '#7cc7ff'];
    for (let i = 0; i < 50; i++) {
      const el = document.createElement('i');
      const ang = Math.random() * Math.PI * 2;
      const dist = 120 + Math.random() * 380;
      el.style.background = colors[i % colors.length];
      el.style.setProperty('--dx', `${Math.cos(ang) * dist}px`);
      el.style.setProperty('--dy', `${Math.sin(ang) * dist * 0.6}px`);
      el.style.setProperty('--rot', `${Math.random() * 720 - 360}deg`);
      box.appendChild(el);
    }
  }

  /** Una pasada de la cinta: arranca hacia un lado, corre, se pasa y vuelve hasta el elegido. */
  function spinRibbon(pool, winner, first, done, fast = false) {
    const track = $('#ribbon-track');
    const ribbon = $('#ribbon');
    const N = 46;
    const WIN = 38;
    const cards = Array.from({ length: N }, (_, i) => (i === WIN ? winner : pool[rnd(pool.length)]));
    track.innerHTML = cards.map(ribbonCard).join('');
    const els = Array.from(track.children);
    const pitch = els[1].offsetLeft - els[0].offsetLeft;
    const cardW = els[0].offsetWidth;
    const vw = ribbon.clientWidth;
    const center = (i) => -(i * pitch + cardW / 2 - vw / 2);
    const target = center(WIN) + (Math.random() - 0.5) * cardW * 0.5;
    const start = center(3);
    const windUp = start + pitch * 0.7;          // amague hacia el otro lado
    const over = target - pitch * (0.45 + Math.random() * 0.35); // se pasa
    const T0 = fast ? 60 : 180;
    const T1 = fast ? 420 : first ? 1400 : 1000;
    const T2 = fast ? 170 : 420;
    let hot = -1;
    let raf = 0;
    const t0 = performance.now();
    const setX = (x) => {
      track.style.transform = `translateX(${x}px)`;
      const idx = Math.round((-x + vw / 2 - cardW / 2) / pitch);
      if (idx !== hot) {
        if (els[hot]) els[hot].classList.remove('hot');
        if (els[idx]) els[idx].classList.add('hot');
        hot = idx;
      }
    };
    const finish = () => {
      cancelAnimationFrame(raf);
      setX(target);
      if (els[hot]) els[hot].classList.remove('hot');
      els[WIN].classList.add('win');
      done();
    };
    const frame = (now) => {
      const t = now - t0;
      if (t < T0) setX(start + (windUp - start) * easeInOut(t / T0));
      else if (t < T0 + T1) setX(windUp + (over - windUp) * easeOutCubic((t - T0) / T1));
      else if (t < T0 + T1 + T2) setX(over + (target - over) * easeInOut((t - T0 - T1) / T2));
      else return finish();
      raf = requestAnimationFrame(frame);
    };
    setX(start);
    raf = requestAnimationFrame(frame);
    return finish;
  }

  /** Sortea qué pelota(s) caen con una cinta épica en el medio de la cancha. */
  function drawBalls(then) {
    if (roundActive || spinning || !$('#result-modal').hidden || !$('#bulk-modal').hidden) return;
    const pool = activeA();
    if (!pool.length || !activeB().length) return toast('Faltan opciones activas');
    const final = pickBalls();
    const k = final.length;
    if (openDrawer) setDrawer(null);
    spinning = true;
    renderNextUp([]);
    updateControls();

    const ov = $('#draw-overlay');
    const title = $('#draw-title');
    const picked = $('#draw-picked');
    picked.innerHTML = '';
    $('#ribbon-track').innerHTML = '';
    ov.hidden = false;

    const chip = (o) => `<span class="chip"><i style="background:${o.color}"></i><span>${esc(o.label)}</span></span>`;
    let i = 0;
    let finishCurrent = null;
    let timer = 0;
    const st = { skipping: false };
    drawState = st;

    const close = () => {
      spinning = false;
      drawState = null;
      if (typeof then !== 'function') {
        pending = final.map((o) => o.id);
        renderNextUp(final);
      }
      updateControls();
      timer = setTimeout(() => {
        ov.hidden = true;
        if (typeof then === 'function') then(final); // arranca la ronda con las elegidas
      }, st.skipping ? 0 : 1100);
    };
    const next = () => {
      if (i >= k) {
        title.textContent = k > 1 ? `¡Salen ${k} pelotas!` : `¡Sale ${final[0].label}!`;
        title.classList.add('win');
        return close();
      }
      title.classList.remove('win');
      title.textContent = k > 1 ? `Sorteando pelota ${i + 1} de ${k}` : 'Sorteando pelota';
      const winner = final[i];
      // las ya elegidas no vuelven a aparecer en la cinta (si hay suficientes)
      const rest = pool.filter((o) => !final.slice(0, i).includes(o));
      finishCurrent = spinRibbon(rest.length ? rest : pool, winner, i === 0, () => {
        finishCurrent = null;
        picked.insertAdjacentHTML('beforeend', chip(winner));
        title.textContent = `¡${winner.label}!`;
        title.classList.add('win');
        ribbonBurst(winner.color);
        i++;
        timer = setTimeout(next, st.skipping ? 0 : 900);
      });
    };
    st.skip = () => {
      if (st.skipping) {
        ov.hidden = true;
        return;
      }
      st.skipping = true;
      clearTimeout(timer);
      if (finishCurrent) finishCurrent();
      while (i < k) {
        picked.insertAdjacentHTML('beforeend', chip(final[i]));
        i++;
      }
      next();
    };
    next();
  }

  $('#draw-overlay').addEventListener('click', () => {
    if (drawState) drawState.skip();
    else $('#draw-overlay').hidden = true;
  });

  /*
   * Patear: la cinta elige rápido a quién(es) patean (1 o una ráfaga de N),
   * se elige la fuerza (o aleatoria) y el cañón dispara las N una atrás de otra.
   */
  let aiming = null;      // { picks }
  let firing = false;     // girando la fuerza aleatoria
  let rollTimer = 0;
  let roundPicks = [];
  let roundToken = 0;     // invalida animaciones pendientes al reiniciar
  let shotChain = Promise.resolve();
  let shotsLeft = 0;      // disparos de la ráfaga que todavía no salieron

  function launch() {
    if (roundActive || spinning || !$('#result-modal').hidden || !$('#bulk-modal').hidden) return;
    if (!activeA().length || !activeB().length) {
      toast('Faltan opciones activas');
      return;
    }
    if (openDrawer) setDrawer(null);
    startRound(pickBalls()); // quiénes patean se sortea ya (crypto); la cinta lo revela
  }

  function startRound(picks) {
    const k = picks.length;
    if (!k) return;
    roundActive = true;
    roundIndex = ++state.round;
    roundSize = k;
    inFlight = k;
    board.clearLanded();
    board.shuffleTraps(); // trampas en lugares nuevos en cada ronda
    board.exclusive = state.config.removeB;
    board.sealOnLand = state.config.removeB;
    roundPicks = picks;
    roundToken++;
    save();
    revealPicks(picks, () => showAim(picks));
  }

  /** La cinta revela a todos los que patean, uno atrás de otro y rápido si son varios. */
  function revealPicks(picks, then) {
    spinning = true;
    updateControls();
    const ov = $('#draw-overlay');
    const title = $('#draw-title');
    const picked = $('#draw-picked');
    picked.innerHTML = '';
    ov.hidden = false;
    const k = picks.length;
    const fast = k > 1;
    const token = roundToken;
    let i = 0;
    let finish = null;
    let timer = 0;
    const chip = (o) => `<span class="chip"><i style="background:${o.color}"></i><span>${esc(o.label)}</span></span>`;
    const done = () => {
      clearTimeout(timer);
      if (token !== roundToken) return;
      drawState = null;
      spinning = false;
      ov.hidden = true;
      then();
    };
    const next = () => {
      if (token !== roundToken) return;
      if (i >= k) {
        title.textContent = k > 1 ? `¡Patean ${k}!` : `¡Patea ${picks[0].label}!`;
        title.classList.add('win');
        timer = setTimeout(done, k > 1 ? 450 : 350);
        return;
      }
      title.classList.remove('win');
      title.textContent = k > 1 ? `¿Quién patea? · ${i + 1} de ${k}` : '¿Quién patea?';
      const earlier = picks.slice(0, i);
      const pool = activeA().filter((o) => !earlier.includes(o));
      const winner = picks[i];
      finish = spinRibbon(pool.length ? pool : [winner], winner, i === 0, () => {
        finish = null;
        if (k > 1) picked.insertAdjacentHTML('beforeend', chip(winner));
        title.textContent = `¡${winner.label}!`;
        title.classList.add('win');
        ribbonBurst(winner.color);
        i++;
        timer = setTimeout(next, fast ? 110 : 200);
      }, fast);
    };
    drawState = {
      skip() {
        // saltear: completa todos los nombres al instante
        if (finish) finish();
        clearTimeout(timer);
        while (i < k) {
          if (k > 1) picked.insertAdjacentHTML('beforeend', chip(picks[i]));
          i++;
        }
        done();
      },
    };
    next();
  }

  function showAim(picks) {
    aiming = { picks };
    const k = picks.length;
    $('#aim-dot').style.background = picks[0].color;
    $('#aim-label').textContent = k > 1 ? picks.map((o) => o.label).join(' · ') : picks[0].label;
    $('#aim-name').classList.toggle('multi', k > 1);
    $('#aim-n').textContent = k > 1 ? `${k} pelotas, una atrás de otra` : '';
    const nameEl = $('#aim-name');
    nameEl.style.animation = 'none';
    void nameEl.offsetWidth;
    nameEl.style.animation = '';
    setForce(state.config.lastForce || 50);
    board.aim.active = true;
    updateControls();
    if (state.config.forceMode === 'random') setTimeout(() => fire(null), 300);
    else setTimeout(() => $('#aim-fire').focus(), 50);
  }

  function setForce(v) {
    const f = Math.max(5, Math.min(100, Math.round(v / 5) * 5));
    $('#aim-range').value = f;
    $('#aim-out').textContent = `${f}%`;
    board.aim.force = f;
    return f;
  }

  /**
   * Dispara la ráfaga. force null = aleatoria: cada pelota sale con su propia
   * fuerza al azar (de a 5 %). El cañón las tira una atrás de otra.
   */
  function fire(force) {
    if (!aiming || firing) return;
    const { picks } = aiming;
    const random = force == null;
    const go = (forces) => {
      firing = false;
      $('#aim-out').classList.remove('rolling');
      if (!random) {
        state.config.lastForce = forces[0];
        save();
      }
      aiming = null; // la ronda ya disparó: no se puede volver a disparar
      board.aim.active = false;
      const token = roundToken;
      shotsLeft = picks.length;
      let prevSpawn = 0;
      picks.forEach((o, i) => {
        shotChain = shotChain.then(() => {
          if (token !== roundToken || !roundActive) return null;
          const f = forces[i];
          return board.shoot({ id: o.id, label: o.label, color: o.color, meta: { order: i + 1, force: f, random } }, f, {
            minSpawn: prevSpawn ? prevSpawn + window.Sortea2Board.VOLLEY_GAP : 0,
          }).then((plan) => {
            if (plan) prevSpawn = plan.spawnStep;
            shotsLeft--;
            updateControls();
            return plan;
          });
        });
      });
      updateControls();
    };
    if (!random) {
      const f = setForce(force);
      return go(picks.map(() => f));
    }
    // fuerza aleatoria: el medidor gira y frena; cada pelota con la suya
    firing = true;
    const forces = picks.map(() => (1 + rnd(20)) * 5);
    const out = $('#aim-out');
    out.classList.add('rolling');
    let n = 0;
    const roll = () => {
      if (n++ < 10) {
        setForce((1 + rnd(20)) * 5);
        rollTimer = setTimeout(roll, 30 + n * 9);
      } else {
        setForce(forces[0]);
        out.classList.remove('rolling');
        rollTimer = setTimeout(() => go(forces), 250);
      }
    };
    roll();
  }

  $('#aim-range').addEventListener('input', (e) => setForce(+e.target.value));
  $$('.aim-step').forEach((b) => b.addEventListener('click', () => setForce(+$('#aim-range').value + +b.dataset.f)));
  $('#aim-fire').addEventListener('click', () => fire(+$('#aim-range').value));
  $('#aim-random').addEventListener('click', () => fire(null));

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
      force: ball.meta ? ball.meta.force : null,
      randomForce: ball.meta ? !!ball.meta.random : false,
    };
    if (state.config.removeA && a && !a.out) { a.out = true; res.removedA = true; }
    if (state.config.removeB && b && !b.out) { b.out = true; res.removedB = true; }
    state.history.push(res);
    syncGoals();
    inFlight--;
    save();
    renderLists();
    renderHistory(true);
    updateControls();

    resultQueue.push(res);
    if (roundSize > 1) {
      // ráfaga: la ventana espera a que entren todas y muestra un resumen
      if (inFlight <= 0 && !currentResult) showRoundSummary();
    } else if (!currentResult) {
      showNextResult();
    }
  }

  /** Resumen de una ráfaga: todos los goles de la ronda en una sola ventana. */
  function showRoundSummary() {
    const items = resultQueue.splice(0);
    if (!items.length) return showNextResult();
    currentResult = { summary: true, items };
    board.paused = true;
    $('.combo', modal).hidden = true;
    $('#result-badges').hidden = true;
    $('#result-stats').hidden = true;
    const list = $('#result-list');
    list.hidden = false;
    $('#result-eyebrow').textContent = `Ronda ${items[0].round} · ${items.length} goles`;
    list.innerHTML = items
      .map((r) => `<li>
        <span class="gl-ball" style="--ball:${r.color}"></span>
        <strong class="gl-a">${esc(r.aLabel)}</strong>
        <span class="gl-arrow">→</span>
        ${crestHTML(r.bLabel, 30)}
        <strong class="gl-b">${esc(r.bLabel)}</strong>
        <span class="gl-f">${r.force != null ? `${r.force}%` : ''}</span>
      </li>`)
      .join('');
    $('#btn-continue span').textContent = 'Continuar';
    modal.hidden = false;
    confetti(items[0].color);
    setTimeout(() => $('#btn-continue').focus(), 50);
  }

  function endRoundIfDone() {
    if (!roundActive || inFlight > 0 || currentResult || aiming || spinning) return;
    roundActive = false;
    if (boardDirty) syncBoard();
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
    $('.combo', modal).hidden = false;
    $('#result-badges').hidden = false;
    $('#result-stats').hidden = false;
    $('#result-list').hidden = true;
    $('#result-eyebrow').textContent = `Resultado #${r.n} · Ronda ${r.round}${r.of > 1 ? ` · Pelota ${r.order} de ${r.of}` : ''}`;
    $('#result-ball').style.setProperty('--ball', r.color);
    $('#result-a').textContent = r.aLabel;
    $('#result-b').textContent = r.bLabel;
    $('#result-slot-num').innerHTML = crestHTML(r.bLabel, 50) || esc(r.slotNum);

    const timesA = state.history.filter((h) => h.aId === r.aId).length;
    const timesB = state.history.filter((h) => h.bId === r.bId).length;
    const timesPair = state.history.filter((h) => h.aId === r.aId && h.bId === r.bId).length;
    const badges = [];
    badges.push(r.removedA ? '<span class="badge red">Pelota eliminada</span>' : '<span class="badge">Pelota sigue en juego</span>');
    badges.push(r.removedB ? '<span class="badge red">Arco cerrado · tarjeta roja</span>' : '<span class="badge">Arco sigue abierto</span>');
    if (timesPair > 1) badges.push(`<span class="badge green">Combinación repetida ×${timesPair}</span>`);
    $('#result-badges').innerHTML = badges.join('');

    const stats = [
      ['Fuerza', r.force != null ? `${r.force}%${r.randomForce ? ' (aleatoria)' : ''}` : '—'],
      ['Hora', fmtTime(r.time)],
      ['Arco', `${r.slotNum} de ${r.slotCount}`],
      ['Veces que salió esta A', timesA],
      ['Goles en este arco', timesB],
      ['Pelotas A en juego', `${activeA().length}/${state.a.length}`],
      ['Arcos B abiertos', `${activeB().length}/${state.b.length}`],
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
    const colors = [color, '#ffd400', '#2f9e4f', '#ffffff', '#e63946', '#7cc7ff'];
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
    if (currentResult.summary) copy(currentResult.items.map((r) => `${r.aLabel} → ${r.bLabel}`).join('\n'));
    else copy(`${currentResult.aLabel} → ${currentResult.bLabel}`);
  });
  modal.addEventListener('click', (e) => { if (e.target === modal) showNextResult(); });

  /* ------------------------------------------------------------ historial */

  function renderHistory(fresh = false) {
    const h = state.history;
    $('#history-count').textContent = h.length ? `${h.length} resultado${h.length === 1 ? '' : 's'}` : 'Todavía no hay resultados';
    $('#side-count').textContent = h.length ? `${h.length} de ${state.b.length}` : '';
    for (const ol of [$('#history'), $('#side-history')]) {
      if (!h.length) {
        ol.innerHTML = '<li class="empty" style="display:block">Los goles aparecen acá</li>';
        continue;
      }
      ol.innerHTML = historyHTML(h, fresh);
    }
  }

  function historyHTML(h, fresh) {
    return h
      .slice()
      .reverse()
      .slice(0, 300)
      .map((r, i) => `<li class="${fresh && i === 0 ? 'fresh' : ''}">
        <span class="n">#${r.n}</span>
        <span class="pair"><span class="dot" style="background:${r.color}"></span><span title="${esc(r.aLabel)}">${esc(r.aLabel)}</span><span class="arrow">→</span>${crestHTML(r.bLabel, 16)}<span class="b" title="${esc(r.bLabel)}">${esc(r.bLabel)}</span></span>
        <time>${fmtTime(r.time)}</time>
      </li>`)
      .join('');
  }

  $('#btn-copy-history').addEventListener('click', () => {
    if (!state.history.length) return toast('El historial está vacío');
    copy(state.history.map((r) => `#${r.n}\t${r.aLabel}\t→\t${r.bLabel}`).join('\n'));
  });
  /* ------------------------------------------------------------ imagen para compartir */

  /** Arma una imagen con quién quedó con qué equipo (escudo y número) y la descarga. */
  async function exportImage(official = true) {
    if (!state.history.length) return toast('Todavía no hay cruces');
    try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (e) { /* ignore */ }
    const C = window.Sortea2Crests;
    // un renglón por persona (último arco al que entró), ordenado por número del equipo
    const byPerson = new Map();
    for (const r of state.history) byPerson.set(r.aId, r);
    const tagOf = (label) => { const m = String(label).match(/\(([^)]*)\)\s*$/); return m ? m[1] : ''; };
    const nameOf = (label) => String(label).replace(/\s*\([^)]*\)\s*$/, '');
    const rows = [...byPerson.values()].sort((a, b) => (parseFloat(tagOf(a.bLabel)) || 0) - (parseFloat(tagOf(b.bLabel)) || 0) || a.bLabel.localeCompare(b.bLabel));
    const nums = rows.map((r) => parseFloat(tagOf(r.bLabel))).filter(Number.isFinite);
    const nMin = Math.min(...nums, 0), nMax = Math.max(...nums, 1);
    const hue = (t) => { const v = parseFloat(t); if (!Number.isFinite(v)) return 50; return 120 * (1 - (nMax > nMin ? (v - nMin) / (nMax - nMin) : 0)); };

    const W = 1080, PAD = 56, HEAD = 230, ROW = 76, FOOT = 90;
    const H = HEAD + rows.length * ROW + FOOT;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const x = c.getContext('2d');
    const DISP = "'Barlow Condensed', Impact, sans-serif";
    const TXT = "Barlow, Arial, sans-serif";
    // césped a franjas
    for (let i = 0, y = 0; y < H; i++, y += 90) { x.fillStyle = i % 2 ? '#2f9e4f' : '#38ad59'; x.fillRect(0, y, W, 90); }
    x.fillStyle = 'rgba(0,0,0,.18)'; x.fillRect(0, 0, W, H);
    // encabezado
    x.fillStyle = '#0d1f14'; x.fillRect(0, 0, W, 170);
    x.fillStyle = '#ffd400'; x.fillRect(0, 170, W, 8);
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = `italic 900 78px ${DISP}`;
    x.lineWidth = 8; x.strokeStyle = '#000'; x.strokeText('SORTEO', W / 2, 72);
    x.fillStyle = '#ffd400'; x.fillText('SORTEO', W / 2, 72);
    x.font = `600 26px ${TXT}`; x.fillStyle = 'rgba(255,255,255,.8)';
    const done = !activeA().length || !activeB().length;
    x.fillText(`${rows.length} cruces · ${new Date().toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' })}${done ? '' : ' · parcial'}`, W / 2, 135);
    // renglones
    rows.forEach((r, i) => {
      const y = HEAD + i * ROW;
      const cy = y + ROW / 2 - 6;
      x.fillStyle = '#ffffff';
      x.beginPath(); x.roundRect ? x.roundRect(PAD, y, W - PAD * 2, ROW - 12, 14) : x.rect(PAD, y, W - PAD * 2, ROW - 12); x.fill();
      x.lineWidth = 3; x.strokeStyle = '#0d1f14'; x.stroke();
      // pelota de color + persona
      x.fillStyle = r.color || '#7cc7ff'; x.beginPath(); x.arc(PAD + 34, cy, 17, 0, Math.PI * 2); x.fill(); x.stroke();
      x.fillStyle = '#fff'; x.beginPath(); x.arc(PAD + 34, cy, 9, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#111'; x.beginPath(); x.arc(PAD + 34, cy, 4, 0, Math.PI * 2); x.fill();
      x.textAlign = 'left'; x.fillStyle = '#0d1f14';
      x.font = `600 34px ${DISP}`;
      const fit = (t, max) => { while (t.length > 1 && x.measureText(t).width > max) t = t.slice(0, -2) + '…'; return t; };
      x.fillText(fit(r.aLabel.toUpperCase(), 330), PAD + 64, cy + 1);
      // flecha
      x.fillStyle = '#2f9e4f'; x.font = `900 34px ${DISP}`; x.textAlign = 'center'; x.fillText('→', PAD + 420, cy);
      // escudo + equipo
      if (C) { const cr = C.crestFor(r.bLabel); C.drawCrest(x, official ? cr : { ...cr, img: null }, PAD + 478, cy, 44); }
      x.textAlign = 'left'; x.fillStyle = '#0d1f14'; x.font = `600 30px ${DISP}`;
      x.fillText(fit(nameOf(r.bLabel).toUpperCase(), 330), PAD + 512, cy + 1);
      // número del equipo, de verde a rojo
      const tag = tagOf(r.bLabel);
      if (tag) {
        const bx = W - PAD - 84;
        x.fillStyle = `hsl(${hue(tag)}, 85%, 46%)`;
        x.beginPath(); x.roundRect ? x.roundRect(bx, y + 9, 70, ROW - 30, 10) : x.rect(bx, y + 9, 70, ROW - 30); x.fill();
        x.lineWidth = 3; x.strokeStyle = '#0d1f14'; x.stroke();
        x.textAlign = 'center'; x.font = `900 38px ${DISP}`;
        x.lineWidth = 5; x.strokeText(tag, bx + 35, cy + 2);
        x.fillStyle = '#fff'; x.fillText(tag, bx + 35, cy + 2);
      }
    });
    x.textAlign = 'center'; x.fillStyle = 'rgba(255,255,255,.85)'; x.font = `800 24px ${DISP}`;
    x.fillText('SORTEA2', W / 2, H - FOOT / 2);

    const name = `sorteo-${new Date().toISOString().slice(0, 10)}.png`;
    const share = (blob) => {
      const file = new File([blob], name, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
        navigator.share({ files: [file], title: 'Sorteo' }).catch(() => {});
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      toast('Imagen descargada');
    };
    try {
      c.toBlob((blob) => (blob ? share(blob) : toast('No se pudo generar la imagen')), 'image/png');
    } catch (e) {
      // el navegador bloqueó usar las imágenes de los escudos (por ejemplo, abriendo el archivo local):
      // se arma igual con los escudos dibujados
      if (official) return exportImage(false);
      toast('No se pudo generar la imagen en este navegador');
    }
  }
  $('#btn-export-img').addEventListener('click', () => exportImage());
  $('#btn-export-img-2').addEventListener('click', () => exportImage());

  $('#btn-csv').addEventListener('click', () => {
    if (!state.history.length) return toast('El historial está vacío');
    const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const rows = [['#', 'Ronda', 'Pelota (A)', 'Arco (B)', 'Fecha y hora'].map(q).join(',')];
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
    syncGoals();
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
    toast(`Se agregaron ${n} ${bulkTarget === 'a' ? 'pelotas' : 'arcos'}`);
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

  /* ------------------------------------------------------------ paneles */

  let openDrawer = null;
  function setDrawer(name) {
    if (openDrawer === name) name = null;
    $$('.drawer').forEach((d) => { d.hidden = d.id !== `drawer-${name}`; });
    $$('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.drawer === name));
    $('#scrim').hidden = !name;
    openDrawer = name;
  }
  $$('.tab-btn').forEach((b) => b.addEventListener('click', () => setDrawer(b.dataset.drawer)));
  $$('[data-close-drawer]').forEach((b) => b.addEventListener('click', () => setDrawer(null)));
  $('#scrim').addEventListener('click', () => setDrawer(null));

  $('#btn-launch').addEventListener('click', launch);

  /** Mezcla el orden de los arcos de abajo (azar criptográfico). */
  $('#btn-shuffle').addEventListener('click', () => {
    if (roundActive || spinning) return toast('Esperá a que termine la ronda');
    if (state.b.length < 2) return;
    state.b = shuffle(state.b);
    save();
    renderLists();
    syncBoard();
    updateControls();
    toast('Arcos mezclados');
  });
  document.addEventListener('keydown', (e) => {
    if (drawState && modal.hidden && ['Enter', 'Escape', ' '].includes(e.key)) {
      e.preventDefault();
      drawState.skip();
      return;
    }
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
    if (e.key === 'Escape' && openDrawer) {
      setDrawer(null);
      return;
    }
    if (aiming && !firing) {
      const step = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[e.key];
      if (step) {
        e.preventDefault();
        setForce(+$('#aim-range').value + step);
        return;
      }
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        fire(+$('#aim-range').value);
        return;
      }
      if (e.key.toLowerCase() === 'r') {
        fire(null);
        return;
      }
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
