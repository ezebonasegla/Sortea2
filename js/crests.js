/*
 * Sortea2 — Escudos de equipos.
 * No son los escudos oficiales (marcas registradas): son escudos propios con los
 * colores tradicionales de cada club y sus siglas. Para equipos desconocidos se
 * genera uno a partir del nombre.
 */
(function (global) {
  'use strict';

  // pattern: solid | stripes (verticales) | hoops (horizontales) | halves | sash | band
  const KNOWN = [
    [/wolverhampton|wolves/i, { abbr: 'WOL', c1: '#FDB913', c2: '#231F20', pattern: 'band' }],
    [/west\s*ham/i, { abbr: 'WHU', c1: '#7A263A', c2: '#1BB1E7', pattern: 'halves' }],
    [/burnley/i, { abbr: 'BUR', c1: '#6C1D45', c2: '#99D6EA', pattern: 'halves' }],
    [/southampton/i, { abbr: 'SOU', c1: '#D71920', c2: '#FFFFFF', pattern: 'stripes' }],
    [/middlesbr?o?ugh|boro/i, { abbr: 'MID', c1: '#E11B22', c2: '#FFFFFF', pattern: 'band' }],
    [/sheffield\s*united|sheffield utd/i, { abbr: 'SHU', c1: '#EE2737', c2: '#FFFFFF', pattern: 'stripes', c3: '#1B1B1B' }],
    [/watford/i, { abbr: 'WAT', c1: '#FBEE23', c2: '#11210C', pattern: 'band', c3: '#ED2127' }],
    [/norwich/i, { abbr: 'NOR', c1: '#FFF200', c2: '#00A650', pattern: 'sash' }],
    [/derby/i, { abbr: 'DER', c1: '#FFFFFF', c2: '#1B1B1B', pattern: 'band' }],
    [/birmingham/i, { abbr: 'BIR', c1: '#1B3C8B', c2: '#FFFFFF', pattern: 'band' }],
    [/stoke/i, { abbr: 'STK', c1: '#E03A3E', c2: '#FFFFFF', pattern: 'stripes' }],
    [/swansea/i, { abbr: 'SWA', c1: '#FFFFFF', c2: '#1B1B1B', pattern: 'sash' }],
    [/millwall/i, { abbr: 'MIL', c1: '#001D5E', c2: '#FFFFFF', pattern: 'band' }],
    [/wrexham/i, { abbr: 'WRE', c1: '#D71920', c2: '#FFFFFF', pattern: 'halves' }],
    [/bristol\s*city/i, { abbr: 'BRC', c1: '#E21A23', c2: '#FFFFFF', pattern: 'sash' }],
    [/west\s*brom/i, { abbr: 'WBA', c1: '#122F67', c2: '#FFFFFF', pattern: 'stripes' }],
    [/queens\s*park|qpr/i, { abbr: 'QPR', c1: '#1D5BA4', c2: '#FFFFFF', pattern: 'hoops' }],
    [/blackburn/i, { abbr: 'BLB', c1: '#009EE0', c2: '#FFFFFF', pattern: 'halves' }],
    [/charlton/i, { abbr: 'CHA', c1: '#D4021D', c2: '#FFFFFF', pattern: 'band' }],
    [/preston/i, { abbr: 'PNE', c1: '#FFFFFF', c2: '#0A2240', pattern: 'band' }],
    [/portsmouth|pompey/i, { abbr: 'POR', c1: '#001489', c2: '#FFFFFF', pattern: 'sash' }],
    [/bolton/i, { abbr: 'BOL', c1: '#FFFFFF', c2: '#263C7E', pattern: 'hoops' }],
    [/cardiff/i, { abbr: 'CAR', c1: '#0070B5', c2: '#FFFFFF', pattern: 'band' }],
    [/lincoln/i, { abbr: 'LIN', c1: '#E2231A', c2: '#FFFFFF', pattern: 'stripes', c3: '#1B1B1B' }],
  ];

  const PALETTES = [
    ['#E63946', '#FFFFFF'], ['#1D3557', '#F1FAEE'], ['#2A9D8F', '#FFFFFF'], ['#F4A261', '#264653'],
    ['#6A4C93', '#FFCA3A'], ['#FFCA3A', '#1B1B1B'], ['#0B6E4F', '#FFFFFF'], ['#C1121F', '#003049'],
    ['#3A86FF', '#FFFFFF'], ['#8D0801', '#F4D58D'], ['#FFFFFF', '#E63946'], ['#118AB2', '#FFD166'],
  ];
  const PATTERNS = ['solid', 'stripes', 'hoops', 'halves', 'sash', 'band'];

  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    return h >>> 0;
  }

  function abbrOf(name) {
    const clean = name.replace(/\(.*?\)/g, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
    const words = clean.split(/\s+/).filter((w) => w.length > 1 && !/^(fc|cf|club|de|del|la|el|the|city|united|athletic)$/i.test(w));
    const base = words.length ? words : clean.split(/\s+/);
    if (base.length >= 3) return (base[0][0] + base[1][0] + base[2][0]).toUpperCase();
    if (base.length === 2) return (base[0].slice(0, 2) + base[1][0]).toUpperCase();
    return (base[0] || '?').slice(0, 3).toUpperCase();
  }

  // Escudos oficiales descargados (assets/crests/<SIGLA>.svg|png). Si falta alguno,
  // se usa el escudo dibujado con los colores del club.
  const api = {};
  const OFFICIAL = global.SORTEA2_CRESTS || {};
  const images = {};
  function imageFor(crest) {
    const src = crest && crest.img;
    if (!src || typeof Image === 'undefined') return null;
    if (!images[src]) {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => { if (api.onImage) api.onImage(); };
      img.src = src;
      images[src] = img;
    }
    const img = images[src];
    return img.complete && img.naturalWidth ? img : null;
  }

  // escudos subidos a mano (nombre del equipo → imagen), tienen prioridad
  const CUSTOM = {};
  const keyOf = (name) => String(name || '').replace(/\(.*?\)/g, '').trim().toLowerCase();
  api.setCustom = (name, src) => {
    if (src) CUSTOM[keyOf(name)] = src;
    else delete CUSTOM[keyOf(name)];
    if (api.onImage) api.onImage();
  };

  /** Escudo para un nombre de equipo: { abbr, c1, c2, c3?, pattern, img? }. */
  function crestFor(name) {
    const n = String(name || '');
    let crest = null;
    for (const [re, c] of KNOWN) {
      if (re.test(n)) {
        crest = { ...c, img: OFFICIAL[c.abbr] || null };
        break;
      }
    }
    if (!crest) {
      const h = hash(n.toLowerCase());
      const [c1, c2] = PALETTES[h % PALETTES.length];
      crest = { abbr: abbrOf(n), c1, c2, pattern: PATTERNS[(h >>> 8) % PATTERNS.length], img: null };
    }
    const custom = CUSTOM[keyOf(n)];
    if (custom) crest.img = custom;
    imageFor(crest); // precarga
    return crest;
  }

  /** Contorno del escudo (coordenadas 0..100 x 0..120). */
  const SHIELD = 'M6 6 H94 V52 C94 86 70 104 50 116 C30 104 6 86 6 52 Z';

  function patternSVG(c, id) {
    const a = c.c1;
    const b = c.c2;
    switch (c.pattern) {
      case 'stripes':
        return `<rect width="100" height="120" fill="${a}"/>` + [18, 42, 66].map((x) => `<rect x="${x}" width="14" height="120" fill="${b}"/>`).join('');
      case 'hoops':
        return `<rect width="100" height="120" fill="${a}"/>` + [24, 52, 80].map((y) => `<rect y="${y}" width="100" height="14" fill="${b}"/>`).join('');
      case 'halves':
        return `<rect width="50" height="120" fill="${a}"/><rect x="50" width="50" height="120" fill="${b}"/>`;
      case 'sash':
        return `<rect width="100" height="120" fill="${a}"/><polygon points="0,30 30,0 100,90 100,120 80,120 0,46" fill="${b}"/>`;
      case 'band':
        return `<rect width="100" height="120" fill="${a}"/><rect y="0" width="100" height="30" fill="${b}"/>`;
      default:
        return `<rect width="100" height="120" fill="${a}"/>`;
    }
  }

  function textColor(c) {
    // contraste sobre el color de fondo del centro del escudo
    const bg = c.pattern === 'halves' ? c.c1 : c.c1;
    const n = parseInt(bg.slice(1), 16);
    const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    return lum > 0.6 ? '#111111' : '#FFFFFF';
  }

  let seq = 0;
  /** Escudo para la interfaz: imagen oficial si hay, si no el dibujado. */
  function crestSVG(crest, size = 28) {
    const drawn = drawnSVG(crest, size);
    if (!crest.img) return drawn;
    const h = Math.round(size * 1.2);
    return `<span class="crest crest-img" style="width:${size}px;height:${h}px">` +
      `<img src="${crest.img}" alt="" style="width:100%;height:100%;object-fit:contain" onerror="this.parentNode.outerHTML=this.parentNode.dataset.fb" />` +
      `</span>`.replace('<span class="crest crest-img"', `<span class="crest crest-img" data-fb="${drawn.replace(/"/g, '&quot;')}"`);
  }

  function drawnSVG(crest, size = 28) {
    const id = 'cr' + ++seq;
    const fg = textColor(crest);
    const stroke = fg === '#FFFFFF' ? '#FFFFFF' : '#111111';
    return `<svg class="crest" viewBox="0 0 100 120" width="${size}" height="${Math.round(size * 1.2)}" style="width:${size}px;height:${Math.round(size * 1.2)}px" aria-hidden="true">` +
      `<defs><clipPath id="${id}"><path d="${SHIELD}"/></clipPath></defs>` +
      `<g clip-path="url(#${id})">${patternSVG(crest, id)}` +
      `<rect x="16" y="44" width="68" height="34" rx="6" fill="rgba(0,0,0,.55)"/></g>` +
      `<path d="${SHIELD}" fill="none" stroke="#0d1f14" stroke-width="7"/>` +
      `<path d="${SHIELD}" fill="none" stroke="${crest.c3 || stroke}" stroke-opacity=".55" stroke-width="2.5" transform="translate(50 60) scale(.86) translate(-50 -60)"/>` +
      `<text x="50" y="70" text-anchor="middle" font-family="'Barlow Condensed',Impact,sans-serif" font-weight="900" font-size="30" fill="#fff">${crest.abbr}</text>` +
      `</svg>`;
  }

  /** Dibuja el escudo en un canvas, centrado en (x, y) con ancho w. */
  function drawCrest(ctx, crest, x, y, w) {
    const img = imageFor(crest);
    if (img) {
      // imagen oficial, ajustada a la caja w × 1.2w sin deformar
      const bw = w;
      const bh = w * 1.2;
      const k = Math.min(bw / img.naturalWidth, bh / img.naturalHeight);
      const dw = img.naturalWidth * k * 0.84;
      const dh = img.naturalHeight * k * 0.84;
      // placa clara de fondo para que se lean los escudos oscuros sobre la red
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.strokeStyle = '#0d1f14';
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x - bw / 2, y - bh / 2, bw, bh, bw * 0.22);
      else ctx.rect(x - bw / 2, y - bh / 2, bw, bh);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      ctx.drawImage(img, x - dw / 2, y - dh / 2, dw, dh);
      return;
    }
    const s = w / 100;
    ctx.save();
    ctx.translate(x - w / 2, y - w * 0.6);
    ctx.scale(s, s);
    const path = new Path2D(SHIELD);
    ctx.save();
    ctx.clip(path);
    const a = crest.c1;
    const b = crest.c2;
    ctx.fillStyle = a;
    ctx.fillRect(0, 0, 100, 120);
    ctx.fillStyle = b;
    switch (crest.pattern) {
      case 'stripes': [18, 42, 66].forEach((px) => ctx.fillRect(px, 0, 14, 120)); break;
      case 'hoops': [24, 52, 80].forEach((py) => ctx.fillRect(0, py, 100, 14)); break;
      case 'halves': ctx.fillRect(50, 0, 50, 120); break;
      case 'sash':
        ctx.beginPath();
        ctx.moveTo(0, 30); ctx.lineTo(30, 0); ctx.lineTo(100, 90); ctx.lineTo(100, 120); ctx.lineTo(80, 120); ctx.lineTo(0, 46);
        ctx.closePath(); ctx.fill();
        break;
      case 'band': ctx.fillRect(0, 0, 100, 30); break;
      default: break;
    }
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(16, 44, 68, 34, 6);
    else ctx.rect(16, 44, 68, 34);
    ctx.fill();
    ctx.restore();
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#0d1f14';
    ctx.stroke(path);
    ctx.fillStyle = '#fff';
    ctx.font = `900 30px 'Barlow Condensed', Impact, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(crest.abbr, 50, 71);
    ctx.restore();
  }

  Object.assign(api, { crestFor, crestSVG, drawCrest });
  global.Sortea2Crests = api;
})(typeof window !== 'undefined' ? window : globalThis);
