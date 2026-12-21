// App Navigate Core Junior: navigazione verso la destinazione (waypoint, MOB o rotta seguita).
// Nel Linux la calcola il core (route.*); qui la calcola il telefono dai dati del nodo
// (/api/userdata: dest, route, leg) e dalla posizione, con le stesse voci del bus. Arrivati a
// meno di 0,05 NM da un waypoint della rotta si passa al successivo, come la web app del nodo.

import * as store from './store.js';
import * as userdata from './userdata.js';

const D2R = Math.PI / 180;
const M_NM = 1852;
const ARRIVAL_M = 0.05 * M_NM;
const R = 6371000;

function distBrg(a, b) {
  const p1 = a.lat * D2R, p2 = b.lat * D2R, dl = (b.lon - a.lon) * D2R;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const d = 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  const brg = (Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) + 2 * Math.PI) % (2 * Math.PI);
  return { d, brg };
}

export function startAppNav() {
  let advancing = false;
  const tick = () => {
    const ud = userdata.get();
    const p = store.get('nav.position');
    const v = { 'route.active': null, 'route.nextWp': null, 'route.dtw': null, 'route.btw': null, 'route.xte': null, 'route.eta': null };
    if (ud && ud.dest != null) {
      const byId = new Map(ud.wps.map((w) => [w.id, w]));
      const dest = byId.get(ud.dest);
      const route = ud.route != null ? ud.routes.find((r) => r.id === ud.route) : null;
      const pts = route ? route.wps.map((id) => byId.get(id)).filter(Boolean) : null;
      if (dest) {
        const idx = pts ? pts.findIndex((w) => w.id === dest.id) : 0;
        if (pts) v['route.active'] = { name: route.name, waypoints: pts.map((w) => ({ name: w.name, lat: w.lat, lon: w.lon })) };
        v['route.nextWp'] = { index: Math.max(0, idx), name: dest.name, lat: dest.lat, lon: dest.lon };
        if (p && Number.isFinite(p.lat)) {
          const { d, brg } = distBrg(p, dest);
          v['route.dtw'] = d;
          v['route.btw'] = brg;
          const sog = store.get('nav.sog');
          if (Number.isFinite(sog) && sog > 0.25) v['route.eta'] = Date.now() + (d / sog) * 1000;
          // Scarto laterale dalla tratta (solo in rotta, dal waypoint precedente): > 0 = a dritta.
          if (pts && idx > 0) {
            const prev = pts[idx - 1];
            const a = distBrg(prev, p), leg = distBrg(prev, dest);
            v['route.xte'] = R * Math.asin(Math.sin(a.d / R) * Math.sin(a.brg - leg.brg));
          }
          // Arrivo a un waypoint della rotta: si passa al successivo.
          if (pts && idx >= 0 && idx < pts.length - 1 && d < ARRIVAL_M && !advancing) {
            advancing = true;
            userdata.edit((u) => {
              if (u.dest !== dest.id || u.route !== route.id) return false;
              u.dest = pts[idx + 1].id; u.leg = idx + 1;
            }).finally(() => { advancing = false; });
          }
        }
      }
    }
    store.apply({ type: 'delta', ts: Date.now(), values: v });
  };
  userdata.start();
  userdata.onChange(tick);
  setInterval(tick, 1000);
}
