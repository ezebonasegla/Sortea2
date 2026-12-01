/* Sortea2 — busca la puntería del cañón fuera del hilo principal (sin trabar la animación). */
/* global importScripts */
importScripts('board.js' + self.location.search); // misma versión que la página
const board = new self.Sortea2Board(null, {});
self.onmessage = (e) => {
  const { id, geo, job } = e.data;
  board._applyGeo(geo);
  const res = board._search(job, Infinity);
  self.postMessage({ id, cand: res.cand, tries: res.tries });
};
