/*
 * Sortea2 — Motor del tablero tipo pinball.
 * Física propia (sin dependencias): gravedad, rebotes contra pegs, bumpers,
 * molinetes giratorios, paredes y divisores de casillas.
 */
(function (global) {
  'use strict';

  const DT = 1 / 240;          // paso fijo de simulación
  const GRAVITY = 1500;        // px/s² en coordenadas lógicas
  const MAX_SPEED = 1300;
  const BOARD_H = 1000;
  const SLOT_H = 120;
  const BALL_R = 11;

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
      this.balls = [];
      this.spawnQueue = [];
      this.particles = [];
      this.slots = [];
      this.acc = 0;
      this.last = 0;
      this.ballSeq = 0;
      this.emptyMessage = '';
      this.setSlots([]);

      if (this.canvas) {
        this._resize = this._resize.bind(this);
        this._frame = this._frame.bind(this);
        if (global.ResizeObserver) {
          new ResizeObserver(this._resize).observe(this.canvas.parentElement);
        }
        global.addEventListener('resize', this._resize);
        this._resize();
        requestAnimationFrame(this._frame);
      }
    }

    /* ---------------------------------------------------------------- layout */

    setSlots(slots) {
      const prev = new Map(this.slots.map((s) => [s.id, s]));
      const n = Math.max(slots.length, 1);
      const W = Math.max(600, n * 40);
      const H = BOARD_H;
      this.W = W;
      this.H = H;
      this.floorY = H - 8;
      this.dividerTop = this.floorY - SLOT_H;
      this.slotW = W / n;

      this.slots = slots.map((s, i) => {
        const old = prev.get(s.id);
        return {
          id: s.id,
          label: s.label,
          index: i,
          x0: i * this.slotW,
          x1: (i + 1) * this.slotW,
          sealed: false,
          flash: old ? old.flash : 0,
          flashColor: old ? old.flashColor : '#fff',
          hits: 0,
        };
      });

      // Segmentos estáticos (cápsulas)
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

      // Bumpers
      const nb = Math.max(3, Math.round(W / 190));
      this.bumpers = [];
      for (let i = 0; i < nb; i++) {
        this.bumpers.push({
          x: (W * (i + 1)) / (nb + 1),
          y: i % 2 ? 300 : 235,
          r: 24,
          flash: 0,
        });
      }

      // Molinetes giratorios
      const ns = Math.max(2, Math.round(W / 300));
      this.spinners = [];
      for (let i = 0; i < ns; i++) {
        this.spinners.push({
          cx: (W * (i + 0.5)) / ns,
          cy: 395,
          len: 92,
          angle: rand() * Math.PI,
          omega: (i % 2 ? -1 : 1) * 2.3,
          r: 6,
        });
      }

      // Grilla de pegs escalonada
      this.pegs = [];
      const rowGap = 44;
      const colGap = 46;
      const top = 480;
      const bottom = this.dividerTop - 85; // zona de aproximación libre
      let row = 0;
      for (let y = top; y <= bottom; y += rowGap, row++) {
        const off = row % 2 ? colGap / 2 : 0;
        for (let x = off + colGap / 2; x < W - 8; x += colGap) {
          if (x < 34 || x > W - 34) continue; // sin huecos trampa contra la pared
          this.pegs.push({ x, y, r: 5, flash: 0 });
        }
      }

      this._resize();
    }

    sealSlot(id) {
      const s = this.slots.find((sl) => sl.id === id);
      if (!s) return;
      s.sealed = true;
      for (const b of this.balls) if (!b.landed && b.target === s) b.target = this._pickTarget();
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
      items.forEach((it, i) => {
        this.spawnQueue.push({ ...it, delay: i * gap });
      });
    }

    _spawn(it) {
      const r = BALL_R;
      const b = {
        uid: ++this.ballSeq,
        id: it.id,
        label: it.label,
        color: it.color,
        meta: it.meta,
        r,
        x: r + 2 + rand() * (this.W - 2 * r - 4),
        y: -r - 10,
        vx: (rand() - 0.5) * 120,
        vy: 40 + rand() * 60,
        still: 0,
        age: 0,
        landed: false,
        trail: [],
        target: this._pickTarget(),
      };
      this.balls.push(b);
    }

    /** Casilla destino elegida de forma uniforme entre las abiertas (sorteo justo). */
    _pickTarget() {
      const open = this.slots.filter((s) => !s.sealed && !this.balls.some((b) => !b.landed && b.target === s && this.exclusive));
      const pool = open.length ? open : this.slots.filter((s) => !s.sealed);
      if (!pool.length) return null;
      return pool[Math.floor(rand() * pool.length)];
    }

    /* --------------------------------------------------------------- physics */

    step(dt) {
      // spawns
      for (let i = this.spawnQueue.length - 1; i >= 0; i--) {
        const q = this.spawnQueue[i];
        q.delay -= dt;
        if (q.delay <= 0) {
          this.spawnQueue.splice(i, 1);
          this._spawn(q);
        }
      }

      for (const s of this.spinners) s.angle += s.omega * dt;

      for (const b of this.balls) {
        b.age += dt;
        b.vy += GRAVITY * dt;
        if (!b.landed && b.target && b.y > 140) {
          // guía hacia la casilla sorteada: se percibe como rebotes naturales
          const tx = (b.target.x0 + b.target.x1) / 2;
          const dx = tx - b.x;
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

        if (!b.landed) {
          // anti-atascos
          const sp = Math.hypot(b.vx, b.vy);
          if (sp < 30) b.still += dt;
          else b.still = Math.max(0, b.still - dt);
          if (b.still > 1.1) {
            b.vx = (rand() < 0.5 ? -1 : 1) * (180 + rand() * 120);
            b.vy = -220;
            b.still = 0;
          }

          if (b.y > this.floorY - SLOT_H * 0.55 && this.slots.length) {
            const idx = clamp(Math.floor(b.x / this.slotW), 0, this.slots.length - 1);
            const slot = this.slots[idx];
            b.landed = true;
            b.slotId = slot.id;
            slot.hits++;
            slot.flash = 1;
            slot.flashColor = b.color;
            this._burst(b.x, b.y, b.color);
            this.onLand(b, slot);
            if (this.paused) return;
          }
        }
      }
    }

    _capsule(b, ax, ay, bx, by, r, e, mov) {
      const abx = bx - ax;
      const aby = by - ay;
      const len2 = abx * abx + aby * aby;
      let t = len2 ? ((b.x - ax) * abx + (b.y - ay) * aby) / len2 : 0;
      t = clamp(t, 0, 1);
      const qx = ax + abx * t;
      const qy = ay + aby * t;
      return this._circle(b, qx, qy, r, e, mov);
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
        ux = -mov.omega * (cy - mov.cy);
        uy = mov.omega * (cx - mov.cx);
      }
      const rvx = b.vx - ux;
      const rvy = b.vy - uy;
      const vn = rvx * nx + rvy * ny;
      if (vn < 0) {
        b.vx -= (1 + e) * vn * nx;
        b.vy -= (1 + e) * vn * ny;
        if (kick) {
          b.vx += nx * kick;
          b.vy += ny * kick;
        }
        // leve fricción tangencial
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

      // tapas de casillas selladas (no frena a la pelotita que ya cayó dentro)
      if (!b.landed) {
        for (const sl of this.slots) {
          if (sl.sealed) this._capsule(b, sl.x0 + 3, this.dividerTop, sl.x1 - 3, this.dividerTop, 3, 0.4);
        }
      }

      // pegs (solo los cercanos)
      if (b.y > 440 && b.y < this.dividerTop) {
        for (const p of this.pegs) {
          if (Math.abs(p.y - b.y) > 20 || Math.abs(p.x - b.x) > 20) continue;
          if (this._circle(b, p.x, p.y, p.r, 0.55)) {
            p.flash = 1;
            // al rozar un peg, la pelotita "elige" el lado que la acerca a su casilla
            if (b.target) {
              const dx = (b.target.x0 + b.target.x1) / 2 - b.x;
              if (Math.abs(dx) > this.slotW * 0.25 && Math.sign(b.vx) !== Math.sign(dx)) b.vx = -b.vx * 0.85;
            }
          }
        }
      }

      for (const bu of this.bumpers) {
        if (this._circle(b, bu.x, bu.y, bu.r, 0.7, null, 260)) bu.flash = 1;
      }

      for (const s of this.spinners) {
        const c = Math.cos(s.angle) * s.len * 0.5;
        const sn = Math.sin(s.angle) * s.len * 0.5;
        this._capsule(b, s.cx - c, s.cy - sn, s.cx + c, s.cy + sn, s.r, 0.6, s);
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

    _burst(x, y, color) {
      if (!this.ctx) return;
      for (let i = 0; i < 26; i++) {
        const a = rand() * Math.PI * 2;
        const s = 120 + rand() * 320;
        this.particles.push({
          x,
          y,
          vx: Math.cos(a) * s,
          vy: Math.sin(a) * s - 200,
          life: 0.7 + rand() * 0.5,
          max: 1.2,
          color,
        });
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
      const pad = 12;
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
          if (b.landed && b.trail.length) b.trail.shift();
          else if (!b.landed) {
            b.trail.push({ x: b.x, y: b.y });
            if (b.trail.length > 10) b.trail.shift();
          }
        }
      }
      this._decay(realDt);
      this.render();
      requestAnimationFrame(this._frame);
    }

    _decay(dt) {
      const k = dt * 3;
      for (const p of this.pegs) if (p.flash > 0) p.flash = Math.max(0, p.flash - k);
      for (const b of this.bumpers) if (b.flash > 0) b.flash = Math.max(0, b.flash - k * 1.3);
      for (const s of this.slots) if (s.flash > 0) s.flash = Math.max(0, s.flash - dt * 0.7);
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

      // fondo del tablero
      ctx.save();
      roundRect(ctx, 0, 0, W, H, 18);
      ctx.clip();
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#121a2e');
      bg.addColorStop(1, '#0b1020');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // patrón sutil
      ctx.fillStyle = 'rgba(148,163,209,0.045)';
      for (let y = 20; y < this.dividerTop; y += 32) {
        for (let x = 16; x < W; x += 32) ctx.fillRect(x, y, 1.5, 1.5);
      }

      // zona de lanzamiento
      const lg = ctx.createLinearGradient(0, 0, 0, 160);
      lg.addColorStop(0, 'rgba(124,140,255,0.16)');
      lg.addColorStop(1, 'rgba(124,140,255,0)');
      ctx.fillStyle = lg;
      ctx.fillRect(0, 0, W, 160);

      this._renderSlots(ctx);
      this._renderBumpers(ctx);
      this._renderSpinners(ctx);
      this._renderPegs(ctx);
      this._renderBalls(ctx);
      this._renderParticles(ctx);

      if (!this.slots.length || this.emptyMessage) {
        ctx.fillStyle = 'rgba(11,16,32,0.6)';
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#c7d0ea';
        ctx.font = '600 30px Inter, ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(this.emptyMessage || 'Agregá casillas (B) para armar el tablero', W / 2, H / 2);
      }
      ctx.restore();

      // borde
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(148,163,209,0.18)';
      roundRect(ctx, 1, 1, W - 2, H - 2, 18);
      ctx.stroke();
    }

    _renderSlots(ctx) {
      const top = this.dividerTop;
      const h = this.floorY - top;
      for (const sl of this.slots) {
        const w = sl.x1 - sl.x0;
        ctx.fillStyle = sl.index % 2 ? 'rgba(124,140,255,0.06)' : 'rgba(124,140,255,0.11)';
        if (sl.sealed) ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(sl.x0, top, w, h + 8);
        if (sl.flash > 0) {
          const g = ctx.createLinearGradient(0, top, 0, this.floorY);
          g.addColorStop(0, hexA(sl.flashColor, 0));
          g.addColorStop(1, hexA(sl.flashColor, 0.55 * sl.flash));
          ctx.fillStyle = g;
          ctx.fillRect(sl.x0, top, w, h + 8);
        }

        // etiqueta
        ctx.save();
        ctx.fillStyle = sl.sealed ? 'rgba(199,208,234,0.35)' : '#dbe2f7';
        ctx.textBaseline = 'middle';
        const cx = (sl.x0 + sl.x1) / 2;
        const label = sl.label;
        ctx.font = '600 15px Inter, ui-sans-serif, system-ui, sans-serif';
        if (w >= 74) {
          ctx.textAlign = 'center';
          ctx.fillText(fitText(ctx, label, w - 12), cx, top + h * 0.62);
          ctx.font = '600 11px Inter, ui-sans-serif, system-ui, sans-serif';
          ctx.fillStyle = 'rgba(199,208,234,0.45)';
          ctx.fillText(String(sl.index + 1), cx, top + 16);
        } else {
          ctx.translate(cx, this.floorY - 10);
          ctx.rotate(-Math.PI / 2);
          ctx.textAlign = 'left';
          ctx.fillText(fitText(ctx, label, h - 26), 0, 0);
        }
        ctx.restore();

        if (sl.sealed) {
          ctx.strokeStyle = '#f87171';
          ctx.lineWidth = 6;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(sl.x0 + 3, top);
          ctx.lineTo(sl.x1 - 3, top);
          ctx.stroke();
        }
      }

      ctx.strokeStyle = '#3a4a73';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      for (const d of this.dividers) {
        ctx.beginPath();
        ctx.moveTo(d.ax, d.ay);
        ctx.lineTo(d.bx, d.by);
        ctx.stroke();
      }
      ctx.fillStyle = '#8fa3d9';
      for (const d of this.dividers) {
        ctx.beginPath();
        ctx.arc(d.ax, d.ay, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _renderBumpers(ctx) {
      for (const b of this.bumpers) {
        ctx.save();
        if (b.flash > 0) {
          ctx.shadowColor = 'rgba(244,114,182,0.9)';
          ctx.shadowBlur = 30 * b.flash;
        }
        const g = ctx.createRadialGradient(b.x - 6, b.y - 8, 2, b.x, b.y, b.r);
        g.addColorStop(0, '#ffd1ea');
        g.addColorStop(0.4, '#f472b6');
        g.addColorStop(1, '#9d2463');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r + b.flash * 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        ctx.strokeStyle = `rgba(255,255,255,${0.25 + 0.6 * b.flash})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r + 7, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    _renderSpinners(ctx) {
      for (const s of this.spinners) {
        ctx.save();
        ctx.translate(s.cx, s.cy);
        ctx.rotate(s.angle);
        ctx.fillStyle = '#7c8cff';
        ctx.shadowColor = 'rgba(124,140,255,0.6)';
        ctx.shadowBlur = 12;
        roundRect(ctx, -s.len / 2 - s.r, -s.r, s.len + s.r * 2, s.r * 2, s.r);
        ctx.fill();
        ctx.restore();
        ctx.fillStyle = '#e0e6ff';
        ctx.beginPath();
        ctx.arc(s.cx, s.cy, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _renderPegs(ctx) {
      for (const p of this.pegs) {
        ctx.fillStyle = p.flash > 0 ? `rgba(${180 + 75 * p.flash},${200 + 55 * p.flash},255,1)` : '#6f82b8';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r + p.flash * 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _renderBalls(ctx) {
      for (const b of this.balls) {
        // estela
        for (let i = 0; i < b.trail.length; i++) {
          const t = b.trail[i];
          const a = (i + 1) / b.trail.length;
          ctx.fillStyle = hexA(b.color, 0.18 * a);
          ctx.beginPath();
          ctx.arc(t.x, t.y, b.r * (0.5 + 0.5 * a), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.save();
        ctx.shadowColor = hexA(b.color, 0.8);
        ctx.shadowBlur = 14;
        const g = ctx.createRadialGradient(b.x - b.r * 0.4, b.y - b.r * 0.4, 1, b.x, b.y, b.r);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.35, b.color);
        g.addColorStop(1, shade(b.color, -0.35));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      // etiquetas encima (en una segunda pasada para que no queden tapadas)
      ctx.font = '700 13px Inter, ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const b of this.balls) {
        if (!b.label) continue;
        const text = fitText(ctx, b.label, 130);
        const tw = ctx.measureText(text).width + 14;
        const lx = clamp(b.x, tw / 2 + 2, this.W - tw / 2 - 2);
        const ly = b.landed ? b.y - b.r - 14 : b.y - b.r - 14;
        ctx.fillStyle = 'rgba(10,14,28,0.85)';
        roundRect(ctx, lx - tw / 2, ly - 11, tw, 22, 11);
        ctx.fill();
        ctx.strokeStyle = hexA(b.color, 0.7);
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.fillText(text, lx, ly + 0.5);
      }
    }

    _renderParticles(ctx) {
      for (const p of this.particles) {
        ctx.fillStyle = hexA(p.color, clamp(p.life / 0.8, 0, 1));
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /* ---------------------------------------------------------------- utils */

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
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

  function parseHex(hex) {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function hexA(hex, a) {
    const [r, g, b] = parseHex(hex);
    return `rgba(${r},${g},${b},${a})`;
  }

  function shade(hex, amt) {
    const [r, g, b] = parseHex(hex).map((c) => clamp(Math.round(c + c * amt), 0, 255));
    return `rgb(${r},${g},${b})`;
  }

  Board.DT = DT;
  global.Sortea2Board = Board;
  if (typeof module !== 'undefined') module.exports = Board;
})(typeof window !== 'undefined' ? window : globalThis);
