/*
 * Sortea2 — Motor del tablero: un pinball sobre una cancha de fútbol.
 *
 * La pelota sale de un cañón a la derecha con la fuerza que elige el usuario
 * (o aleatoria) y desde ahí es física pura: rebota en el techo, jugadores,
 * molinetes, arquero, barreras, conos, VAR y una grilla densa de puntitos.
 *
 * Sorteo justo sin "viento": el arco destino se sortea uniforme y, antes de
 * disparar, se simulan en secreto muchos ángulos del cañón (la puntería la
 * decide el juego) hasta encontrar uno cuya trayectoria física termina en ese
 * arco. La simulación es determinista: el disparo real repite exactamente la
 * trayectoria simulada, sin ninguna fuerza invisible.
 */
(function (global) {
  'use strict';

  const DT = 1 / 240;          // paso fijo de simulación
  const GRAVITY = 1500;        // px/s² en coordenadas lógicas
  const MAX_SPEED = 2300;
  const SLOT_H = 200;
  const SLOT_MIN_W = 48;
  const BALL_R = 11;
  const ROW_GAP = 34;          // grilla de puntitos (con aire para que la pelota fluya)
  const COL_GAP = 42;
  const CELL = 40;             // grilla espacial para buscar puntitos cercanos
  const SPAWN_DELAY = 220;     // pasos entre "¡disparo!" y la salida (animación del cañón)
  const MAX_SIM_STEPS = Math.round(18 / DT);
  const MAX_CANDIDATES = 3000;
  const AIM_MIN = (186 * Math.PI) / 180; // puntería del cañón: de casi horizontal...
  const AIM_MAX = (262 * Math.PI) / 180; // ...a casi vertical, siempre hacia la izquierda
  const BARREL = 58;
  const RAPID_DELAY = 110;     // margen para tiros siguientes de una ráfaga
  const VOLLEY_GAP = 70;       // pasos entre pelotas de una ráfaga (~0,3 s de juego)
  const SCRIPT_SRC = global.document && global.document.currentScript ? global.document.currentScript.src : '';

  const T = {
    ink: '#0d1f14',
    grassA: '#2f9e4f',
    grassB: '#38ad59',
    chalk: 'rgba(255,255,255,0.75)',
    crowdBg: '#0f1b2d',
    net: '#163522',
    post: '#ffffff',
    teamA: '#7cc7ff',
    teamA2: '#ffffff',
    teamB: '#e63946',
    teamB2: '#ffffff',
    cone: '#ff7a1a',
    keeper: '#d7ff3a',
    var: '#ffd400',
    red: '#e63946',
    yellow: '#ffd400',
    font: '"Barlow", "Arial Narrow", ui-sans-serif, system-ui, sans-serif',
    display: '"Barlow Condensed", "Arial Narrow", Impact, ui-sans-serif, sans-serif',
  };

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const crestOf = (label) => (global.Sortea2Crests ? global.Sortea2Crests.crestFor(label) : null);
  const splitLabel = (label) => {
    const m = String(label).match(/^(.*?)\s*\(([^)]*)\)\s*$/);
    return m ? { name: m[1], tag: m[2] } : { name: String(label), tag: '' };
  };
  /** Color de la escala verde → rojo para el número del club (t: 0 = mejor, 1 = peor). */
  const numHue = (t) => 120 * (1 - clamp(t, 0, 1));

  /** Nombre corto para la cancha: sin palabras de relleno ("City", "United"...). */
  const shortName = (name) => {
    const words = name.split(/\s+/);
    const kept = words.filter((w) => !/^(city|county|united|utd|rovers|athletic|wanderers|albion|albiol|fc|cf|town|north|end|rangers|park)$/i.test(w));
    return kept.length ? kept.join(' ') : name;
  };

  /** Azar criptográfico (para sortear destino, semillas y ángulos). */
  function rand() {
    if (global.crypto && global.crypto.getRandomValues) {
      const u = new Uint32Array(1);
      global.crypto.getRandomValues(u);
      return u[0] / 4294967296;
    }
    return Math.random();
  }

  /** PRNG determinista por pelota (mulberry32): la simulación y el disparo real coinciden. */
  function makeRng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Velocidad de salida según la fuerza (5–100 %). */
  const speedFor = (force) => 420 + (clamp(force, 0, 100) / 100) * 1700;

  class Board {
    constructor(canvas, opts = {}) {
      this.canvas = canvas || null;
      this.ctx = canvas ? canvas.getContext('2d') : null;
      this.onLand = opts.onLand || (() => {});
      this.timeScale = 1;
      this.paused = false;
      this.exclusive = false;   // un arco no puede ser destino de dos pelotas en juego
      this.sealOnLand = false;  // cerrar el arco al recibir gol
      this.balls = [];
      this.plans = [];          // disparos en preparación / programados
      this.particles = [];
      this.floaters = [];
      this.slots = [];
      this.t = 0;
      this.stepCount = 0;
      this.acc = 0;
      this.last = 0;
      this.ballSeq = 0;
      this.simulating = false;
      this.emptyMessage = '';
      this.aim = { active: false, force: 50 }; // indicador de fuerza junto al cañón
      this.cannon = { angle: (220 * Math.PI) / 180, target: null, recoil: 0, flash: 0, wobble: 0 };
      this.viewAspect = 1.4;
      if (this.canvas) {
        const p = this.canvas.parentElement;
        if (p.clientWidth && p.clientHeight) this.viewAspect = (p.clientWidth - 28) / (p.clientHeight - 28);
      }
      this.setSlots([]);

      if (this.canvas) {
        if (global.Sortea2Crests) global.Sortea2Crests.onImage = () => { this._staticDirty = true; };
        this._resize = this._resize.bind(this);
        this._frame = this._frame.bind(this);
        if (global.ResizeObserver) new ResizeObserver(this._resize).observe(this.canvas.parentElement);
        global.addEventListener('resize', this._resize);
        this.onHover = opts.onHover || (() => {});
        this.hoverSlot = null;
        const hover = (e) => {
          const r = this.canvas.getBoundingClientRect();
          const x = (e.clientX - r.left - this.ox) / this.scale;
          const y = (e.clientY - r.top - this.oy) / this.scale;
          let sl = null;
          if (y > this.dividerTop - 10 && y < this.floorY + 8 && x >= 0 && x <= this.W && this.slots.length) {
            sl = this.slots[clamp(Math.floor(x / this.slotW), 0, this.slots.length - 1)];
          }
          if (sl !== this.hoverSlot) {
            this.hoverSlot = sl;
            this.canvas.style.cursor = sl ? 'help' : '';
          }
          this.onHover(sl, e.clientX, e.clientY);
        };
        this.canvas.addEventListener('pointermove', hover);
        this.canvas.addEventListener('pointerdown', hover);
        this.canvas.addEventListener('pointerleave', () => {
          this.hoverSlot = null;
          this.onHover(null);
        });
        this._resize();
        requestAnimationFrame(this._frame);
      }
    }

    /* ---------------------------------------------------------------- layout */

    sameSlots(slots) {
      return slots.length === this.slots.length && slots.every((s, i) => s.id === this.slots[i].id);
    }

    /** slots: [{ id, label, sealed }]. Devuelve true si rearmó el tablero. */
    setSlots(slots, force = false) {
      if (!force && this.slots.length && this.sameSlots(slots)) {
        slots.forEach((s, i) => {
          this.slots[i].label = s.label;
          this.slots[i].crest = crestOf(s.label);
          this._staticDirty = true;
          this.slots[i].sealed = !!s.sealed;
          this.slots[i].pendingSeal = false;
        });
        return false;
      }

      const n = Math.max(slots.length, 1);
      // cancha cuadrada y fija: la misma forma en celular y en computadora
      const W = Math.max(n * SLOT_MIN_W, 960);
      const H = W;
      this.W = W;
      this.H = H;
      this.floorY = H - 8;
      this.dividerTop = this.floorY - SLOT_H;
      this.slotW = W / n;
      this.crowdH = 46;
      // zona de arriba compacta: deja más alto para los arcos y los puntitos
      // de arriba hacia abajo: jugadores, arquero, puntitos (toda la mitad),
      // fila de hélices y, con aire libre debajo, los arcos
      this.bumperY = [this.crowdH + 70, this.crowdH + 114];
      this.sliderY = this.crowdH + 190; // arquero debajo del cañón (sin jugadores arriba)
      this.pegTop = this.sliderY + 38;
      // dos filas de hélices intercaladas, con bastante aire libre antes de los arcos
      this.spinnerY = this.dividerTop - 90 - 48;      // fila de abajo
      this.spinnerY2 = this.spinnerY - 48 * 2 - 34;    // fila de arriba
      this.pegBottom = this.spinnerY2 - 48 - 28;
      this.cannon.x = W - 36;
      this.cannon.y = this.crowdH + 118;

      this.slots = slots.map((s, i) => ({
        id: s.id,
        label: s.label,
        crest: crestOf(s.label),
        index: i,
        x0: i * this.slotW,
        x1: (i + 1) * this.slotW,
        sealed: !!s.sealed,
        pendingSeal: false,
        door: s.sealed ? 1 : 0,
        doorFlash: 0,
        flash: 0,
        flashColor: '#fff',
      }));
      this.balls = [];
      this.plans = [];

      // paredes, techo (la tribuna), piso
      this.segments = [
        { ax: 0, ay: -600, bx: 0, by: H, r: 0, e: 0.55 },
        { ax: W, ay: -600, bx: W, by: H, r: 0, e: 0.55 },
        { ax: 0, ay: this.crowdH, bx: W, by: this.crowdH, r: 0, e: 0.6 },
        { ax: 0, ay: this.floorY, bx: W, by: this.floorY, r: 0, e: 0.25 },
      ];
      this.dividers = [];
      for (let i = 1; i < n; i++) {
        const x = i * this.slotW;
        this.dividers.push({ ax: x, ay: this.dividerTop, bx: x, by: this.floorY, r: 3, e: 0.35 });
      }

      // jugadores (bumpers)
      this.bumpers = []; // sin jugadores arriba: el cañón tira a campo abierto

      // molinetes en cruz
      const ns = Math.max(4, Math.round(W / 200));
      this.spinners = [];
      for (let i = 0; i < ns; i++) {
        this.spinners.push({ cx: (W * (i + 0.5)) / ns, cy: this.spinnerY, len: 84, angle: rand() * Math.PI, omega: 2.3, r: 6 });
      }
      for (let i = 0; i < ns - 1; i++) {
        this.spinners.push({ cx: (W * (i + 1)) / ns, cy: this.spinnerY2, len: 84, angle: rand() * Math.PI, omega: 2.3, r: 6 });
      }

      this.basePegs = [];
      let row = 0;
      for (let y = this.pegTop; y <= this.pegBottom; y += ROW_GAP, row++) {
        const off = row % 2 ? COL_GAP / 2 : 0;
        for (let x = off + COL_GAP / 2; x < W - 8; x += COL_GAP) {
          if (x < 32 || x > W - 32) continue; // sin huecos trampa contra la pared
          this.basePegs.push({ x, y, r: 4 });
        }
      }

      // hinchada (decorativa)
      this.crowd = [];
      const cols = ['#7cc7ff', '#ffffff', '#e63946', '#ffd400', '#2b6cff', '#ff9ecb', '#9be15d'];
      for (let y = 9; y < this.crowdH - 6; y += 9) {
        for (let x = 6 + (y % 18 ? 4 : 0); x < W; x += 9) {
          this.crowd.push({ x, y, c: cols[Math.floor(rand() * cols.length)], ph: rand() * 6 });
        }
      }

      this.shuffleTraps();
      this._resize(true);
      this._staticDirty = true;
      return true;
    }

    /** Reubica trampas al azar (solo entre rondas, sin pelotas en juego). */
    shuffleTraps() {
      const W = this.W;
      const top = this.pegTop;
      const bottom = this.pegBottom;
      const placed = [];
      const place = (rad) => {
        for (let k = 0; k < 80; k++) {
          const x = 66 + rand() * (W - 132);
          const y = top + 16 + rand() * Math.max(1, (bottom - top) * 0.72 - 16);
          if (placed.every((p) => Math.hypot(p.x - x, p.y - y) > p.r + rad + 42)) {
            const p = { x, y, r: rad };
            placed.push(p);
            return p;
          }
        }
        return null;
      };

      this.portals = [];
      // VAR: varios, con salidas repartidas a lo ancho (mezclan la cancha de punta a punta)
      const np = Math.max(3, Math.round(W / 250));
      const exits = Array.from({ length: np }, (_, i) => 60 + ((i + 0.5) / np) * (W - 200));
      for (let i = exits.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [exits[i], exits[j]] = [exits[j], exits[i]];
      }
      for (let i = 0; i < np; i++) {
        const p = place(29);
        if (p) this.portals.push({ x: p.x, y: p.y, r: 26, ex: exits[i], ey: this.crowdH + 40, flash: 0, exitFlash: 0 });
      }

      this.miniBumpers = [];
      const nm = Math.max(2, Math.round(W / 260));
      for (let i = 0; i < nm; i++) {
        const p = place(14);
        if (p) this.miniBumpers.push({ x: p.x, y: p.y, r: 12, flash: 0 });
      }

      this.deflectors = [];
      const nd = Math.max(2, Math.round(W / 220));
      for (let i = 0; i < nd; i++) {
        const p = place(32);
        if (!p) continue;
        const a = (rand() < 0.5 ? -1 : 1) * (0.35 + rand() * 0.5);
        const h = 28;
        this.deflectors.push({
          ax: p.x - Math.cos(a) * h, ay: p.y - Math.sin(a) * h,
          bx: p.x + Math.cos(a) * h, by: p.y + Math.sin(a) * h,
          r: 6, flash: 0, team: rand() < 0.5 ? 0 : 1,
        });
      }

      this.pegs = this.basePegs
        .filter((pg) => placed.every((t) => Math.hypot(pg.x - t.x, pg.y - t.y) > t.r + 34))
        .map((pg) => ({ ...pg, flash: 0 }));
      this.pegGrid = new Map();
      for (const pg of this.pegs) {
        const key = Math.floor(pg.x / CELL) * 1000 + Math.floor(pg.y / CELL);
        if (!this.pegGrid.has(key)) this.pegGrid.set(key, []);
        this.pegGrid.get(key).push(pg);
      }

      const len = Math.min(150, W * 0.16);
      this.slider = { len, r: 9, y: this.sliderY, amp: W / 2 - len / 2 - 44, w: 0.9 + rand() * 0.8, phase: rand() * Math.PI * 2, x: W / 2, vx: 0 };
      this._updateSlider();

      // cada hélice con su velocidad: unas tranquilas, otras a toda máquina
      for (const s of this.spinners) s.omega = (rand() < 0.5 ? -1 : 1) * (1.0 + rand() * rand() * 6.0);
      this._staticDirty = true;
    }

    _updateSlider() {
      const s = this.slider;
      const a = s.w * this.t + s.phase;
      s.x = this.W / 2 + s.amp * Math.sin(a);
      s.vx = s.amp * s.w * Math.cos(a);
    }

    /** Goles permanentes: Map slotId → [{ label, color }]. */
    setGoals(goals) {
      this.goals = goals;
      this._staticDirty = true;
    }

    clearBalls() {
      this.balls = [];
      this.plans = [];
    }

    clearLanded() {
      this.balls = this.balls.filter((b) => !b.landed);
    }

    get inFlight() {
      return this.plans.length + this.balls.filter((b) => !b.landed).length;
    }

    get busy() {
      return this.inFlight > 0;
    }

    /* ------------------------------------------------------- mundo determinista */

    _saveWorld() {
      return {
        t: this.t,
        stepCount: this.stepCount,
        angles: this.spinners.map((s) => s.angle),
        slots: this.slots.map((s) => [s.sealed, s.pendingSeal, s.door]),
        portals: this.portals.map((p) => [!!p.used, !!p.pendingUse]),
      };
    }

    _loadWorld(w) {
      this.t = w.t;
      this.stepCount = w.stepCount;
      this.spinners.forEach((s, i) => { s.angle = w.angles[i]; });
      this.slots.forEach((s, i) => { [s.sealed, s.pendingSeal, s.door] = w.slots[i]; });
      if (w.portals) this.portals.forEach((p, i) => { [p.used, p.pendingUse] = w.portals[i] || [false, false]; });
      this._updateSlider();
    }

    /** Avanza todo lo que no es pelota. schedule: [{ step, slotIndex }] cierres futuros (solo simulación). */
    _worldStep(dt, schedule) {
      this.stepCount++;
      for (const sl of this.slots) {
        if (sl.pendingSeal) {
          sl.sealed = true;
          sl.pendingSeal = false;
          if (!this.simulating) this._staticDirty = true;
        }
      }
      for (const p of this.portals) {
        if (p.pendingUse) {
          p.used = true; // un VAR se usa una sola vez
          p.pendingUse = false;
        }
      }
      if (schedule) {
        for (const e of schedule) {
          if (e.step !== this.stepCount) continue;
          if (e.slotIndex != null) this.slots[e.slotIndex].sealed = true;
          if (e.portalIndex != null && this.portals[e.portalIndex]) this.portals[e.portalIndex].used = true;
        }
      }
      this.t += dt;
      for (const s of this.spinners) s.angle += s.omega * dt;
      this._updateSlider();
      for (const sl of this.slots) {
        const tgt = sl.sealed ? 1 : 0;
        if (sl.door !== tgt) sl.door = tgt > sl.door ? Math.min(1, sl.door + dt * 2.6) : Math.max(0, sl.door - dt * 2.6);
      }
    }

    _makeBall(init) {
      const a = init.angle;
      return {
        uid: ++this.ballSeq,
        id: init.id,
        label: init.label,
        color: init.color || '#ffffff',
        meta: init.meta,
        r: BALL_R,
        x: this.cannon.x + Math.cos(a) * BARREL,
        y: this.cannon.y + Math.sin(a) * BARREL,
        vx: Math.cos(a) * init.speed,
        vy: Math.sin(a) * init.speed,
        rot: 0,
        rng: makeRng(init.seed),
        still: 0,
        age: 0,
        teleports: 0,
        portalCd: 0,
        bestY: -999,
        noProg: 0,
        lastPeg: null,
        landed: false,
        trail: [],
        guided: !!init.guided,
        target: init.target || null,
      };
    }

    /* ------------------------------------------------------------- disparo */

    /**
     * Prepara y programa un disparo. item: { id, label, color, meta }, force: 5–100.
     * opts.minSpawn: paso mínimo de salida (para ráfagas: una pelota atrás de otra).
     * Devuelve una promesa que se resuelve con el plan cuando quedó programado.
     */
    shoot(item, force, opts = {}) {
      const first = !this.plans.length && !this.balls.some((b) => !b.landed);
      const lead = first ? SPAWN_DELAY : RAPID_DELAY;
      const plan = { item, force, spawnStep: Math.max(this.stepCount + lead, opts.minSpawn || 0), ready: false };
      this.plans.push(plan);
      if (first) this.cannon.target = null;
      return new Promise((resolve) => {
        const schedule = [];
        const changesOf = (pl) => this._changesOf(pl.landStep, pl.slotIndex, pl.portalUses);
        for (const p of this.plans) if (p.ready && p.landStep) schedule.push(...changesOf(p));
        for (const b of this.balls) if (!b.landed && b.plan && b.plan.landStep) schedule.push(...changesOf(b.plan));
        // destino sorteado de forma uniforme entre los arcos que seguirán abiertos
        const busy = new Set(schedule.filter((e) => e.slotIndex != null).map((e) => e.slotIndex));
        if (this.exclusive) {
          for (const p of this.plans) if (p !== plan && p.ready) busy.add(p.slotIndex);
          for (const b of this.balls) if (!b.landed && b.plan) busy.add(b.plan.slotIndex);
        }
        const open = this.slots.filter((s) => !s.sealed && !s.pendingSeal && !busy.has(s.index));
        const pool = open.length ? open : this.slots.filter((s) => !s.sealed && !s.pendingSeal);
        const target = pool.length ? pool[Math.floor(rand() * pool.length)] : this.slots[0];
        plan.slotIndex = target.index;

        // mundo en el instante de la salida
        const live = this._saveWorld();
        this.simulating = true;
        while (this.stepCount < plan.spawnStep - 1) this._worldStep(DT, schedule);
        const atSpawn = this._saveWorld();
        this._loadWorld(live);
        this.simulating = false;

        // las otras pelotas en juego/programadas, para verificar que este cierre no las desvíe
        const others = [...this.plans.filter((p) => p !== plan && p.ready && !p.guided),
          ...this.balls.filter((b) => !b.landed && b.plan && !b.plan.guided).map((b) => b.plan)]
          .map((o) => ({ angle: o.angle, speed: o.speed, seed: o.seed, atSpawn: o.atSpawn, schedule: o.schedule, landStep: o.landStep, slotIndex: o.slotIndex }));
        const job = { atSpawn, schedule, targetIndex: target.index, base: speedFor(force), others, sealOnLand: this.sealOnLand, tries: 0 };

        const finish = (res) => {
          if (!this.plans.includes(plan)) return resolve(null); // cancelado (reinicio)
          const guided = !res.cand;
          const cand = res.cand || { angle: (AIM_MIN + AIM_MAX) / 2, speed: job.base, seed: (rand() * 2 ** 32) >>> 0 };
          plan.angle = cand.angle;
          plan.speed = cand.speed;
          plan.seed = cand.seed;
          plan.guided = guided;
          plan.target = target;
          plan.landStep = guided ? null : cand.landStep;
          plan.portalUses = guided ? [] : cand.portalUses || [];
          plan.atSpawn = atSpawn;
          plan.schedule = schedule;
          if (!guided) {
            // las demás ya fueron verificadas contra estos cambios (arco cerrado, VAR usados): los suman a su calendario
            const extra = this._changesOf(cand.landStep, target.index, plan.portalUses);
            for (const p of this.plans) if (p !== plan && p.ready && p.schedule) p.schedule.push(...extra);
            for (const b of this.balls) if (!b.landed && b.plan && b.plan.schedule) b.plan.schedule.push(...extra);
          }
          plan.tries = res.tries;
          plan.ready = true;
          this._aimCannon();
          resolve(plan);
        };

        // sin Web Worker: se busca de a ratos cortos para no trabar la animación
        const chunk = () => {
          if (!this.plans.includes(plan)) return resolve(null);
          const res = this._search(job, 6);
          if (res.done) finish(res);
          else setTimeout(chunk, 16);
        };
        const worker = this._getWorker();
        if (worker) {
          const id = ++this._jobSeq;
          this._jobs.set(id, { finish, runLocal: () => chunk() });
          worker.postMessage({ type: 'plan', id, geo: this._geo(), job });
          return;
        }
        chunk();
      });
    }

    /**
     * Busca una puntería cuya trayectoria física termine en el arco destino.
     * Corre hasta encontrarla, agotar los intentos o gastar budgetMs. Mismo código
     * en el hilo principal y en el Web Worker.
     */
    _search(job, budgetMs = Infinity) {
      const now = () => (global.performance || Date).now();
      const t0 = now();
      while (now() - t0 < budgetMs) {
        if (job.tries >= MAX_CANDIDATES) return { done: true, cand: null, tries: job.tries };
        job.tries++;
        const cand = {
          angle: AIM_MIN + rand() * (AIM_MAX - AIM_MIN),
          // si cuesta encontrarla, se permite un poco más de variación de velocidad (±12 %)
          speed: job.base * (job.tries < 400 ? 0.97 + rand() * 0.06 : 0.88 + rand() * 0.24),
          seed: (rand() * 2 ** 32) >>> 0,
        };
        const res = this._simulate(cand, job.atSpawn, job.schedule);
        if (res && res.slotIndex === job.targetIndex && this._othersUnaffected(job, res)) {
          cand.landStep = res.landStep;
          cand.portalUses = res.portalUses;
          return { done: true, cand, tries: job.tries };
        }
      }
      return { done: false, tries: job.tries };
    }

    /**
     * Si este disparo va a cerrar un arco, verifica que ese cierre no cambie el
     * recorrido de las pelotas que ya están en juego o programadas.
     */
    _othersUnaffected(job, res) {
      const extra = this._changesOf(res.landStep, job.targetIndex, res.portalUses, job.sealOnLand);
      if (!extra.length) return true;
      const first = Math.min(...extra.map((e) => e.step));
      for (const o of job.others) {
        if (o.landStep < first) continue; // ya habrá entrado antes de cualquier cambio
        const r = this._simulate({ angle: o.angle, speed: o.speed, seed: o.seed }, o.atSpawn, [...o.schedule, ...extra]);
        if (!r || r.slotIndex !== o.slotIndex || r.landStep !== o.landStep) return false;
      }
      return true;
    }

    /** Cambios que una pelota le hace al mundo: cerrar su arco y gastar los VAR que use. */
    _changesOf(landStep, slotIndex, portalUses, sealOnLand = this.sealOnLand) {
      const out = [];
      if (sealOnLand && landStep) out.push({ step: landStep + 1, slotIndex });
      for (const u of portalUses || []) out.push({ step: u.step + 1, portalIndex: u.index });
      return out;
    }

    /** Geometría de la cancha (lo que necesita la simulación), para el Web Worker. */
    _geo() {
      return {
        W: this.W, H: this.H, floorY: this.floorY, dividerTop: this.dividerTop, slotW: this.slotW,
        crowdH: this.crowdH, pegTop: this.pegTop, pegBottom: this.pegBottom, spinnerY: this.spinnerY, sliderY: this.sliderY,
        cannonX: this.cannon.x, cannonY: this.cannon.y,
        segments: this.segments, dividers: this.dividers, bumpers: this.bumpers, spinners: this.spinners,
        slider: this.slider, pegGrid: this.pegGrid, portals: this.portals, miniBumpers: this.miniBumpers,
        deflectors: this.deflectors,
        slots: this.slots.map((s) => ({ index: s.index, x0: s.x0, x1: s.x1, sealed: s.sealed, pendingSeal: s.pendingSeal, door: s.door })),
      };
    }

    /** Carga una geometría recibida (lado Web Worker). */
    _applyGeo(g) {
      Object.assign(this, {
        W: g.W, H: g.H, floorY: g.floorY, dividerTop: g.dividerTop, slotW: g.slotW, crowdH: g.crowdH,
        pegTop: g.pegTop, pegBottom: g.pegBottom, spinnerY: g.spinnerY, sliderY: g.sliderY,
        segments: g.segments, dividers: g.dividers, bumpers: g.bumpers, spinners: g.spinners, slider: g.slider,
        pegGrid: g.pegGrid, portals: g.portals, miniBumpers: g.miniBumpers, deflectors: g.deflectors, slots: g.slots,
      });
      this.cannon.x = g.cannonX;
      this.cannon.y = g.cannonY;
    }

    _getWorker() {
      this._jobs = this._jobs || new Map();
      this._jobSeq = this._jobSeq || 0;
      if (this._worker === false || typeof global.Worker === 'undefined' || !global.document) return null;
      if (this._worker) return this._worker;
      try {
        const base = SCRIPT_SRC;
        const url = new URL('sim-worker.js' + (base.includes('?') ? base.slice(base.indexOf('?')) : ''), base || global.location.href.replace(/[^/]*$/, 'js/'));
        const w = new global.Worker(url);
        this._jobs = this._jobs || new Map();
        w.onmessage = (e) => {
          const j = this._jobs.get(e.data.id);
          this._jobs.delete(e.data.id);
          if (j) j.finish(e.data);
        };
        w.onerror = (err) => {
          // si el worker no carga (por ej. abriendo el archivo local), se sigue en el hilo principal
          if (err && err.preventDefault) err.preventDefault();
          this._worker = false;
          const pending = [...this._jobs.values()];
          this._jobs.clear();
          for (const j of pending) j.runLocal();
        };
        this._worker = w;
        return w;
      } catch (e) {
        this._worker = false;
        return null;
      }
    }

    /** Simula una pelota sola desde el mundo dado. Devuelve { slotIndex, landStep } o null. */
    _simulate(cand, world, schedule) {
      const live = this._saveWorld();
      this.simulating = true;
      this._loadWorld(world);
      let ball = null;
      let res = null;
      for (let i = 0; i < MAX_SIM_STEPS; i++) {
        this._worldStep(DT, schedule);
        if (!ball) ball = this._makeBall({ ...cand });
        this._stepBall(ball, DT);
        if (ball.landed) {
          res = { slotIndex: ball.slotIndex, landStep: this.stepCount, portalUses: ball.portalUses || [] };
          break;
        }
      }
      this._loadWorld(live);
      this.simulating = false;
      return res;
    }

    /* --------------------------------------------------------------- physics */

    step(dt) {
      this._worldStep(dt, null);
      for (let i = this.plans.length - 1; i >= 0; i--) {
        const p = this.plans[i];
        if (p.ready && p.spawnStep === this.stepCount) {
          this.plans.splice(i, 1);
          const b = this._makeBall({ ...p.item, angle: p.angle, speed: p.speed, seed: p.seed, guided: p.guided, target: p.target });
          b.plan = p;
          this.balls.push(b);
          this.cannon.recoil = 1;
          this.cannon.flash = 1;
          this.cannon.angle = p.angle;
          this._aimCannon();
          this._smoke(b.x, b.y, p.angle);
        }
      }
      for (const b of this.balls) {
        b.px = b.x;
        b.py = b.y;
        this._stepBall(b, dt);
      }
    }

    _stepBall(b, dt) {
      if (b.landed) {
        b.vy += GRAVITY * dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        for (let k = 0; k < 2; k++) this._collideWalls(b);
        b.x = clamp(b.x, b.r, this.W - b.r);
        if (b.y > this.floorY - b.r) {
          b.y = this.floorY - b.r;
          if (b.vy > 0) b.vy *= -0.25;
        }
        b.vx *= 0.995;
        return;
      }
      const rng = b.rng;
      b.age += dt;
      if (b.portalCd > 0) b.portalCd -= dt;
      b.vy += GRAVITY * dt;
      if (b.guided && b.target) {
        // solo en el caso rarísimo de no encontrar una trayectoria exacta
        const dx = (b.target.x0 + b.target.x1) / 2 - b.x;
        const desired = clamp(dx * (b.y > this.dividerTop - 60 ? 10 : 2.4), -700, 700);
        b.vx += (desired - b.vx) * Math.min(1, (b.y > this.dividerTop - 60 ? 40 : 2.5) * dt);
      }
      const sp = Math.hypot(b.vx, b.vy);
      if (sp > MAX_SPEED) {
        b.vx *= MAX_SPEED / sp;
        b.vy *= MAX_SPEED / sp;
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.rot += (b.vx / b.r) * dt;

      for (let k = 0; k < 2; k++) this._collideStatics(b);

      b.x = clamp(b.x, b.r, this.W - b.r);
      if (b.y > this.floorY - b.r) {
        b.y = this.floorY - b.r;
        if (b.vy > 0) b.vy *= -0.25;
      }

      const speed = Math.hypot(b.vx, b.vy);
      if (speed < 40) b.still += dt;
      else b.still = Math.max(0, b.still - dt * 0.5);

      const inSlotZone = b.y > this.dividerTop + b.r + 2;
      const onPile = b.y > this.dividerTop - b.r * 3 && b.still > 0.35;
      if ((inSlotZone || onPile) && this.slots.length) {
        const idx = clamp(Math.floor(b.x / this.slotW), 0, this.slots.length - 1);
        const slot = this.slots[idx];
        if (slot.sealed) {
          // se coló en un arco cerrado: la escupe hacia arriba
          b.y = this.dividerTop - b.r - 10;
          b.vy = -900;
          b.vx = (rng() - 0.5) * 400;
          b.still = 0;
          this._flash(slot, 'doorFlash');
          return;
        }
        b.landed = true;
        b.slotIndex = idx;
        if (!this.simulating && b.plan) {
          this.stats = this.stats || { landed: 0, mismatch: 0, guided: 0 };
          this.stats.landed++;
          if (b.plan.guided) this.stats.guided++;
          else if (b.plan.slotIndex !== idx) this.stats.mismatch++;
        }
        b.slotId = slot.id;
        if (this.sealOnLand) slot.pendingSeal = true;
        if (!this.simulating) {
          slot.flash = 1;
          slot.flashColor = b.color;
          this._burst(b.x, b.y, b.color);
          this.floaters.push({ x: (slot.x0 + slot.x1) / 2, y: this.dividerTop - 18, life: 1.3, text: '¡GOL!' });
          this.onLand(b, slot);
        }
        return;
      }

      // anti-atascos (deterministas: usan el azar propio de la pelota)
      if (b.still > 0.9) {
        b.vx = (rng() < 0.5 ? -1 : 1) * (120 + rng() * 80);
        b.vy = -140;
        b.still = 0;
      }
      if (b.y > b.bestY + 20) {
        b.bestY = b.y;
        b.noProg = 0;
      } else if ((b.noProg += dt) > 2.6) {
        b.noProg = 0;
        b.vx = (rng() < 0.5 ? -1 : 1) * (160 + rng() * 120);
        b.vy = Math.min(b.vy, -120);
      }
    }

    _flash(o, key = 'flash') {
      if (!this.simulating) o[key] = 1;
    }

    _capsule(b, ax, ay, bx, by, r, e, mov, kick) {
      const abx = bx - ax;
      const aby = by - ay;
      const len2 = abx * abx + aby * aby;
      let t = len2 ? ((b.x - ax) * abx + (b.y - ay) * aby) / len2 : 0;
      t = clamp(t, 0, 1);
      return this._circle(b, ax + abx * t, ay + aby * t, r, e, mov, kick);
    }

    _circle(b, cx, cy, r, e, mov, kick = 0) {
      let dx = b.x - cx;
      let dy = b.y - cy;
      const R = b.r + r;
      const d2 = dx * dx + dy * dy;
      if (d2 >= R * R) return false;
      let d = Math.sqrt(d2);
      if (d < 1e-6) {
        dx = 0;
        dy = -1;
        d = 1;
      }
      const nx = dx / d;
      const ny = dy / d;
      b.x += nx * (R - d);
      b.y += ny * (R - d);
      let ux = 0;
      let uy = 0;
      if (mov) {
        if (mov.omega !== undefined) {
          ux = -mov.omega * (cy - mov.cy);
          uy = mov.omega * (cx - mov.cx);
        } else {
          ux = mov.vx || 0;
          uy = mov.vy || 0;
        }
      }
      const vn = (b.vx - ux) * nx + (b.vy - uy) * ny;
      if (vn < 0) {
        b.vx -= (1 + e) * vn * nx;
        b.vy -= (1 + e) * vn * ny;
        if (kick) {
          b.vx += nx * kick;
          b.vy += ny * kick;
        }
        const tx = -ny;
        const ty = nx;
        const vt = (b.vx - ux) * tx + (b.vy - uy) * ty;
        b.vx -= vt * 0.015 * tx;
        b.vy -= vt * 0.015 * ty;
      }
      return true;
    }

    _collideWalls(b) {
      for (const s of this.segments) this._capsule(b, s.ax, s.ay, s.bx, s.by, s.r, s.e);
      if (b.y > this.dividerTop - b.r - 6) {
        const i = Math.round(b.x / this.slotW);
        for (const j of [i - 1, i]) {
          const d = this.dividers[j];
          if (d) this._capsule(b, d.ax, d.ay, d.bx, d.by, d.r, d.e);
        }
      }
    }

    _collideStatics(b) {
      const rng = b.rng;
      this._collideWalls(b);

      // cuerpo del cañón
      this._circle(b, this.cannon.x, this.cannon.y, 24, 0.5);

      // puertas de arcos cerrados: solo desde arriba, y rebotan hacia arriba
      if (b.y < this.dividerTop + 4 && b.y > this.dividerTop - b.r - 12) {
        const y = this.dividerTop;
        const i = Math.floor(b.x / this.slotW);
        for (const j of [i - 1, i, i + 1]) {
          const sl = this.slots[j];
          if (!sl || sl.door <= 0.02) continue;
          const half = ((sl.x1 - sl.x0) / 2 - 2) * sl.door;
          const hitL = this._capsule(b, sl.x0 + 2, y, sl.x0 + 2 + half, y, 5, 0.5);
          const hitR = this._capsule(b, sl.x1 - 2 - half, y, sl.x1 - 2, y, 5, 0.5);
          if ((hitL || hitR) && sl.door > 0.85 && b.vy > -300) {
            b.vy = -(650 + rng() * 380);
            b.vx += (rng() - 0.5) * 360;
            this._flash(sl, 'doorFlash');
            this._burst(b.x, y - 4, T.red, 12);
          }
        }
      }

      // puntitos (búsqueda por grilla espacial)
      if (b.y > this.pegTop - 30 && b.y < this.dividerTop) {
        const cx = Math.floor(b.x / CELL);
        const cy = Math.floor(b.y / CELL);
        for (let gx = cx - 1; gx <= cx + 1; gx++) {
          for (let gy = cy - 1; gy <= cy + 1; gy++) {
            const cell = this.pegGrid.get(gx * 1000 + gy);
            if (!cell) continue;
            for (const p of cell) {
              if (this._circle(b, p.x, p.y, p.r, 0.5)) {
                this._flash(p);
                if (b.lastPeg !== p) {
                  b.lastPeg = p;
                  // rebote natural: misma rapidez, dirección apenas desviada (efecto de la pelota)
                  const sp = Math.hypot(b.vx, b.vy);
                  const a = Math.atan2(b.vy, b.vx) + (rng() - 0.5) * 0.5;
                  b.vx = Math.cos(a) * sp;
                  b.vy = Math.sin(a) * sp;
                  // si cae justo encima del puntito, se va suave hacia un costado
                  if (Math.abs(b.vx) < 35) b.vx += (rng() < 0.5 ? -1 : 1) * (35 + rng() * 45);
                }
              }
            }
          }
        }
      }

      for (const bu of this.bumpers) {
        if (this._circle(b, bu.x, bu.y, bu.r, 0.7, null, 260 + rng() * 400)) this._flash(bu);
      }
      for (const mb of this.miniBumpers) {
        if (this._circle(b, mb.x, mb.y, mb.r, 0.7, null, 200 + rng() * 260)) this._flash(mb);
      }
      for (const df of this.deflectors) {
        if (this._capsule(b, df.ax, df.ay, df.bx, df.by, df.r, 0.8, null, 90)) this._flash(df);
      }
      for (const s of this.spinners) {
        if (Math.abs(b.x - s.cx) > s.len / 2 + 20 || Math.abs(b.y - s.cy) > s.len / 2 + 20) continue;
        for (let k = 0; k < 2; k++) {
          const a = s.angle + (k * Math.PI) / 2;
          const c = Math.cos(a) * s.len * 0.5;
          const sn = Math.sin(a) * s.len * 0.5;
          this._capsule(b, s.cx - c, s.cy - sn, s.cx + c, s.cy + sn, s.r, 0.6, s);
        }
      }
      const sl = this.slider;
      this._capsule(b, sl.x - sl.len / 2, sl.y, sl.x + sl.len / 2, sl.y, sl.r, 0.6, sl);

      // VAR: teletransporta la pelota arriba (máx. 2 por pelota) y desaparece al usarse
      if (b.teleports < 2 && b.portalCd <= 0) {
        for (let pi = 0; pi < this.portals.length; pi++) {
          const p = this.portals[pi];
          if (p.used || p.pendingUse) continue;
          if (Math.hypot(b.x - p.x, b.y - p.y) < p.r) {
            p.pendingUse = true;
            (b.portalUses || (b.portalUses = [])).push({ step: this.stepCount, index: pi });
            this._burst(p.x, p.y, T.var, 14);
            b.x = clamp(p.ex + (rng() - 0.5) * 24, b.r + 2, this.W - b.r - 2);
            b.y = p.ey;
            b.vx = (rng() - 0.5) * 520;
            b.vy = -120 - rng() * 220;
            b.trail = [];
            b.teleports++;
            b.px = b.x; // sin estela de interpolación al teletransportarse
            b.py = b.y;
            b.bestY = b.y;
            b.noProg = 0;
            b.portalCd = 0.6;
            this._flash(p);
            this._flash(p, 'exitFlash');
            this._burst(b.x, b.y, T.var, 14);
            break;
          }
        }
      }
    }

    _burst(x, y, color, count = 26) {
      if (!this.ctx || this.simulating) return;
      const cols = [color, T.yellow, '#ffffff'];
      for (let i = 0; i < count; i++) {
        const a = rand() * Math.PI * 2;
        const s = 120 + rand() * 320;
        this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 200, life: 0.7 + rand() * 0.5, color: cols[i % 3], rot: rand() * 6 });
      }
    }

    _smoke(x, y, angle) {
      if (!this.ctx) return;
      for (let i = 0; i < 22; i++) {
        const a = angle + (rand() - 0.5) * 0.9;
        const s = 60 + rand() * 260;
        this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.5 + rand() * 0.5, color: i % 3 ? '#e8e8e8' : '#ffd400', rot: rand() * 6, smoke: true });
      }
    }

    /* -------------------------------------------------------------- render */

    _resize(fromLayout) {
      if (!this.canvas) return;
      const parent = this.canvas.parentElement;
      const dpr = Math.min(global.devicePixelRatio || 1, 2);
      const w = parent.clientWidth;
      const h = parent.clientHeight;
      if (w < 2 || h < 2) return;
      this.canvas.width = Math.max(1, Math.round(w * dpr));
      this.canvas.height = Math.max(1, Math.round(h * dpr));
      this.canvas.style.width = w + 'px';
      this.canvas.style.height = h + 'px';
      this.dpr = dpr;
      const pad = 14;
      const s = Math.min((w - pad * 2) / this.W, (h - pad * 2) / this.H);
      this.scale = Math.max(0.05, s);
      this.ox = (w - this.W * this.scale) / 2;
      this.oy = (h - this.H * this.scale) / 2;
      this._staticDirty = true;

      if (false) { // la forma de la cancha es fija: no se rearma al cambiar el tamaño de la ventana
        const aspect = (w - pad * 2) / (h - pad * 2);
        if (Math.abs(aspect - this.viewAspect) / this.viewAspect > 0.08) {
          clearTimeout(this._relayoutTimer);
          this._relayoutTimer = setTimeout(() => this._relayout(aspect), 180);
        }
      }
    }

    _relayout(aspect) {
      if (this.busy) {
        this._relayoutTimer = setTimeout(() => this._relayout(aspect), 600);
        return;
      }
      this.viewAspect = aspect;
      this.setSlots(this.slots.map((s) => ({ id: s.id, label: s.label, sealed: s.sealed || s.pendingSeal })), true);
    }

    /** ¿Hay un disparo todavía en preparación que debe salir en el próximo paso? */
    _blocked() {
      return this.plans.some((p) => !p.ready && p.spawnStep <= this.stepCount + 1);
    }

    _frame(t) {
      const realDt = this.last ? Math.min(0.05, (t - this.last) / 1000) : 0;
      this.last = t;
      if (!this.paused) {
        this.acc += realDt * this.timeScale;
        let steps = 0;
        while (this.acc >= DT && steps < 60 && !this.paused) {
          if (this._blocked()) {
            this.acc = Math.min(this.acc, DT);
            break;
          }
          this.step(DT);
          this.acc -= DT;
          steps++;
        }
        if (steps >= 60) this.acc = 0;
        for (const b of this.balls) {
          if (b.landed) {
            if (b.trail.length) b.trail.shift();
          } else {
            b.trail.push({ x: b.rx ?? b.x, y: b.ry ?? b.y });
            if (b.trail.length > 8) b.trail.shift();
          }
        }
      }
      this._animCannon(realDt);
      this._decay(realDt);
      this.render();
      requestAnimationFrame(this._frame);
    }

    /** Apunta el cañón al próximo disparo listo. */
    _aimCannon() {
      const next = this.plans.filter((p) => p.ready).sort((a, b) => a.spawnStep - b.spawnStep)[0];
      if (next) this.cannon.target = next.angle;
    }

    _animCannon(dt) {
      const c = this.cannon;
      c.wobble += dt;
      let goal = c.target;
      if (goal == null) {
        // apuntando: barre de un lado a otro mientras decide
        const mid = (AIM_MIN + AIM_MAX) / 2;
        const sweep = (AIM_MAX - AIM_MIN) / 2;
        goal = this.plans.some((p) => !p.ready) ? mid + Math.sin(c.wobble * 9) * sweep : mid + Math.sin(c.wobble * 0.8) * sweep * 0.5;
      }
      c.angle += (goal - c.angle) * Math.min(1, dt * 10);
      c.recoil = Math.max(0, c.recoil - dt * 4);
      c.flash = Math.max(0, c.flash - dt * 5);
      if (c.target != null && !this.plans.length) c.target = null;
    }

    _decay(dt) {
      const k = dt * 3;
      const fade = (o, f = k) => { if (o.flash > 0) o.flash = Math.max(0, o.flash - f); };
      for (const p of this.pegs) fade(p);
      for (const b of this.bumpers) fade(b, k * 1.3);
      for (const b of this.miniBumpers) fade(b, k * 1.3);
      for (const d of this.deflectors) fade(d);
      for (const p of this.portals) {
        fade(p, dt * 1.5);
        if (p.exitFlash > 0) p.exitFlash = Math.max(0, p.exitFlash - dt * 1.5);
      }
      for (const s of this.slots) {
        fade(s, dt * 0.7);
        if (s.doorFlash > 0) s.doorFlash = Math.max(0, s.doorFlash - dt * 2);
      }
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life -= dt;
        if (p.life <= 0) {
          this.particles.splice(i, 1);
          continue;
        }
        if (p.smoke) {
          p.vx *= 1 - dt * 3;
          p.vy = p.vy * (1 - dt * 3) - 40 * dt;
        } else {
          p.vy += 900 * dt;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += dt * 8;
      }
      for (let i = this.floaters.length - 1; i >= 0; i--) {
        const f = this.floaters[i];
        f.life -= dt;
        f.y -= dt * 40;
        if (f.life <= 0) this.floaters.splice(i, 1);
      }
    }

    /** Cañón a la derecha con medidor de fuerza. */
    _renderCannon(ctx) {
      const c = this.cannon;
      // medidor de fuerza
      if (this.aim.active) {
        const gx = this.W - 22;
        const gy = c.y + 40;
        const gh = Math.min(220, this.pegTop - gy - 10);
        const f = clamp(this.aim.force, 0, 100) / 100;
        roundRect(ctx, gx - 9, gy, 18, gh, 6);
        ctx.fillStyle = '#000';
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        const g = ctx.createLinearGradient(0, gy + gh, 0, gy);
        g.addColorStop(0, '#2f9e4f');
        g.addColorStop(0.55, '#ffd400');
        g.addColorStop(1, '#e63946');
        ctx.fillStyle = g;
        roundRect(ctx, gx - 6, gy + 3 + (gh - 6) * (1 - f), 12, (gh - 6) * f, 4);
        ctx.fill();
        ctx.font = `900 20px ${T.display}`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 5;
        ctx.strokeStyle = T.ink;
        const ty = gy + 3 + (gh - 6) * (1 - f);
        ctx.strokeText(`${Math.round(this.aim.force)}%`, gx - 14, ty);
        ctx.fillStyle = '#fff';
        ctx.fillText(`${Math.round(this.aim.force)}%`, gx - 14, ty);
      }
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.angle);
      ctx.translate(-c.recoil * 12, 0);
      // fogonazo
      if (c.flash > 0) {
        ctx.fillStyle = `rgba(255,212,0,${c.flash})`;
        ctx.beginPath();
        ctx.arc(BARREL + 8, 0, 18 * c.flash + 6, 0, Math.PI * 2);
        ctx.fill();
      }
      roundRect(ctx, 0, -14, BARREL + 6, 28, 8);
      ctx.fillStyle = '#2b2f2c';
      ctx.fill();
      ctx.strokeStyle = T.ink;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = T.yellow;
      ctx.fillRect(BARREL - 10, -14, 8, 28);
      ctx.fillRect(20, -14, 6, 28);
      roundRect(ctx, BARREL - 2, -17, 10, 34, 4);
      ctx.fillStyle = '#3a3f3b';
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      // base
      ctx.fillStyle = T.red;
      ctx.strokeStyle = T.ink;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(c.x, c.y, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(c.x, c.y, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    /** Marca la capa fija para redibujar (cancha, arcos, escudos, goles, puntitos, hinchada). */
    invalidate() {
      this._staticDirty = true;
    }

    _buildStatic() {
      const { W, H } = this;
      if (!this._static) this._static = global.document.createElement('canvas');
      const c = this._static;
      c.width = this.canvas.width;
      c.height = this.canvas.height;
      const ctx = c.getContext('2d');
      const s = this.scale * this.dpr;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.setTransform(s, 0, 0, s, this.ox * this.dpr, this.oy * this.dpr);
      ctx.save();
      roundRect(ctx, 0, 0, W, H, 18);
      ctx.clip();
      this._renderPitch(ctx);
      this._renderSlots(ctx, 'static');
      this._renderPegs(ctx, 'static');
      this._renderCrowd(ctx);
      ctx.restore();
      ctx.lineWidth = 6;
      ctx.strokeStyle = '#ffffff';
      roundRect(ctx, 0, 0, W, H, 18);
      ctx.stroke();
      this._staticDirty = false;
    }

    render() {
      const ctx = this.ctx;
      if (!ctx) return;
      const { W, H } = this;
      if (this._staticDirty || !this._static || this._static.width !== this.canvas.width || this._static.height !== this.canvas.height) {
        this._buildStatic();
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.drawImage(this._static, 0, 0);
      const s = this.scale * this.dpr;
      ctx.setTransform(s, 0, 0, s, this.ox * this.dpr, this.oy * this.dpr);

      ctx.save();
      roundRect(ctx, 0, 0, W, H, 18);
      ctx.clip();
      this._renderSlots(ctx, 'dynamic');
      this._renderPegs(ctx, 'dynamic');
      this._renderPortals(ctx);
      this._renderBumpers(ctx);
      this._renderSpinners(ctx);
      this._renderSlider(ctx);
      this._renderTraps(ctx);
      this._renderBalls(ctx);
      this._renderCannon(ctx);
      this._renderParticles(ctx);
      this._renderFloaters(ctx);

      if (!this.slots.length || this.emptyMessage) {
        ctx.fillStyle = 'rgba(13,31,20,0.72)';
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#fff';
        ctx.font = `800 44px ${T.display}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(this.emptyMessage || 'Agregá arcos (B) para armar la cancha', W / 2, H / 2);
      }
      ctx.restore();
    }

    /** Césped cortado a franjas y líneas de cal. */
    _renderPitch(ctx) {
      const { W, H } = this;
      const band = 64;
      for (let y = 0, i = 0; y < H; y += band, i++) {
        ctx.fillStyle = i % 2 ? T.grassA : T.grassB;
        ctx.fillRect(0, y, W, band);
      }
      ctx.strokeStyle = T.chalk;
      ctx.lineWidth = 4;
      const m = 18;
      ctx.strokeRect(m, this.crowdH + 8, W - m * 2, this.dividerTop - this.crowdH - 8);
      // mitad de cancha
      const my = this.sliderY;
      ctx.beginPath();
      ctx.moveTo(m, my);
      ctx.lineTo(W - m, my);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(W / 2, my, Math.min(90, this.H * 0.08), 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = T.chalk;
      ctx.beginPath();
      ctx.arc(W / 2, my, 6, 0, Math.PI * 2);
      ctx.fill();
      // área grande y chica sobre los arcos
      const aw = Math.min(W * 0.6, 640);
      const ah = Math.min(150, (this.dividerTop - this.pegTop) * 0.55);
      ctx.strokeRect(W / 2 - aw / 2, this.dividerTop - ah, aw, ah);
      ctx.beginPath();
      ctx.arc(W / 2, this.dividerTop - ah, 60, Math.PI, 0);
      ctx.stroke();
      // córners
      for (const x of [m, W - m]) {
        ctx.beginPath();
        ctx.arc(x, this.dividerTop, 22, x < W / 2 ? -Math.PI / 2 : Math.PI, x < W / 2 ? 0 : -Math.PI / 2);
        ctx.stroke();
      }
    }

    /** Tribuna con hinchada que se mueve. */
    _renderCrowd(ctx) {
      const W = this.W;
      ctx.fillStyle = T.crowdBg;
      ctx.fillRect(0, 0, W, this.crowdH);
      for (const c of this.crowd) {
        const jump = Math.max(0, Math.sin(this.t * 6 + c.ph)) * 1.6;
        ctx.fillStyle = c.c;
        ctx.beginPath();
        ctx.arc(c.x, c.y - jump, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, this.crowdH - 3, W, 3);
    }

    /** Arcos. mode 'static': red, escudo, nombres, goles y postes. 'dynamic': puertas, brillos, señalado. */
    _renderSlots(ctx, mode) {
      const top = this.dividerTop;
      const h = this.floorY - top;
      if (mode === 'dynamic') {
        for (const sl of this.slots) {
          const w = sl.x1 - sl.x0;
        if (sl.door > 0 && !(this.goals && this.goals.has(sl.id))) {
          ctx.fillStyle = `rgba(10,10,10,${0.38 * sl.door})`;
          ctx.fillRect(sl.x0, top, w, h + 8);
        }
        if (sl.flash > 0) {
          ctx.fillStyle = hexA(sl.flashColor, 0.55 * sl.flash);
          ctx.fillRect(sl.x0, top, w, h + 8);
        }

        }
      if (this.hoverSlot) {
        const hs = this.hoverSlot;
        ctx.save();
        ctx.strokeStyle = T.yellow;
        ctx.lineWidth = 4;
        ctx.strokeRect(hs.x0 + 3, top + 3, hs.x1 - hs.x0 - 6, h - 4);
        ctx.restore();
      }

      // puertas: tarjeta roja corrediza
      for (const sl of this.slots) {
        if (sl.door <= 0.01) continue;
        const half = ((sl.x1 - sl.x0) / 2 - 2) * sl.door;
        const y = top - 7;
        const jolt = sl.doorFlash > 0 ? Math.sin(sl.doorFlash * 30) * 2.5 * sl.doorFlash : 0;
        for (const x of [sl.x0 + 2, sl.x1 - 2 - half]) {
          roundRect(ctx, x, y + jolt, Math.max(half, 1), 14, 3);
          ctx.fillStyle = sl.doorFlash > 0.4 ? '#ffffff' : T.red;
          ctx.fill();
          ctx.strokeStyle = T.ink;
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }
        if (sl.door > 0.9 && sl.x1 - sl.x0 >= 30) {
          // mini tarjeta roja
          const cx = (sl.x0 + sl.x1) / 2;
          ctx.save();
          const cw = clamp(sl.x1 - sl.x0 - 10, 24, sl.x1 - sl.x0 >= 90 ? 60 : 54);
          ctx.translate(cx + cw * 0.25, top + 14 + cw * 0.75); // tarjeta roja sobre el escudo
          ctx.rotate(0.2);
          roundRect(ctx, -7, -10, 14, 20, 2);
          ctx.fillStyle = T.red;
          ctx.fill();
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.restore();
        }
      }
        return;
      }
      // rango de números de los clubes, para la escala de color
      const nums = this.slots.map((sl) => parseFloat(splitLabel(sl.label).tag)).filter((v) => Number.isFinite(v));
      const nMin = nums.length ? Math.min(...nums) : 0;
      const nMax = nums.length ? Math.max(...nums) : 1;
      const tOf = (tag) => {
        const v = parseFloat(tag);
        if (!Number.isFinite(v)) return null;
        return nMax > nMin ? (v - nMin) / (nMax - nMin) : 0;
      };
      for (const sl of this.slots) {
        const w = sl.x1 - sl.x0;
        const tScale = tOf(splitLabel(sl.label).tag);
        // red del arco, teñida de verde a rojo según el número del club
        ctx.fillStyle = T.net;
        ctx.fillRect(sl.x0, top, w, h + 8);
        if (tScale != null) {
          ctx.fillStyle = `hsla(${numHue(tScale)}, 80%, 42%, 0.62)`;
          ctx.fillRect(sl.x0, top, w, h + 8);
        }
        ctx.save();
        ctx.beginPath();
        ctx.rect(sl.x0, top, w, h + 8);
        ctx.clip();
        ctx.strokeStyle = 'rgba(255,255,255,0.16)';
        ctx.lineWidth = 1.5;
        for (let d = -h; d < w + h; d += 10) {
          ctx.beginPath();
          ctx.moveTo(sl.x0 + d, top);
          ctx.lineTo(sl.x0 + d + h, top + h + 8);
          ctx.moveTo(sl.x0 + d + h, top);
          ctx.lineTo(sl.x0 + d, top + h + 8);
          ctx.stroke();
        }
        ctx.restore();
        const cx = (sl.x0 + sl.x1) / 2;
        const { name, tag } = splitLabel(sl.label);
        // escudo arriba del arco
        const cw = clamp(w - 10, 24, w >= 90 ? 60 : 54);
        const crestY = top + 14 + cw * 0.6;
        if (sl.crest && global.Sortea2Crests) {
          ctx.save();
          if (sl.sealed && !(this.goals && this.goals.has(sl.id))) ctx.globalAlpha = 0.45;
          global.Sortea2Crests.drawCrest(ctx, sl.crest, cx, crestY, cw);
          ctx.restore();
        }
        // número del club (lo que va entre paréntesis): grande, abajo, como un dorsal
        const numH = tag ? clamp(Math.round(w * 0.62), 30, 42) : 0;
        const bottom = tag ? this.floorY - 6 - numH : this.floorY;
        if (tag) {
          ctx.save();
          const bx = sl.x0 + 4;
          const bw = w - 8;
          roundRect(ctx, bx, bottom, bw, numH, 7);
          const tNum = tOf(tag);
          ctx.fillStyle = tNum == null ? T.yellow : `hsl(${numHue(tNum)}, 85%, 46%)`;
          ctx.fill();
          ctx.strokeStyle = T.ink;
          ctx.lineWidth = 2.5;
          ctx.stroke();
          let fs = Math.round(numH * 0.86);
          ctx.font = `900 ${fs}px ${T.display}`;
          while (fs > 12 && ctx.measureText(tag).width > bw - 6) {
            fs--;
            ctx.font = `900 ${fs}px ${T.display}`;
          }
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineWidth = 4;
          ctx.lineJoin = 'round';
          ctx.strokeStyle = T.ink;
          ctx.strokeText(tag, cx, bottom + numH / 2 + 1);
          ctx.fillStyle = '#ffffff';
          ctx.fillText(tag, cx, bottom + numH / 2 + 1);
          ctx.restore();
        }
        const goals = this.goals && this.goals.get(sl.id);
        if (goals && goals.length) {
          this._renderGoal(ctx, sl, goals, crestY + cw * 0.6 + 6, bottom);
          continue;
        }
        ctx.save();
        ctx.fillStyle = sl.sealed ? 'rgba(255,255,255,0.45)' : '#ffffff';
        ctx.textBaseline = 'middle';
        const textTop = crestY + cw * 0.6 + 6;
        if (w >= 90) {
          ctx.textAlign = 'center';
          ctx.font = `800 24px ${T.display}`;
          ctx.fillText(fitText(ctx, name, w - 10), cx, (textTop + bottom) / 2);
        } else {
          // el nombre entra completo: achica la letra antes de cortarlo
          const label = shortName(name);
          const room = bottom - 8 - textTop;
          let fs = clamp(Math.round(w * 0.4), 16, 24);
          ctx.font = `800 ${fs}px ${T.display}`;
          while (fs > 15 && ctx.measureText(label).width > room) {
            fs--;
            ctx.font = `800 ${fs}px ${T.display}`;
          }
          ctx.translate(cx, bottom - 8);
          ctx.rotate(-Math.PI / 2);
          ctx.textAlign = 'left';
          ctx.fillText(fitText(ctx, label, room), 0, 1);
        }
        ctx.restore();
      }

      // postes
      ctx.lineCap = 'round';
      for (const d of this.dividers) {
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = 9;
        ctx.beginPath();
        ctx.moveTo(d.ax, d.ay);
        ctx.lineTo(d.bx, d.by);
        ctx.stroke();
        ctx.strokeStyle = T.post;
        ctx.lineWidth = 5;
        ctx.stroke();
      }
      // travesaño visual
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, top - 2, this.W, 3);

    }

    /** Gol permanente: la pelota queda en el arco con el nombre de quien la pateó. */
    _renderGoal(ctx, sl, goals, textTop, bottom = this.floorY) {
      const g = goals[goals.length - 1];
      const w = sl.x1 - sl.x0;
      const cx = (sl.x0 + sl.x1) / 2;
      const r = Math.min(13, w / 2 - 8);
      const by = bottom - r - 7;
      // pelota
      ctx.fillStyle = g.color || '#fff';
      ctx.strokeStyle = T.ink;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, by, r + 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, by, r, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.clip();
      ctx.fillStyle = '#16161a';
      pentagon(ctx, cx, by, r * 0.38, 0);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
        pentagon(ctx, cx + Math.cos(a) * r * 0.98, by + Math.sin(a) * r * 0.98, r * 0.34, a + Math.PI);
      }
      ctx.restore();
      if (goals.length > 1) {
        ctx.font = `900 13px ${T.display}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 4;
        ctx.strokeStyle = T.ink;
        ctx.strokeText(`×${goals.length}`, cx + r + 4, by - r - 2);
        ctx.fillStyle = T.yellow;
        ctx.fillText(`×${goals.length}`, cx + r + 4, by - r - 2);
      }
      // nombre de la persona en un cartel del color de su pelota
      const room = by - r - 10 - textTop;
      const name = String(g.label);
      ctx.save();
      let fs = w >= 90 ? 24 : clamp(Math.round(w * 0.42), 16, 24);
      ctx.font = `700 ${fs}px ${T.display}`;
      const limit = w >= 90 ? w - 16 : room - 12;
      while (fs > 12 && ctx.measureText(name).width > limit) {
        fs--;
        ctx.font = `700 ${fs}px ${T.display}`;
      }
      const text = fitText(ctx, name, limit);
      const tw = ctx.measureText(text).width;
      const ph = fs + 8;
      if (w >= 90) {
        const y = (textTop + by - r - 6) / 2;
        roundRect(ctx, cx - tw / 2 - 6, y - ph / 2, tw + 12, ph, 6);
      } else {
        ctx.translate(cx, by - r - 8);
        ctx.rotate(-Math.PI / 2);
        roundRect(ctx, 0, -ph / 2, tw + 12, ph, 6);
      }
      ctx.fillStyle = g.color || T.yellow;
      ctx.fill();
      ctx.strokeStyle = T.ink;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.fillStyle = T.ink;
      ctx.textBaseline = 'middle';
      if (w >= 90) {
        ctx.textAlign = 'center';
        ctx.fillText(text, cx, (textTop + by - r - 6) / 2 + 1);
      } else {
        ctx.textAlign = 'left';
        ctx.fillText(text, 6, 1);
      }
      ctx.restore();
    }

    _renderPortals(ctx) {
      for (const p of this.portals) {
        if (p.used) continue;
        // salida (arriba)
        ctx.save();
        ctx.globalAlpha = 0.45 + 0.55 * p.exitFlash;
        ctx.strokeStyle = T.var;
        ctx.lineWidth = 3;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.arc(p.ex, p.ey, 14, this.t * -3, this.t * -3 + Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        // entrada: monitor VAR
        const r = p.r + p.flash * 3;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.fillStyle = '#111';
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(0, 0, r + 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.rotate(this.t * 3);
        ctx.strokeStyle = T.var;
        ctx.lineWidth = 4;
        ctx.setLineDash([7, 5]);
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = T.var;
        ctx.font = `900 13px ${T.display}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('VAR', p.x, p.y + 1);
      }
    }

    /** Jugadores vistos desde arriba: camiseta a rayas con número. */
    _renderBumpers(ctx) {
      for (const b of this.bumpers) {
        const r = b.r + b.flash * 4;
        const c1 = b.team ? T.teamB : T.teamA;
        const c2 = b.team ? T.teamB2 : T.teamA2;
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.beginPath();
        ctx.ellipse(b.x + 4, b.y + 6, r + 2, r, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.save();
        ctx.beginPath();
        ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = c1;
        ctx.fillRect(b.x - r, b.y - r, r * 2, r * 2);
        ctx.fillStyle = c2;
        for (let sx = -r + 6; sx < r; sx += 14) ctx.fillRect(b.x + sx, b.y - r, 6, r * 2);
        ctx.restore();
        ctx.strokeStyle = b.flash > 0.3 ? T.yellow : T.ink;
        ctx.lineWidth = b.flash > 0.3 ? 5 : 3;
        ctx.beginPath();
        ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.font = `900 22px ${T.display}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 4;
        ctx.strokeStyle = T.ink;
        ctx.strokeText(String(b.num), b.x, b.y + 1);
        ctx.fillStyle = '#fff';
        ctx.fillText(String(b.num), b.x, b.y + 1);
      }
    }

    _renderSpinners(ctx) {
      for (const s of this.spinners) {
        ctx.save();
        ctx.translate(s.cx, s.cy);
        ctx.rotate(s.angle);
        for (let k = 0; k < 2; k++) {
          roundRect(ctx, -s.len / 2 - s.r, -s.r, s.len + s.r * 2, s.r * 2, s.r);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = T.ink;
          ctx.lineWidth = 3;
          ctx.stroke();
          // banderines en las puntas
          ctx.fillStyle = k ? T.red : T.yellow;
          ctx.fillRect(s.len / 2 - 10, -s.r + 2, 10, s.r * 2 - 4);
          ctx.fillRect(-s.len / 2, -s.r + 2, 10, s.r * 2 - 4);
          ctx.rotate(Math.PI / 2);
        }
        ctx.restore();
        ctx.fillStyle = T.yellow;
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(s.cx, s.cy, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    /** Arquero que va y viene. */
    _renderSlider(ctx) {
      const s = this.slider;
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      roundRect(ctx, -s.len / 2 - s.r + 4, -s.r + 6, s.len + s.r * 2, s.r * 2, s.r);
      ctx.fill();
      roundRect(ctx, -s.len / 2 - s.r, -s.r, s.len + s.r * 2, s.r * 2, s.r);
      ctx.fillStyle = T.keeper;
      ctx.fill();
      ctx.strokeStyle = T.ink;
      ctx.lineWidth = 3;
      ctx.stroke();
      // guantes
      for (const gx of [-s.len / 2, s.len / 2]) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(gx, 0, s.r + 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      // cabeza
      ctx.fillStyle = '#f2c094';
      ctx.beginPath();
      ctx.arc(0, 0, s.r + 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#3b2314';
      ctx.beginPath();
      ctx.arc(0, -2, s.r - 1, Math.PI, 0);
      ctx.fill();
      ctx.restore();
    }

    _renderPegs(ctx, mode) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = T.ink;
      for (const p of this.pegs) {
        if (mode === 'dynamic' && !(p.flash > 0.05)) continue;
        ctx.fillStyle = mode === 'dynamic' ? T.pegHit || T.yellow : '#ffffff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r + (mode === 'dynamic' ? p.flash * 1.5 : 0), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    _renderTraps(ctx) {
      // conos
      for (const m of this.miniBumpers) {
        const r = m.r + m.flash * 3;
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.beginPath();
        ctx.arc(m.x + 3, m.y + 4, r + 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = m.flash > 0.4 ? T.yellow : T.cone;
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(m.x, m.y, r + 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(m.x, m.y, r * 0.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = T.cone;
        ctx.beginPath();
        ctx.arc(m.x, m.y, r * 0.3, 0, Math.PI * 2);
        ctx.fill();
      }
      // barreras de jugadores
      for (const d of this.deflectors) {
        ctx.lineCap = 'round';
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = d.r * 2 + 5;
        ctx.beginPath();
        ctx.moveTo(d.ax, d.ay);
        ctx.lineTo(d.bx, d.by);
        ctx.stroke();
        ctx.strokeStyle = d.flash > 0.3 ? T.yellow : '#ffffff';
        ctx.lineWidth = d.r * 2 - 1;
        ctx.stroke();
        const c = d.team ? T.teamB : T.teamA;
        for (let i = 0; i < 3; i++) {
          const t = (i + 0.5) / 3;
          const x = d.ax + (d.bx - d.ax) * t;
          const y = d.ay + (d.by - d.ay) * t;
          ctx.fillStyle = c;
          ctx.strokeStyle = T.ink;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(x, y, 6.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }

    /** Pelotas de fútbol con aro del color de la opción. */
    _renderBalls(ctx) {
      // posición suave: interpola entre el último paso de física y el anterior
      const alpha = this.paused ? 1 : clamp(this.acc / DT, 0, 1);
      for (const b of this.balls) {
        if (b.landed) continue;
        b.rx = b.px == null ? b.x : b.px + (b.x - b.px) * alpha;
        b.ry = b.py == null ? b.y : b.py + (b.y - b.py) * alpha;
      }
      for (const b of this.balls) {
        if (b.landed) continue;
        for (let i = 0; i < b.trail.length; i++) {
          const t = b.trail[i];
          const a = (i + 1) / b.trail.length;
          ctx.fillStyle = hexA(b.color, 0.3 * a);
          ctx.beginPath();
          ctx.arc(t.x, t.y, b.r * (0.4 + 0.5 * a), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.beginPath();
        ctx.arc(b.rx + 3, b.ry + 4, b.r, 0, Math.PI * 2);
        ctx.fill();
        // aro de color
        ctx.fillStyle = b.color;
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(b.rx, b.ry, b.r + 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // pelota
        ctx.save();
        ctx.translate(b.rx, b.ry);
        ctx.beginPath();
        ctx.arc(0, 0, b.r, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.clip();
        ctx.rotate(b.rot);
        ctx.fillStyle = '#16161a';
        pentagon(ctx, 0, 0, b.r * 0.38, 0);
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
          pentagon(ctx, Math.cos(a) * b.r * 0.98, Math.sin(a) * b.r * 0.98, b.r * 0.34, a + Math.PI);
        }
        ctx.strokeStyle = '#16161a';
        ctx.lineWidth = 1.2;
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * b.r * 0.38, Math.sin(a) * b.r * 0.38);
          ctx.lineTo(Math.cos(a) * b.r * 0.7, Math.sin(a) * b.r * 0.7);
          ctx.stroke();
        }
        ctx.restore();
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(b.rx, b.ry, b.r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.font = `800 17px ${T.display}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const b of this.balls) {
        if (!b.label || b.landed) continue;
        const text = fitText(ctx, b.label, 150);
        const tw = ctx.measureText(text).width + 16;
        const lx = clamp(b.rx, tw / 2 + 4, this.W - tw / 2 - 4);
        const ly = b.ry - b.r - 20;
        roundRect(ctx, lx - tw / 2, ly - 12, tw, 24, 6);
        ctx.fillStyle = b.color;
        ctx.fill();
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.fillStyle = T.ink;
        ctx.fillText(text, lx, ly + 1);
      }
    }

    _renderParticles(ctx) {
      for (const p of this.particles) {
        if (p.smoke) {
          ctx.globalAlpha = clamp(p.life / 0.6, 0, 1) * 0.8;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 4 + (1 - p.life) * 14, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
          continue;
        }
        ctx.save();
        ctx.globalAlpha = clamp(p.life / 0.8, 0, 1);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-4, -2.5, 8, 5);
        ctx.restore();
      }
    }

    _renderFloaters(ctx) {
      for (const f of this.floaters) {
        const a = clamp(f.life / 0.5, 0, 1);
        const sc = 1 + (1.3 - f.life) * 0.4;
        ctx.save();
        ctx.globalAlpha = a;
        ctx.translate(f.x, f.y);
        ctx.scale(sc, sc);
        ctx.rotate(-0.08);
        ctx.font = `italic 900 34px ${T.display}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 7;
        ctx.strokeStyle = T.ink;
        ctx.strokeText(f.text, 0, 0);
        ctx.fillStyle = T.yellow;
        ctx.fillText(f.text, 0, 0);
        ctx.restore();
      }
    }
  }

  /* ---------------------------------------------------------------- utils */

  function pentagon(ctx, x, y, r, rot) {
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = rot + (i / 5) * Math.PI * 2 - Math.PI / 2;
      ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
  }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function fitText(ctx, text, max) {
    if (ctx.measureText(text).width <= max) return text;
    let t = text;
    while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
    return t + '…';
  }

  function hexA(hex, a) {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  Board.DT = DT;
  Board.VOLLEY_GAP = VOLLEY_GAP;
  global.Sortea2Board = Board;
  if (typeof module !== 'undefined') module.exports = Board;
})(typeof window !== 'undefined' ? window : globalThis);
