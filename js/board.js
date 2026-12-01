/*
 * Sortea2 — Motor del tablero: un pinball sobre una cancha de fútbol.
 * Física propia (sin dependencias): gravedad, pegs, jugadores (bumpers),
 * molinetes, arquero móvil, conos, barreras, portales VAR y arcos con puerta.
 * El tablero se adapta a la forma de la pantalla para aprovecharla entera.
 */
(function (global) {
  'use strict';

  const DT = 1 / 240;          // paso fijo de simulación
  const GRAVITY = 1500;        // px/s² en coordenadas lógicas
  const MAX_SPEED = 1300;
  const SLOT_H = 120;
  const SLOT_MIN_W = 48;
  const BALL_R = 12;
  const ROW_GAP = 30;   // grilla de puntitos densa
  const COL_GAP = 36;
  const DECOY_CHANCE = 0.4;    // prob. de que una pelota "intente" un arco cerrado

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

  function rand() {
    if (global.crypto && global.crypto.getRandomValues) {
      const u = new Uint32Array(1);
      global.crypto.getRandomValues(u);
      return u[0] / 4294967296;
    }
    return Math.random();
  }

  class Board {
    constructor(canvas, opts = {}) {
      this.canvas = canvas || null;
      this.ctx = canvas ? canvas.getContext('2d') : null;
      this.onLand = opts.onLand || (() => {});
      this.timeScale = 1;
      this.paused = false;
      this.exclusive = false;
      this.balls = [];
      this.spawnQueue = [];
      this.particles = [];
      this.floaters = [];
      this.slots = [];
      this.t = 0;
      this.acc = 0;
      this.last = 0;
      this.ballSeq = 0;
      this.emptyMessage = '';
      this.viewAspect = 1.4;
      if (this.canvas) {
        const p = this.canvas.parentElement;
        if (p.clientWidth && p.clientHeight) this.viewAspect = (p.clientWidth - 28) / (p.clientHeight - 28);
      }
      this.setSlots([]);

      if (this.canvas) {
        this._resize = this._resize.bind(this);
        this._frame = this._frame.bind(this);
        if (global.ResizeObserver) new ResizeObserver(this._resize).observe(this.canvas.parentElement);
        global.addEventListener('resize', this._resize);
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
          this._setSealed(this.slots[i], !!s.sealed);
        });
        return false;
      }

      const n = Math.max(slots.length, 1);
      const aspect = clamp(this.viewAspect || 1.4, 0.55, 2.4);
      let W = Math.max(n * SLOT_MIN_W, 600);
      const H = Math.round(clamp(W / aspect, 820, 1200));
      W = Math.max(W, Math.round(H * aspect));
      this.W = W;
      this.H = H;
      this.floorY = H - 8;
      this.dividerTop = this.floorY - SLOT_H;
      this.slotW = W / n;
      this.crowdH = 46;
            this.bumperY = [this.crowdH + 88, this.crowdH + 136];
      this.spinnerY = this.bumperY[1] + 24 + 52 + 34;
      this.sliderY = this.spinnerY + 52 + 42;
      this.pegTop = this.sliderY + 44;
      this.pegBottom = this.dividerTop - 48;

      this.slots = slots.map((s, i) => ({
        id: s.id,
        label: s.label,
        index: i,
        x0: i * this.slotW,
        x1: (i + 1) * this.slotW,
        sealed: !!s.sealed,
        door: s.sealed ? 1 : 0,
        doorFlash: 0,
        flash: 0,
        flashColor: '#fff',
      }));
      this.balls = [];
      this.spawnQueue = [];

      const segs = [];
      segs.push({ ax: 0, ay: -600, bx: 0, by: H, r: 0, e: 0.5 });
      segs.push({ ax: W, ay: -600, bx: W, by: H, r: 0, e: 0.5 });
      segs.push({ ax: 0, ay: this.floorY, bx: W, by: this.floorY, r: 0, e: 0.25 });
      this.dividers = [];
      for (let i = 1; i < n; i++) {
        const x = i * this.slotW;
        const d = { ax: x, ay: this.dividerTop, bx: x, by: this.floorY, r: 3, e: 0.35 };
        segs.push(d);
        this.dividers.push(d);
      }
      this.segments = segs;

      // jugadores (bumpers)
      const nb = Math.max(3, Math.round(W / 190));
      this.bumpers = [];
      for (let i = 0; i < nb; i++) {
        this.bumpers.push({ x: (W * (i + 1)) / (nb + 1), y: this.bumperY[i % 2], r: 24, flash: 0, team: i % 2, num: 2 + ((i * 7) % 21) });
      }

      // molinetes en cruz
      const ns = Math.max(2, Math.round(W / 300));
      this.spinners = [];
      for (let i = 0; i < ns; i++) {
        this.spinners.push({ cx: (W * (i + 0.5)) / ns, cy: this.spinnerY, len: 92, angle: rand() * Math.PI, omega: 2.3, r: 6 });
      }

      this.basePegs = [];
      const rowGap = ROW_GAP;
      const colGap = COL_GAP;
      let row = 0;
      for (let y = this.pegTop; y <= this.pegBottom; y += rowGap, row++) {
        const off = row % 2 ? colGap / 2 : 0;
        for (let x = off + colGap / 2; x < W - 8; x += colGap) {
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
      return true;
    }

    /** Reubica trampas al azar: VAR, conos, barreras, arquero y giros de molinetes. */
    shuffleTraps() {
      const W = this.W;
      const top = this.pegTop;
      const bottom = this.pegBottom;
      const placed = [];
      const place = (rad) => {
        for (let k = 0; k < 80; k++) {
          const x = 66 + rand() * (W - 132);
          const y = top + 16 + rand() * Math.max(1, (bottom - top) * 0.72 - 16); // trampas lejos de los arcos
          if (placed.every((p) => Math.hypot(p.x - x, p.y - y) > p.r + rad + 42)) {
            const p = { x, y, r: rad };
            placed.push(p);
            return p;
          }
        }
        return null;
      };

      this.portals = [];
      const np = W > 800 ? 2 : 1;
      for (let i = 0; i < np; i++) {
        const p = place(20);
        if (p) this.portals.push({ x: p.x, y: p.y, r: 17, ex: 70 + rand() * (W - 140), ey: this.crowdH + 40, flash: 0, exitFlash: 0 });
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

      // pegs, sin los pegados a una trampa (evita huecos donde trabarse)
      this.pegs = this.basePegs
        .filter((pg) => placed.every((t) => Math.hypot(pg.x - t.x, pg.y - t.y) > t.r + 34))
        .map((pg) => ({ ...pg, flash: 0 }));

      const len = Math.min(150, W * 0.16);
      this.slider = { len, r: 9, y: this.sliderY, amp: W / 2 - len / 2 - 44, w: 0.9 + rand() * 0.8, phase: rand() * Math.PI * 2, x: W / 2, vx: 0 };
      this._updateSlider();

      for (const s of this.spinners) s.omega = (rand() < 0.5 ? -1 : 1) * (1.8 + rand() * 1.8);
    }

    _updateSlider() {
      const s = this.slider;
      const a = s.w * this.t + s.phase;
      s.x = this.W / 2 + s.amp * Math.sin(a);
      s.vx = s.amp * s.w * Math.cos(a);
    }

    _setSealed(sl, v) {
      if (sl.sealed === v) return;
      sl.sealed = v;
      if (v) for (const b of this.balls) if (!b.landed && b.target === sl) b.target = this._pickTarget();
    }

    sealSlot(id) {
      const s = this.slots.find((sl) => sl.id === id);
      if (s) this._setSealed(s, true);
    }

    clearBalls() {
      this.balls = [];
      this.spawnQueue = [];
    }

    clearLanded() {
      this.balls = this.balls.filter((b) => !b.landed);
    }

    get inFlight() {
      return this.spawnQueue.length + this.balls.filter((b) => !b.landed).length;
    }

    /** items: [{ id, label, color, meta }] — caen escalonadas */
    drop(items, gap = 0.32) {
      items.forEach((it, i) => this.spawnQueue.push({ ...it, delay: i * gap }));
    }

    _spawn(it) {
      const r = BALL_R;
      const target = this._pickTarget();
      const tx = target ? (target.x0 + target.x1) / 2 : this.W / 2;
      const rows = Math.max(1, (this.pegBottom - this.pegTop) / ROW_GAP);
      const reach = Math.min(this.W * 0.3, 380, rows * COL_GAP * 0.9); // sale de una zona amplia alrededor de su arco
      const near = (s) => Math.abs((s.x0 + s.x1) / 2 - tx) < reach;
      const closed = this.slots.filter((s) => s.sealed && near(s));
      this.balls.push({
        uid: ++this.ballSeq,
        id: it.id,
        label: it.label,
        color: it.color,
        meta: it.meta,
        r,
        x: clamp(tx + (rand() * 2 - 1) * reach, r + 2, this.W - r - 2),
        y: -r - 10,
        vx: (rand() - 0.5) * 260,
        vy: 40 + rand() * 80,
        rot: rand() * 6,
        ghost: false, // tras mucho tiempo en juego atraviesa obstáculos hasta su arco
        still: 0,
        age: 0,
        teleports: 0,
        portalCd: 0,
        free: 0,      // segundos sin guía (tras chocar una trampa)
        bestY: -999,  // vigilante de progreso
        noProg: 0,
        landed: false,
        trail: [],
        target,
        decoy: closed.length && rand() < DECOY_CHANCE ? closed[Math.floor(rand() * closed.length)] : null,
      });
    }

    /** Casilla destino elegida de forma uniforme entre las abiertas (sorteo justo). */
    _pickTarget() {
      const open = this.slots.filter((s) => !s.sealed);
      const free = this.exclusive ? open.filter((s) => !this.balls.some((b) => !b.landed && b.target === s)) : open;
      const pool = free.length ? free : open;
      if (!pool.length) return null;
      return pool[Math.floor(rand() * pool.length)];
    }

    /* --------------------------------------------------------------- physics */

    step(dt) {
      this.t += dt;
      for (let i = this.spawnQueue.length - 1; i >= 0; i--) {
        const q = this.spawnQueue[i];
        q.delay -= dt;
        if (q.delay <= 0) {
          this.spawnQueue.splice(i, 1);
          this._spawn(q);
        }
      }

      for (const s of this.spinners) s.angle += s.omega * dt;
      this._updateSlider();
      for (const sl of this.slots) {
        const tgt = sl.sealed ? 1 : 0;
        if (sl.door !== tgt) sl.door = tgt > sl.door ? Math.min(1, sl.door + dt * 2.6) : Math.max(0, sl.door - dt * 2.6);
      }

      for (const b of this.balls) {
        b.age += dt;
        if (b.portalCd > 0) b.portalCd -= dt;
        if (b.free > 0) b.free -= dt;
        b.vy += GRAVITY * dt;
        const aim = b.decoy || b.target;
        if (!b.landed && aim) {
          const dx = (aim.x0 + aim.x1) / 2 - b.x;
          if (b.ghost || b.y > this.dividerTop - 58) {
            // último tramo: acomoda la pelota dentro de su arco
            const desired = clamp(dx * 10, -700, 700);
            b.vx += (desired - b.vx) * Math.min(1, 40 * dt);
          } else if (b.y > 140 && b.free <= 0) {
            // deriva leve (los rebotes en los puntitos hacen el resto, ver _pegBounce)
            const inPegs = b.y >= this.pegTop - 20;
            const desired = clamp(dx * (inPegs ? 2.4 : 1.5), -320, 320);
            b.vx += (desired - b.vx) * Math.min(1, (inPegs ? 2.2 : 1.2) * dt);
          }
        }
        const sp = Math.hypot(b.vx, b.vy);
        if (sp > MAX_SPEED) {
          b.vx *= MAX_SPEED / sp;
          b.vy *= MAX_SPEED / sp;
        }
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.rot += (b.vx / b.r) * dt;
      }

      for (let iter = 0; iter < 2; iter++) {
        for (const b of this.balls) this._collideStatics(b);
        this._collideBalls();
      }

      for (const b of this.balls) {
        b.x = clamp(b.x, b.r, this.W - b.r);
        if (b.y > this.floorY - b.r) {
          b.y = this.floorY - b.r;
          if (b.vy > 0) b.vy *= -0.25;
        }
        if (b.landed) continue;

        // anti-atascos: quieta medio segundo → empujón
        const sp = Math.hypot(b.vx, b.vy);
        if (sp < 40) b.still += dt;
        else b.still = Math.max(0, b.still - dt * 0.5);

        const inSlotZone = b.y > this.dividerTop + b.r + 2;
        const onPile = b.y > this.dividerTop - b.r * 3 && b.still > 0.35; // sobre otras pelotas ya caídas
        if ((inSlotZone || onPile) && this.slots.length) {
          const idx = clamp(Math.floor(b.x / this.slotW), 0, this.slots.length - 1);
          const slot = this.slots[idx];
          if (slot.sealed) {
            // se coló en un arco cerrado: la escupe hacia arriba
            b.y = this.dividerTop - b.r - 10;
            b.vy = -900;
            b.vx = (rand() - 0.5) * 400;
            b.decoy = null;
            b.still = 0;
            slot.doorFlash = 1;
            continue;
          }
          b.landed = true;
          b.slotId = slot.id;
          slot.flash = 1;
          slot.flashColor = b.color;
          this._burst(b.x, b.y, b.color);
          this.floaters.push({ x: (slot.x0 + slot.x1) / 2, y: this.dividerTop - 18, life: 1.3, text: '¡GOL!' });
          this.onLand(b, slot);
          if (this.paused) return;
          continue;
        }

        if (b.still > 0.5) {
          b.vx = (rand() < 0.5 ? -1 : 1) * (200 + rand() * 140);
          b.vy = -260;
          b.still = 0;
          b.free = 0.4;
        }
        if (b.decoy && b.age > 10) b.decoy = null;
        // si no baja en un rato, se suelta la guía y se le da un empujón
        if (b.y > b.bestY + 20) {
          b.bestY = b.y;
          b.noProg = 0;
        } else if ((b.noProg += dt) > 1.4) {
          b.noProg = 0;
          b.free = 0.9;
          b.vx = (rand() < 0.5 ? -1 : 1) * (220 + rand() * 160);
          b.vy = Math.min(b.vy, -180);
        }
        // último recurso: demasiado tiempo en juego → cae directo a su arco
        if (b.age > 14 && b.target && !b.ghost) {
          b.ghost = true;
          b.free = 0;
          b.decoy = null;
        }
      }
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

    _collideStatics(b) {
      for (const s of this.segments) this._capsule(b, s.ax, s.ay, s.bx, s.by, s.r, s.e);
      if (b.ghost && !b.landed) return;

      // puertas de arcos cerrados: solo desde arriba, y rebotan hacia arriba
      if (!b.landed && b.y < this.dividerTop + 4) {
        const y = this.dividerTop;
        for (const sl of this.slots) {
          if (sl.door <= 0.02 || b.x < sl.x0 - b.r || b.x > sl.x1 + b.r) continue;
          const half = ((sl.x1 - sl.x0) / 2 - 2) * sl.door;
          const hitL = this._capsule(b, sl.x0 + 2, y, sl.x0 + 2 + half, y, 5, 0.5);
          const hitR = this._capsule(b, sl.x1 - 2 - half, y, sl.x1 - 2, y, 5, 0.5);
          if ((hitL || hitR) && sl.door > 0.85 && b.vy > -300) {
            b.vy = -(650 + rand() * 380);
            b.vx += (rand() - 0.5) * 360;
            sl.doorFlash = 1;
            if (b.decoy === sl) b.decoy = null;
            this._burst(b.x, y - 4, T.red, 12);
          }
        }
      }

      if (b.y > this.pegTop - 30 && b.y < this.dividerTop) {
        for (const p of this.pegs) {
          if (Math.abs(p.y - b.y) > 20 || Math.abs(p.x - b.x) > 20) continue;
          if (this._circle(b, p.x, p.y, p.r, 0.6)) {
            p.flash = 1;
            if (b.lastPeg !== p) {
              b.lastPeg = p;
              this._pegBounce(b);
            }
          }
        }
      }

      for (const bu of this.bumpers) {
        if (this._circle(b, bu.x, bu.y, bu.r, 0.7, null, 180 + rand() * 220)) bu.flash = 1;
      }
      for (const mb of this.miniBumpers) {
        if (this._circle(b, mb.x, mb.y, mb.r, 0.7, null, 200 + rand() * 260)) {
          mb.flash = 1;
          b.free = 0.35;
        }
      }
      for (const df of this.deflectors) {
        if (this._capsule(b, df.ax, df.ay, df.bx, df.by, df.r, 0.8, null, 90)) {
          df.flash = 1;
          b.free = 0.35;
        }
      }

      for (const s of this.spinners) {
        for (let k = 0; k < 2; k++) {
          const a = s.angle + (k * Math.PI) / 2;
          const c = Math.cos(a) * s.len * 0.5;
          const sn = Math.sin(a) * s.len * 0.5;
          this._capsule(b, s.cx - c, s.cy - sn, s.cx + c, s.cy + sn, s.r, 0.6, s);
        }
      }

      const sl = this.slider;
      this._capsule(b, sl.x - sl.len / 2, sl.y, sl.x + sl.len / 2, sl.y, sl.r, 0.6, sl);

      // portales VAR: teletransportan la pelota arriba (máx. 2 veces)
      if (!b.landed && b.teleports < 2 && b.portalCd <= 0) {
        for (const p of this.portals) {
          const tc = b.target ? (b.target.x0 + b.target.x1) / 2 : p.ex;
          if (Math.abs(p.ex - tc) > Math.min(this.W * 0.3, 380)) {
            // el VAR "revisa y sigue": rebota como un bumper
            if (this._circle(b, p.x, p.y, p.r - 2, 0.6, null, 150)) p.flash = 1;
            continue;
          }
          if (Math.hypot(b.x - p.x, b.y - p.y) < p.r) {
            this._burst(p.x, p.y, T.var, 14);
            b.x = clamp(p.ex + (rand() - 0.5) * 24, b.r + 2, this.W - b.r - 2);
            b.y = p.ey;
            b.vx = (rand() - 0.5) * 520;
            b.vy = -120 - rand() * 220;
            b.trail = [];
            b.teleports++;
            b.bestY = b.y;
            b.noProg = 0;
            b.portalCd = 0.6;
            p.flash = 1;
            p.exitFlash = 1;
            this._burst(b.x, b.y, T.var, 14);
            break;
          }
        }
      }
    }

    /**
     * Rebote en un puntito: la pelota sale para un costado al azar, pero la
     * moneda está cargada hacia su arco según cuánto le falta y cuántas filas
     * quedan. Así zigzaguea como en un pinball y aun así el sorteo es parejo.
     */
    _pegBounce(b) {
      // El rebote ya es físico (reflejo en _circle). Acá solo se decide de qué
      // lado del puntito "pegó": si conviene el otro lado, se espeja la
      // velocidad lateral, como si hubiera tocado el borde opuesto del puntito.
      const aim = b.decoy || b.target;
      if (Math.abs(b.vx) < 60) b.vx = (rand() < 0.5 ? -1 : 1) * (60 + rand() * 120); // nunca cae "limpia" sobre un puntito
      if (b.vy < -160) b.vy *= 0.45; // como en un pachinko: rebota, pero sigue bajando
      if (!aim) return;
      const dx = (aim.x0 + aim.x1) / 2 - b.x;
      const rowsLeft = Math.max(1, (this.pegBottom - b.y) / ROW_GAP + 1);
      const inside = Math.abs(dx) < (aim.x1 - aim.x0) * 0.25;
      const urgency = clamp(Math.abs(dx) / (rowsLeft * COL_GAP * 0.4), 0, 1);
      const pToward = inside ? 0.5 : 0.55 + 0.43 * urgency;
      const wantDir = rand() < pToward ? Math.sign(dx) || 1 : -(Math.sign(dx) || 1);
      if (Math.sign(b.vx) !== wantDir) b.vx = -b.vx;
      if (!inside && wantDir === Math.sign(dx)) {
        // si está lejos y quedan pocas filas, el rebote sale con algo más de fuerza
        const tLeft = (rowsLeft * ROW_GAP) / Math.max(b.vy, 260) + 0.1;
        const need = Math.abs(dx) / tLeft;
        const mag = Math.abs(b.vx);
        if (need > mag) b.vx = wantDir * Math.min(mag + (need - mag) * 0.6, 650);
      }
    }

    _collideBalls() {
      const bs = this.balls;
      for (let i = 0; i < bs.length; i++) {
        for (let j = i + 1; j < bs.length; j++) {
          const a = bs[i];
          const c = bs[j];
          const dx = c.x - a.x;
          const dy = c.y - a.y;
          const R = a.r + c.r;
          const d2 = dx * dx + dy * dy;
          if (d2 >= R * R || d2 === 0) continue;
          const d = Math.sqrt(d2);
          const nx = dx / d;
          const ny = dy / d;
          const ov = (R - d) / 2;
          a.x -= nx * ov;
          a.y -= ny * ov;
          c.x += nx * ov;
          c.y += ny * ov;
          const vn = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
          if (vn < 0) {
            const jimp = (-(1 + 0.6) * vn) / 2;
            a.vx -= jimp * nx;
            a.vy -= jimp * ny;
            c.vx += jimp * nx;
            c.vy += jimp * ny;
          }
        }
      }
    }

    _burst(x, y, color, count = 26) {
      if (!this.ctx) return;
      const cols = [color, T.yellow, '#ffffff'];
      for (let i = 0; i < count; i++) {
        const a = rand() * Math.PI * 2;
        const s = 120 + rand() * 320;
        this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 200, life: 0.7 + rand() * 0.5, color: cols[i % 3], rot: rand() * 6 });
      }
    }

    /* -------------------------------------------------------------- render */

    _resize(fromLayout) {
      if (!this.canvas) return;
      const parent = this.canvas.parentElement;
      const dpr = Math.min(global.devicePixelRatio || 1, 2.5);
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

      // si la forma de la pantalla cambió bastante, rearmar para aprovecharla
      if (fromLayout !== true) {
        const aspect = (w - pad * 2) / (h - pad * 2);
        if (Math.abs(aspect - this.viewAspect) / this.viewAspect > 0.08) {
          clearTimeout(this._relayoutTimer);
          this._relayoutTimer = setTimeout(() => this._relayout(aspect), 180);
        }
      }
    }

    _relayout(aspect) {
      if (this.inFlight > 0) {
        this._relayoutTimer = setTimeout(() => this._relayout(aspect), 600);
        return;
      }
      this.viewAspect = aspect;
      this.setSlots(this.slots.map((s) => ({ id: s.id, label: s.label, sealed: s.sealed })), true);
    }

    _frame(t) {
      const realDt = this.last ? Math.min(0.05, (t - this.last) / 1000) : 0;
      this.last = t;
      if (!this.paused) {
        this.acc += realDt * this.timeScale;
        let steps = 0;
        while (this.acc >= DT && steps < 60 && !this.paused) {
          this.step(DT);
          this.acc -= DT;
          steps++;
        }
        if (steps >= 60) this.acc = 0;
        for (const b of this.balls) {
          if (b.landed) {
            if (b.trail.length) b.trail.shift();
          } else {
            b.trail.push({ x: b.x, y: b.y });
            if (b.trail.length > 8) b.trail.shift();
          }
        }
      }
      this._decay(realDt);
      this.render();
      requestAnimationFrame(this._frame);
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
        p.vy += 900 * dt;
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

    render() {
      const ctx = this.ctx;
      if (!ctx) return;
      const { W, H } = this;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      const s = this.scale * this.dpr;
      ctx.setTransform(s, 0, 0, s, this.ox * this.dpr, this.oy * this.dpr);

      ctx.save();
      roundRect(ctx, 0, 0, W, H, 18);
      ctx.clip();

      this._renderPitch(ctx);
      this._renderSlots(ctx);
      this._renderPortals(ctx);
      this._renderBumpers(ctx);
      this._renderSpinners(ctx);
      this._renderSlider(ctx);
      this._renderPegs(ctx);
      this._renderTraps(ctx);
      this._renderBalls(ctx);
      this._renderCrowd(ctx);
      this._renderParticles(ctx);
      this._renderFloaters(ctx);

      if (!this.slots.length || this.emptyMessage) {
        ctx.fillStyle = 'rgba(13,31,20,0.72)';
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#fff';
        ctx.font = `800 44px ${T.display}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(this.emptyMessage || 'Agregá casillas (B) para armar la cancha', W / 2, H / 2);
      }
      ctx.restore();

      ctx.lineWidth = 6;
      ctx.strokeStyle = '#ffffff';
      roundRect(ctx, 0, 0, W, H, 18);
      ctx.stroke();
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

    _renderSlots(ctx) {
      const top = this.dividerTop;
      const h = this.floorY - top;
      for (const sl of this.slots) {
        const w = sl.x1 - sl.x0;
        // red del arco
        ctx.fillStyle = T.net;
        ctx.fillRect(sl.x0, top, w, h + 8);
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
        if (sl.door > 0) {
          ctx.fillStyle = `rgba(10,10,10,${0.5 * sl.door})`;
          ctx.fillRect(sl.x0, top, w, h + 8);
        }
        if (sl.flash > 0) {
          ctx.fillStyle = hexA(sl.flashColor, 0.55 * sl.flash);
          ctx.fillRect(sl.x0, top, w, h + 8);
        }

        ctx.save();
        ctx.fillStyle = sl.sealed ? 'rgba(255,255,255,0.45)' : '#ffffff';
        ctx.textBaseline = 'middle';
        const cx = (sl.x0 + sl.x1) / 2;
        if (w >= 90) {
          ctx.textAlign = 'center';
          ctx.font = `800 22px ${T.display}`;
          ctx.fillText(fitText(ctx, sl.label, w - 12), cx, top + h * 0.62);
          ctx.font = `800 14px ${T.display}`;
          ctx.fillStyle = sl.sealed ? T.red : 'rgba(255,255,255,0.6)';
          ctx.fillText(sl.sealed ? 'CERRADO' : String(sl.index + 1), cx, top + 26);
        } else {
          ctx.font = `800 ${clamp(Math.round(w * 0.42), 15, 22)}px ${T.display}`;
          ctx.translate(cx, this.floorY - 10);
          ctx.rotate(-Math.PI / 2);
          ctx.textAlign = 'left';
          ctx.fillText(fitText(ctx, sl.label, h - 30), 0, 1);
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
          ctx.translate(cx, top + 22);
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
    }

    _renderPortals(ctx) {
      for (const p of this.portals) {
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

    _renderPegs(ctx) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = T.ink;
      for (const p of this.pegs) {
        ctx.fillStyle = p.flash > 0.2 ? T.yellow : '#ffffff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r + p.flash * 1.5, 0, Math.PI * 2);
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
      for (const b of this.balls) {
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
        ctx.arc(b.x + 3, b.y + 4, b.r, 0, Math.PI * 2);
        ctx.fill();
        // aro de color
        ctx.fillStyle = b.color;
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r + 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // pelota
        ctx.save();
        ctx.translate(b.x, b.y);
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
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.font = `800 17px ${T.display}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const b of this.balls) {
        if (!b.label) continue;
        const text = fitText(ctx, b.label, 150);
        const tw = ctx.measureText(text).width + 16;
        const lx = clamp(b.x, tw / 2 + 4, this.W - tw / 2 - 4);
        const ly = b.y - b.r - 20;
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
  global.Sortea2Board = Board;
  if (typeof module !== 'undefined') module.exports = Board;
})(typeof window !== 'undefined' ? window : globalThis);
