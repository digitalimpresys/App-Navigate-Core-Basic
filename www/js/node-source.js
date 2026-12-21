// Sorgente dati dell'app Android: il nodo Heltec con il firmware Navigate Core Basic.
// Legge /api/state una volta al secondo e lo traduce nei valori del bus della plancia, gli stessi
// che manda il core Linux (unità SI: m/s, radianti). Le barche LoRa finiscono in ais.targets con
// src 'lora', come fa il core quando ha una Heltec collegata.

import { option } from './options.js';

const KN = 1 / 1.943844;
const D2R = Math.PI / 180;
const POLL_MS = 1000;

export function nodeValues(s) {
  const v = {};
  const o = s.own || {};
  v['sys.gnss.fix'] = o.fix ? '3D' : 'none';
  v['sys.gnss.sats'] = o.sats ?? 0;
  if (o.fix) {
    v['nav.position'] = { lat: o.lat, lon: o.lon };
    v['nav.sog'] = (o.sog ?? 0) * KN;
    if (o.cogValid) v['nav.cog'] = (o.cog ?? 0) * D2R;
  }
  // Bussola BNO08x (sul nodo o via ESP-NOW): prua e sbandamento.
  if (s.att && option('compass')) {
    v['nav.heading'] = s.att.hdg * D2R;
    v['nav.roll'] = s.att.roll * D2R;
    v['nav.pitch'] = s.att.pitch * D2R;
  }
  const quiet = new Set((Array.isArray(s.quiet) ? s.quiet : []).map((q) => String(q).toUpperCase()));
  v['ais.targets'] = (s.targets || []).filter((t) => !t.stale).map((t) => ({
    // Id del nodo LoRa come numero (il nodo lo scrive in esadecimale), come lo dà il core: chat e
    // tacitazione lo riconvertono in 8 cifre esadecimali.
    mmsi: parseInt(t.id, 16) >>> 0, name: t.name, lat: t.lat, lon: t.lon,
    cog: (t.cog ?? 0) * D2R, sog: (t.sog ?? 0) * KN,
    alarm: !!t.alarm, sim: !!t.sim, cpaValid: !!t.cpaValid, cpa: t.cpa, tcpa: t.tcpa,
    ageS: t.age, src: 'lora', lora: true, quiet: quiet.has(String(t.id).toUpperCase()),
    rssi: t.rssi, relayed: !!t.relayed,
  }));
  v['lora.alarm'] = s.alarm ? (s.alarmName || '') : null;
  if (typeof s.battery === 'number' && s.battery > 0) v['node.battery.voltage'] = s.battery;
  v['node.lora'] = s.lora || null;
  v['node.anchor'] = s.anchor || null;
  // Ancora: la controlla il nodo (anche con il telefono spento), qui come i valori anchor.* del core.
  const a = s.anchor;
  if (a && typeof a === 'object') {
    const down = !!a.on;
    v['anchor.state'] = down ? 'down' : 'up';
    v['anchor.position'] = down ? { lat: a.lat, lon: a.lon } : null;
    v['anchor.radius'] = a.r;
    v['anchor.distance'] = down ? a.dist : null;
    v['anchor.gps'] = down && a.gpsLost ? 'lost' : 'ok';
    v['alarm.anchor'] = down && (a.alarm || a.gpsLost)
      ? { reason: a.gpsLost ? 'gps' : 'out', distance: a.dist, radius: a.r, muted: !!a.muted }
      : null;
  }
  v['node.track'] = s.track || null;
  v['node.msgStamp'] = s.msgStamp ?? 0;
  return v;
}

/** onStatus riceve { kind: 'core', live, simulator, url } come per il core. */
export function startNodeSource(onMessage, onStatus) {
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/v1/stream`;
  let live = null, first = true, busy = false;
  const status = (l) => {
    if (l === live) return;
    live = l;
    onStatus({ kind: 'core', live, simulator: false, url, node: true });
  };
  status(false);
  async function poll() {
    if (busy) return;
    busy = true;
    try {
      const r = await fetch('/api/state', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
      if (!r.ok) throw new Error(r.status);
      const values = nodeValues(await r.json());
      onMessage({ type: first ? 'snapshot' : 'delta', ts: Date.now(), values });
      first = false;
      status(true);
    } catch {
      status(false);
    } finally {
      busy = false;
    }
  }
  poll();
  const id = setInterval(poll, POLL_MS);
  return () => clearInterval(id);
}
