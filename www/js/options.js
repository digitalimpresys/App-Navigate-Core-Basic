// Opzionali della barca nell'app Navigate Core Junior (Impostazioni → Opzionali), salvati su questo
// telefono: bussola (prua e sbandamento dal nodo), NMEA 2000 (menu Strumenti), AIS (menu AIS).
const KEY = 'nc.options';
const DEFAULTS = { compass: true, n2k: false, ais: false };
let opts = { ...DEFAULTS };
try { Object.assign(opts, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* niente di salvato */ }
const watchers = new Set();

export const option = (k) => !!opts[k];
export function setOption(k, on) {
  opts[k] = !!on;
  try { localStorage.setItem(KEY, JSON.stringify(opts)); } catch { /* vale solo per questa pagina */ }
  for (const cb of watchers) cb(opts);
}
/** Chiama cb(opzioni) subito e a ogni cambio. */
export function watchOptions(cb) { watchers.add(cb); cb(opts); }
