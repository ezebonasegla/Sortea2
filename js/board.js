/*
 * Sortea2 — Motor del tablero tipo pinball de feria.
 * Física propia (sin dependencias): gravedad, pegs, bumpers, molinetes en cruz,
 * barra móvil, deflectores, portales y casillas con puertas que se cierran.
 */
(function (global) {
  'use strict';

  const DT = 1 / 240;          // paso fijo de simulación
  const GRAVITY = 1500;        // px/s² en coordenadas lógicas
  const MAX_SPEED = 1300;
  const BOARD_H = 1100;
  const SLOT_H = 120;
  const BALL_R = 11;
  const SPINNER_Y = 395;
  const SLIDER_Y = 492;
  const PEG_TOP = 562;
  const DECOY_CHANCE = 0.4;    // prob. de que una pelotita "intente" una puerta cerrada

  // Paleta de feria: cancha cobalto, toldo de rayas, piezas pintadas con contorno negro
  const T = {
    ink: '#1b1b2f',
    fieldTop: '#3a63ff',
    fieldBottom: '#2140d0',
    dots: 'rgba(255,255,255,0.09)',
    awningA: '#ff5a36',
    awningB: '#fff7e0',
    peg: '#ffffff',
    pegHit: '#ffd23f',
    bumper: '#ff5a36',
    bumperRing: '#ffd23f',
    spinner: '#ffd23f',
    slider: '#1fc8a0',
    mini: '#ff8fc7',
    deflector: '#ffffff',
    portal: '#8b5cf6',
    slotA: '#ffd23f',
    slotB: '#fff3b8',
    door: '#ff5a36',
    font: 'Rubik, "Trebuchet MS", ui-sans-serif, system-ui, sans-serif',
    display: 'Fredoka, Rubik, "Trebuchet MS", ui-sans-serif, system-ui, sans-serif',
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
      this.slots = [];
      this.t = 0;
      this.acc = 0;
      this.last = 0;
      this.ballSeq = 0;
      this.emptyMessage = '';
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

    /** ¿Las casillas tienen los mismos ids en el mismo orden? (no hace falta rearmar) */
    sameSlots(slots) {
      return slots.length === this.slots.length && slots.every((s, i) => s.id === this.slots[i].id);
    }

    /** slots: [{ id, label, sealed }]. Devuelve true si rearmó el tablero. */
    setSlots(slots) {
      if (this.slots.length && this.sameSlots(slots)) {
        slots.forEach((s, i) => {
          this.slots[i].label = s.label;
          this._setSealed(this.slots[i], !!s.sealed);
        });
        return false;
      }

      const n = Math.max(slots.length, 1);
      const W = Math.max(600, n * 40);
      const H = BOARD_H;
      this.W = W;
      this.H = H;
      this.floorY = H - 8;
      this.dividerTop = this.floorY - SLOT_H;
      this.slotW = W / n;
      this.pegTop = PEG_TOP;
      this.pegBottom = this.dividerTop - 85; // zona de aproximación libre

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

      const nb = Math.max(3, Math.round(W / 190));
      this.bumpers = [];
      for (let i = 0; i < nb; i++) {
        this.bumpers.push({ x: (W * (i + 1)) / (nb + 1), y: i % 2 ? 300 : 235, r: 24, flash: 0 });
      }

      const ns = Math.max(2, Math.round(W / 300));
      this.spinners = [];
      for (let i = 0; i < ns; i++) {
        this.spinners.push({ cx: (W * (i + 0.5)) / ns, cy: SPINNER_Y, len: 92, angle: rand() * Math.PI, omega: 2.3, r: 6 });
      }

      this.basePegs = [];
      const rowGap = 44;
      const colGap = 46;
      let row = 0;
      for (let y = this.pegTop; y <= this.pegBottom; y += rowGap, row++) {
        const off = row % 2 ? colGap / 2 : 0;
        for (let x = off + colGap / 2; x < W - 8; x += colGap) {
          if (x < 34 || x > W - 34) continue; // sin huecos trampa contra la pared
          this.basePegs.push({ x, y, r: 5 });
        }
      }

      this.shuffleTraps();
      this._resize();
      return true;
    }

    /** Reubica trampas al azar: portales, mini-bumpers, deflectores, barra móvil y giros. */
    shuffleTraps() {
      const W = this.W;
      const top = this.pegTop;
      const bottom = this.pegBottom;
      const placed = [];
      const place = (rad) => {
        for (let k = 0; k < 80; k++) {
          const x = 64 + rand() * (W - 128);
          const y = top + 16 + rand() * Math.max(1, bottom - top - 32);
          if (placed.every((p) => Math.hypot(p.x - x, p.y - y) > p.r + rad + 40)) {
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
        const p = place(18);
        if (p) this.portals.push({ x: p.x, y: p.y, r: 16, ex: 70 + rand() * (W - 140), ey: 150, flash: 0, exitFlash: 0 });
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
          r: 5, flash: 0,
        });
      }

      // pegs, sin los que quedan pegados a una trampa (evita huecos donde trabarse)
      this.pegs = this.basePegs
        .filter((pg) => placed.every((t) => Math.hypot(pg.x - t.x, pg.y - t.y) > t.r + 34))
        .map((pg) => ({ ...pg, flash: 0 }));

      const len = Math.min(170, W * 0.2);
      this.slider = { len, r: 7, y: SLIDER_Y, amp: W / 2 - len / 2 - 40, w: 0.9 + rand() * 0.8, phase: rand() * Math.PI * 2, x: W / 2, vx: 0 };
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
      const closed = this.slots.filter((s) => s.sealed);
      this.balls.push({
        uid: ++this.ballSeq,
        id: it.id,
        label: it.label,
        color: it.color,
        meta: it.meta,
        r,
        x: r + 2 + rand() * (this.W - 2 * r - 4),
        y: -r - 10,
        vx: (rand() - 0.5) * 260,
        vy: 40 + rand() * 80,
        still: 0,
        age: 0,
        teleports: 0,
        portalCd: 0,
        free: 0,      // segundos sin guía (tras chocar una trampa)
        bestY: -999,  // vigilante de progreso
        noProg: 0,
        landed: false,
        trail: [],
        target: this._pickTarget(),
        // a veces la pelotita "intenta" una casilla cerrada y la puerta la rebota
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
        if (!b.landed && aim && b.y > 140 && (b.free <= 0 || b.y > this.dividerTop - 95)) {
          // guía hacia la casilla sorteada: se percibe como rebotes naturales
          const dx = (aim.x0 + aim.x1) / 2 - b.x;
          const prog = clamp((b.y - 140) / (this.dividerTop - 140), 0, 1);
          const near = b.y > this.dividerTop - 95;
          const desired = clamp(dx * (near ? 9 : 1.5 + 3 * prog), -560, 560);
          const gain = near ? 40 : 0.8 + 14 * prog * prog;
          b.vx += (desired - b.vx) * Math.min(1, gain * dt);
        }
        const sp = Math.hypot(b.vx, b.vy);
        if (sp > MAX_SPEED) {
          b.vx *= MAX_SPEED / sp;
          b.vy *= MAX_SPEED / sp;
        }
        b.x += b.vx * dt;
        b.y += b.vy * dt;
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

        // anti-atascos
        const sp = Math.hypot(b.vx, b.vy);
        if (sp < 30) b.still += dt;
        else b.still = Math.max(0, b.still - dt);
        if (b.still > 1.1) {
          b.vx = (rand() < 0.5 ? -1 : 1) * (180 + rand() * 120);
          b.vy = -220;
          b.still = 0;
        }
        if (b.decoy && b.age > 12) b.decoy = null;
        // si no baja en un rato, se suelta la guía y se le da un empujón
        if (b.y > b.bestY + 20) {
          b.bestY = b.y;
          b.noProg = 0;
        } else if ((b.noProg += dt) > 2.2) {
          b.noProg = 0;
          b.free = 0.9;
          b.vx = (rand() < 0.5 ? -1 : 1) * (200 + rand() * 150);
          b.vy = Math.min(b.vy, -150);
        }

        if (b.y > this.floorY - SLOT_H * 0.55 && this.slots.length) {
          const idx = clamp(Math.floor(b.x / this.slotW), 0, this.slots.length - 1);
          const slot = this.slots[idx];
          if (slot.sealed) {
            // se coló en una casilla cerrada: la escupe hacia arriba
            b.y = this.dividerTop - b.r - 8;
            b.vy = -900;
            b.vx = (rand() - 0.5) * 400;
            b.decoy = null;
            slot.doorFlash = 1;
            continue;
          }
          b.landed = true;
          b.slotId = slot.id;
          slot.flash = 1;
          slot.flashColor = b.color;
          this._burst(b.x, b.y, b.color);
          this.onLand(b, slot);
          if (this.paused) return;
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

      // puertas de casillas cerradas: solo desde arriba, y rebotan hacia arriba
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
            this._burst(b.x, y - 4, T.door, 12);
          }
        }
      }

      if (b.y > this.pegTop - 30 && b.y < this.dividerTop) {
        for (const p of this.pegs) {
          if (Math.abs(p.y - b.y) > 20 || Math.abs(p.x - b.x) > 20) continue;
          if (this._circle(b, p.x, p.y, p.r, 0.55)) {
            p.flash = 1;
            const aim = b.decoy || b.target;
            if (aim) {
              const dx = (aim.x0 + aim.x1) / 2 - b.x;
              if (Math.abs(dx) > this.slotW * 0.25 && Math.sign(b.vx) !== Math.sign(dx)) b.vx = -b.vx * 0.85;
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

      // portales: teletransportan la pelotita arriba (máx. 2 veces por pelotita)
      if (!b.landed && b.teleports < 2 && b.portalCd <= 0) {
        for (const p of this.portals) {
          if (Math.hypot(b.x - p.x, b.y - p.y) < p.r) {
            this._burst(p.x, p.y, T.portal, 14);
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
            this._burst(b.x, b.y, T.portal, 14);
            break;
          }
        }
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
      const cols = [color, '#ffd23f', '#ffffff'];
      for (let i = 0; i < count; i++) {
        const a = rand() * Math.PI * 2;
        const s = 120 + rand() * 320;
        this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 200, life: 0.7 + rand() * 0.5, color: cols[i % 3], rot: rand() * 6 });
      }
    }

    /* -------------------------------------------------------------- render */

    _resize() {
      if (!this.canvas) return;
      const parent = this.canvas.parentElement;
      const dpr = Math.min(global.devicePixelRatio || 1, 2.5);
      const w = parent.clientWidth;
      const h = parent.clientHeight;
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
    }

    render() {
      const ctx = this.ctx;
      if (!ctx) return;
      const { W, H } = this;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      const s = this.scale * this.dpr;
      ctx.setTransform(s, 0, 0, s, this.ox * this.dpr, this.oy * this.dpr);

      // sombra dura del gabinete
      ctx.fillStyle = T.ink;
      roundRect(ctx, 8, 10, W, H, 22);
      ctx.fill();

      ctx.save();
      roundRect(ctx, 0, 0, W, H, 22);
      ctx.clip();
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, T.fieldTop);
      bg.addColorStop(1, T.fieldBottom);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // estrellitas pintadas
      ctx.fillStyle = T.dots;
      for (let y = 70; y < this.dividerTop; y += 36) {
        for (let x = (y / 36) % 2 ? 18 : 36; x < W; x += 36) {
          ctx.beginPath();
          ctx.arc(x, y, 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      this._renderSlots(ctx);
      this._renderPortals(ctx);
      this._renderBumpers(ctx);
      this._renderSpinners(ctx);
      this._renderSlider(ctx);
      this._renderPegs(ctx);
      this._renderTraps(ctx);
      this._renderBalls(ctx);
      this._renderAwning(ctx);
      this._renderParticles(ctx);

      if (!this.slots.length || this.emptyMessage) {
        ctx.fillStyle = 'rgba(27,27,47,0.72)';
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#fff';
        ctx.font = `700 34px ${T.display}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(this.emptyMessage || 'Agregá casillas (B) para armar el tablero', W / 2, H / 2);
      }
      ctx.restore();

      ctx.lineWidth = 6;
      ctx.strokeStyle = T.ink;
      roundRect(ctx, 0, 0, W, H, 22);
      ctx.stroke();
    }

    /** Toldo de rayas con borde festoneado, como un puesto de feria. */
    _renderAwning(ctx) {
      const W = this.W;
      const n = Math.max(8, Math.round(W / 60));
      const w = W / n;
      const h = 34;
      for (let i = 0; i < n; i++) {
        ctx.fillStyle = i % 2 ? T.awningB : T.awningA;
        ctx.beginPath();
        ctx.moveTo(i * w, 0);
        ctx.lineTo((i + 1) * w, 0);
        ctx.lineTo((i + 1) * w, h);
        ctx.arc(i * w + w / 2, h, w / 2, 0, Math.PI);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(i * w + w / 2, h, w / 2, 0, Math.PI);
        ctx.stroke();
      }
    }

    _renderSlots(ctx) {
      const top = this.dividerTop;
      const h = this.floorY - top;
      ctx.fillStyle = T.ink;
      ctx.fillRect(0, top - 4, this.W, 4);
      for (const sl of this.slots) {
        const w = sl.x1 - sl.x0;
        ctx.fillStyle = sl.index % 2 ? T.slotB : T.slotA;
        ctx.fillRect(sl.x0, top, w, h + 8);
        if (sl.door > 0) {
          ctx.fillStyle = `rgba(27,27,47,${0.55 * sl.door})`;
          ctx.fillRect(sl.x0, top, w, h + 8);
        }
        if (sl.flash > 0) {
          ctx.fillStyle = hexA(sl.flashColor, 0.6 * sl.flash);
          ctx.fillRect(sl.x0, top, w, h + 8);
        }

        ctx.save();
        ctx.fillStyle = sl.sealed ? 'rgba(255,255,255,0.75)' : T.ink;
        ctx.textBaseline = 'middle';
        const cx = (sl.x0 + sl.x1) / 2;
        ctx.font = `700 15px ${T.font}`;
        if (w >= 74) {
          ctx.textAlign = 'center';
          ctx.fillText(fitText(ctx, sl.label, w - 12), cx, top + h * 0.62);
          ctx.font = `800 12px ${T.font}`;
          ctx.fillStyle = sl.sealed ? '#ffb3a1' : 'rgba(27,27,47,0.5)';
          ctx.fillText(sl.sealed ? 'CERRADA' : String(sl.index + 1), cx, top + 26);
        } else {
          ctx.translate(cx, this.floorY - 10);
          ctx.rotate(-Math.PI / 2);
          ctx.textAlign = 'left';
          ctx.fillText(fitText(ctx, sl.label, h - 30), 0, 0);
        }
        ctx.restore();
      }

      ctx.strokeStyle = T.ink;
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      for (const d of this.dividers) {
        ctx.beginPath();
        ctx.moveTo(d.ax, d.ay);
        ctx.lineTo(d.bx, d.by);
        ctx.stroke();
      }

      // puertas corredizas a rayas
      for (const sl of this.slots) {
        if (sl.door <= 0.01) continue;
        const half = ((sl.x1 - sl.x0) / 2 - 2) * sl.door;
        const y = top - 6;
        const jolt = sl.doorFlash > 0 ? Math.sin(sl.doorFlash * 30) * 2 * sl.doorFlash : 0;
        for (const x of [sl.x0 + 2, sl.x1 - 2 - half]) {
          ctx.save();
          roundRect(ctx, x, y + jolt, Math.max(half, 1), 12, 3);
          ctx.fillStyle = sl.doorFlash > 0.4 ? '#ffffff' : T.door;
          ctx.fill();
          ctx.clip();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 3.5;
          for (let sx = x - 14; sx < x + half + 14; sx += 11) {
            ctx.beginPath();
            ctx.moveTo(sx, y + 12 + jolt);
            ctx.lineTo(sx + 12, y + jolt);
            ctx.stroke();
          }
          ctx.restore();
          ctx.strokeStyle = T.ink;
          ctx.lineWidth = 2.5;
          roundRect(ctx, x, y + jolt, Math.max(half, 1), 12, 3);
          ctx.stroke();
        }
      }

      for (const d of this.dividers) {
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(d.ax, d.ay, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    _renderPortals(ctx) {
      for (const p of this.portals) {
        for (const [x, y, r, f, main] of [[p.x, p.y, p.r, p.flash, true], [p.ex, p.ey, 13, p.exitFlash, false]]) {
          ctx.save();
          ctx.fillStyle = main ? T.ink : 'rgba(139,92,246,0.35)';
          ctx.beginPath();
          ctx.arc(x, y, r + 2 + f * 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.translate(x, y);
          ctx.rotate(this.t * (main ? 3 : -3));
          ctx.strokeStyle = T.portal;
          ctx.lineWidth = 5;
          ctx.setLineDash([7, 5]);
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2;
          ctx.setLineDash([3, 9]);
          ctx.beginPath();
          ctx.arc(0, 0, r * 0.55, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    _renderBumpers(ctx) {
      for (const b of this.bumpers) {
        const r = b.r + b.flash * 4;
        ctx.fillStyle = T.ink;
        ctx.beginPath();
        ctx.arc(b.x + 3, b.y + 4, r + 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = T.bumperRing;
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(b.x, b.y, r + 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = b.flash > 0.4 ? '#ffffff' : T.bumper;
        ctx.beginPath();
        ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.beginPath();
        ctx.arc(b.x - r * 0.35, b.y - r * 0.35, r * 0.22, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _renderSpinners(ctx) {
      for (const s of this.spinners) {
        ctx.save();
        ctx.translate(s.cx, s.cy);
        ctx.rotate(s.angle);
        ctx.fillStyle = T.spinner;
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = 3;
        for (let k = 0; k < 2; k++) {
          roundRect(ctx, -s.len / 2 - s.r, -s.r, s.len + s.r * 2, s.r * 2, s.r);
          ctx.fill();
          ctx.stroke();
          ctx.rotate(Math.PI / 2);
        }
        ctx.restore();
        ctx.fillStyle = T.awningA;
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(s.cx, s.cy, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    _renderSlider(ctx) {
      const s = this.slider;
      ctx.strokeStyle = 'rgba(255,255,255,0.3)';
      ctx.lineWidth = 3;
      ctx.setLineDash([2, 10]);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(this.W / 2 - s.amp - s.len / 2, s.y);
      ctx.lineTo(this.W / 2 + s.amp + s.len / 2, s.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = T.slider;
      ctx.strokeStyle = T.ink;
      ctx.lineWidth = 3;
      roundRect(ctx, s.x - s.len / 2 - s.r, s.y - s.r, s.len + s.r * 2, s.r * 2, s.r);
      ctx.fill();
      ctx.stroke();
    }

    _renderPegs(ctx) {
      ctx.strokeStyle = T.ink;
      ctx.lineWidth = 2;
      for (const p of this.pegs) {
        ctx.fillStyle = p.flash > 0.2 ? T.pegHit : T.peg;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r + p.flash * 1.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    _renderTraps(ctx) {
      for (const m of this.miniBumpers) {
        const r = m.r + m.flash * 3;
        ctx.fillStyle = m.flash > 0.4 ? '#ffffff' : T.mini;
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = 3;
        // estrella de 8 puntas
        ctx.beginPath();
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2 + this.t * 0.8;
          const rr = i % 2 ? r * 0.7 : r * 1.15;
          ctx.lineTo(m.x + Math.cos(a) * rr, m.y + Math.sin(a) * rr);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.lineCap = 'round';
      for (const d of this.deflectors) {
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = d.r * 2 + 5;
        ctx.beginPath();
        ctx.moveTo(d.ax, d.ay);
        ctx.lineTo(d.bx, d.by);
        ctx.stroke();
        ctx.strokeStyle = d.flash > 0.3 ? T.pegHit : T.deflector;
        ctx.lineWidth = d.r * 2 - 1;
        ctx.stroke();
      }
    }

    _renderBalls(ctx) {
      for (const b of this.balls) {
        for (let i = 0; i < b.trail.length; i++) {
          const t = b.trail[i];
          const a = (i + 1) / b.trail.length;
          ctx.fillStyle = hexA(b.color, 0.28 * a);
          ctx.beginPath();
          ctx.arc(t.x, t.y, b.r * (0.4 + 0.5 * a), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = b.color;
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.beginPath();
        ctx.arc(b.x - b.r * 0.35, b.y - b.r * 0.35, b.r * 0.28, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.font = `700 13px ${T.font}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const b of this.balls) {
        if (!b.label) continue;
        const text = fitText(ctx, b.label, 130);
        const tw = ctx.measureText(text).width + 16;
        const lx = clamp(b.x, tw / 2 + 4, this.W - tw / 2 - 4);
        const ly = b.y - b.r - 16;
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = T.ink;
        ctx.lineWidth = 2.5;
        roundRect(ctx, lx - tw / 2, ly - 11, tw, 22, 11);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = T.ink;
        ctx.fillText(text, lx, ly + 0.5);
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
  }

  /* ---------------------------------------------------------------- utils */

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
