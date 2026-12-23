// Modalità dimostrativa dell'app: un nodo finto dentro il telefono, per provare l'app senza
// hardware (anche per i revisori di Google Play). Si accende da Impostazioni → Modalità
// dimostrativa (localStorage nc.demoNode = 1); app-bridge.js manda allora qui le richieste
// /api/… invece che al nodo. Scena: Golfo di Napoli, la nostra barca va da Procida verso
// Capri; quattro barche LoRa, una in rotta di collisione, e un traghetto AIS. La scena
// ricomincia ogni 12 minuti. Carta: quella online (sulla SD del nodo finto non c'è nulla).
// Va caricato come script normale prima di app-bridge.js.
(function () {
  let on = false;
  try { on = localStorage.getItem('nc.demoNode') === '1'; } catch { /* storage non disponibile */ }
  if (!on) return;
  let en = false;
  try { en = localStorage.getItem('nc.lang') === 'en'; } catch { /* niente */ }

  const NM = 1852, KN = NM / 3600, R = 6371000, D2R = Math.PI / 180;
  const CYCLE = 12 * 60;                        // secondi
  const START = { lat: 40.672, lon: 14.158 };   // al largo di Procida
  const OWN = { cog: 148, sog: 6.1 };
  const t0 = Date.now() / 1000;
  const T = () => (Date.now() / 1000 - t0) % CYCLE;

  // Spostamento piano (va bene per poche miglia).
  const move = (p, cogDeg, metres) => ({
    lat: p.lat + (metres * Math.cos(cogDeg * D2R)) / R / D2R,
    lon: p.lon + (metres * Math.sin(cogDeg * D2R)) / (R * Math.cos(p.lat * D2R)) / D2R,
  });
  const xy = (p, ref) => ({ x: (p.lon - ref.lon) * D2R * R * Math.cos(ref.lat * D2R), y: (p.lat - ref.lat) * D2R * R });

  // Libeccio: arriva a 0,05 miglia da noi dopo 7 minuti dall'inizio della scena.
  const meet = move(move(START, OWN.cog, OWN.sog * KN * 420), OWN.cog + 90, 0.05 * NM);
  const boats = [
    { id: 'A1B2C3D4', name: 'Libeccio', cog: 292, sog: 5.4, p0: move(meet, 292, -5.4 * KN * 420), rssi: -88 },
    { id: '0F12AB77', name: 'Maestrale', cog: 120, sog: 4.2, p0: { lat: 40.705, lon: 14.118 }, rssi: -97 },
    { id: '5C6D7E8F', name: 'Gabbiano', cog: 40, sog: 3.1, p0: { lat: 40.640, lon: 14.105 }, rssi: -101 },
    { id: '99AA11CC', name: 'Aurora', cog: 210, sog: 6.8, p0: { lat: 40.735, lon: 14.245 }, rssi: -108, relayed: true },
  ];
  const ship = { mmsi: 247123456, name: 'TRAGHETTO PARTENOPE', cog: 250, sog: 14.5, p0: { lat: 40.72, lon: 14.30 }, cls: 'A', len: 88, beam: 15, shipType: 60 };

  // CPA e TCPA (miglia, secondi) tra noi e un'altra barca.
  function cpa(own, o) {
    const a = xy(o.pos, own.pos);
    const vo = { x: own.sog * KN * Math.sin(own.cog * D2R), y: own.sog * KN * Math.cos(own.cog * D2R) };
    const vt = { x: o.sog * KN * Math.sin(o.cog * D2R), y: o.sog * KN * Math.cos(o.cog * D2R) };
    const dv = { x: vt.x - vo.x, y: vt.y - vo.y };
    const v2 = dv.x * dv.x + dv.y * dv.y;
    const tc = v2 > 1e-6 ? -(a.x * dv.x + a.y * dv.y) / v2 : 0;
    const c = { x: a.x + dv.x * tc, y: a.y + dv.y * tc };
    return { cpa: Math.hypot(c.x, c.y) / NM, tcpa: tc, dist: Math.hypot(a.x, a.y) / NM };
  }

  const cfg = { name: 'Aria', type: 0, share: true, alarmRange: 6, alarmProfile: 1, alarmCpa: 0.1, alarmTcpa: 5, lang: en ? 1 : 0, tiles: 0, sound: true };
  const PROFILES = [[0.05, 2], [0.1, 5], [0.5, 10], [1, 20]];   // come in main.js
  const quiet = new Set();
  let mutedUntil = 0;
  let anchor = { on: 0, lat: 0, lon: 0, r: 30 };
  let user = {
    wps: [{ id: 1, name: 'Marina Grande', lat: 40.5585, lon: 14.2385 }, { id: 2, name: 'Punta Campanella', lat: 40.575, lon: 14.33 }, { id: 3, name: 'Sorrento', lat: 40.632, lon: 14.376 }],
    routes: [{ id: 1, name: 'Procida - Capri - Sorrento', wps: [1, 2, 3] }], dest: 1, route: 1, leg: 0, nextId: 4, nextRouteId: 2, rev: 1,
  };
  const now = () => Date.now() / 1000;
  const say = (it, e) => (en ? e : it);
  let stamp = 5;
  const msgs = [
    { all: true, peer: '0F12AB77', name: 'Maestrale', text: say('Buongiorno a tutti, qualcuno va a Capri oggi?', 'Morning all, anyone heading to Capri today?'), t: now() - 1500 },
    { all: true, mine: true, text: say('Noi! Partiti da Procida, arriviamo verso le 18', 'We are! Left Procida, should arrive around 6 pm'), t: now() - 1380, status: 3 },
    { all: true, peer: '99AA11CC', name: 'Aurora', text: say('Anche noi, ci vediamo a Marina Grande. Vento da est 12 nodi qui', 'Us too, see you at Marina Grande. Easterly 12 knots here'), t: now() - 900 },
    { all: true, peer: 'A1B2C3D4', name: 'Libeccio', text: say('Vi vedo a dritta, passo dietro di voi', 'I see you on my starboard, I will pass astern of you'), t: now() - 120, unread: true },
  ];
  const track = { id: 1, pts: [] };

  function scene() {
    const t = T();
    const own = { pos: move(START, OWN.cog, OWN.sog * KN * t), cog: OWN.cog + Math.sin(t / 20) * 2, sog: OWN.sog + Math.sin(t / 13) * 0.2 };
    const last = track.pts[track.pts.length - 1];
    if (!last || now() - last[2] >= 10) {
      if (last && t < 10) track.pts = [];
      track.pts.push([Math.round(own.pos.lat * 1e6), Math.round(own.pos.lon * 1e6), Math.round(now())]);
    }
    const [pc, pt] = cfg.alarmProfile === 4 ? [cfg.alarmCpa, cfg.alarmTcpa] : PROFILES[cfg.alarmProfile] || PROFILES[1];
    const inRange = (d) => !cfg.alarmRange || d <= cfg.alarmRange;
    const targets = boats.map((b) => {
      const o = { pos: move(b.p0, b.cog, b.sog * KN * t), cog: b.cog, sog: b.sog };
      const c = cpa(own, o);
      const alarm = c.tcpa > 0 && c.cpa < pc && c.tcpa < pt * 60 && inRange(c.dist);
      return { id: b.id, name: b.name, lat: o.pos.lat, lon: o.pos.lon, cog: b.cog, sog: b.sog, age: 3 + Math.round((t * 7 + b.rssi) % 9 + 9) % 9, rssi: b.rssi,
        cpaValid: c.tcpa > 0, cpa: c.cpa, tcpa: Math.round(c.tcpa), alarm: alarm && !quiet.has(b.id), relayed: !!b.relayed };
    });
    const sp = move(ship.p0, ship.cog, ship.sog * KN * t);
    const sc = cpa(own, { pos: sp, cog: ship.cog, sog: ship.sog });
    const ais = [{ mmsi: ship.mmsi, name: ship.name, lat: sp.lat, lon: sp.lon, cog: ship.cog, sog: ship.sog, hdg: ship.cog + 2, cls: ship.cls, len: ship.len, beam: ship.beam, shipType: ship.shipType,
      cpaValid: sc.tcpa > 0, cpa: sc.cpa, tcpa: Math.round(sc.tcpa), age: 3, muted: quiet.has(String(ship.mmsi)) }];
    const al = targets.find((x) => x.alarm);
    let anc = { on: 0, r: anchor.r };
    if (anchor.on) {
      const d = Math.hypot(xy(own.pos, anchor).x, xy(own.pos, anchor).y);
      anc = { on: 1, lat: anchor.lat, lon: anchor.lon, r: anchor.r, dist: Math.round(d), alarm: d > anchor.r, muted: now() < mutedUntil };
    }
    const tws = 11.2 + Math.sin(t / 9) * 0.8, twd = 85 + Math.sin(t / 31) * 4;
    const twa = ((twd - own.cog + 540) % 360) - 180;
    const vx = tws * Math.sin(twa * D2R), vy = tws * Math.cos(twa * D2R) + own.sog;
    const aws = Math.hypot(vx, vy), awa = (Math.atan2(vx, vy) / D2R + 360) % 360;
    const hh = new Date().toISOString().slice(11, 19);
    return {
      own: { fix: true, lat: own.pos.lat, lon: own.pos.lon, sog: own.sog, cog: own.cog, cogValid: true, sats: 11, hdop: 0.9, time: hh },
      targets, ais, alarm: !!al, alarmName: al ? al.name : '', quiet: [...quiet],
      lora: { ok: true, tx: 214 + Math.floor(t / 15), rx: 388 + Math.floor(t / 4), relay: 57 + Math.floor(t / 40), freq: 869.525 },
      battery: 3.95, att: { hdg: own.cog + 3, roll: -14 + Math.sin(t / 3) * 3, pitch: 2 + Math.sin(t / 2.3), acc: 3, src: 'espnow' },
      n2k: { ok: true, age: 0, rate: 40, depth: 23.4 + Math.sin(t / 17) * 6, stw: own.sog - 0.1, aws, awa, tws, twa: (twa + 360) % 360, twd, waterTemp: 19.5, airTemp: 24, pressure: 1016.2, battery: 12.71 },
      anchor: anc, msgStamp: stamp, demo: true,
    };
  }

  const ok = (o) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
  const form = (b) => Object.fromEntries(new URLSearchParams(typeof b === 'string' ? b : ''));
  const ownMsgStatus = () => {
    for (const m of msgs) if (m.mine && m.status < 4) { const age = now() - m.t; m.status = age > 6 ? 4 : age > 3 ? 3 : age > 1 ? 2 : 1; }
  };
  let replied = false;

  function handle(method, path, body) {
    const p = path.split('?')[0];
    const q = Object.fromEntries(new URLSearchParams(path.split('?')[1] || ''));
    if (p === '/api/state') return ok(scene());
    if (p === '/api/messages' && method === 'GET') {
      ownMsgStatus();
      return ok({ stamp, messages: msgs.map((m) => ({ all: !!m.all, peer: m.peer, name: m.name, text: m.text, age: Math.round(now() - m.t), mine: !!m.mine, status: m.status, unread: !!m.unread })) });
    }
    if (p === '/api/messages' && method === 'POST') {
      const f = form(body);
      const all = !f.to || f.to === '0';
      msgs.push({ all, peer: all ? undefined : f.to, name: f.name, text: f.text || '', mine: true, t: now(), status: 1 });
      stamp++;
      if (!replied) {   // una risposta, per far vedere come arriva un messaggio
        replied = true;
        setTimeout(() => {
          msgs.push({ all, peer: all ? '99AA11CC' : f.to, name: all ? 'Aurora' : f.name, text: say('Ricevuto 👍', 'Copy that 👍'), t: now(), unread: true });
          stamp++;
        }, 8000);
      }
      return ok({ ok: true });
    }
    if (p === '/api/messages/read') { const f = form(body); msgs.forEach((m) => { if (f.all ? m.all : m.peer === f.peer) m.unread = false; }); stamp++; return ok({ ok: true }); }
    if (p === '/api/userdata' && method === 'GET') return ok(user);
    if (p === '/api/userdata') { try { user = { ...JSON.parse(body), rev: user.rev + 1 }; } catch { return { status: 400, contentType: 'text/plain', body: 'bad json' }; } return ok({ ok: true, rev: user.rev }); }
    if (p === '/api/config' && method === 'GET') return ok(cfg);
    if (p === '/api/config') {
      for (const [k, v] of Object.entries(form(body))) cfg[k] = k === 'name' ? String(v).slice(0, 15) : k === 'share' || k === 'sound' ? v === '1' : Number(v);
      return ok({ ok: true });
    }
    if (p === '/api/quiet') { const f = form(body); if (f.on === '1') quiet.add(f.id); else quiet.delete(f.id); return ok({ ok: true }); }
    if (p === '/api/mute') return ok({ ok: true });
    if (p === '/api/anchor') {
      const f = form(body);
      if (f.mute) { mutedUntil = now() + 120; return ok({ ok: true }); }
      if (f.r) anchor.r = Number(f.r);
      if (f.on === '1') { const s = scene().own; anchor = { on: 1, lat: s.lat, lon: s.lon, r: anchor.r }; }
      if (f.on === '0') anchor.on = 0;
      return ok({ ok: true });
    }
    if (p === '/api/track') {
      const from = Number(q.from) || 0;
      return ok({ id: track.id, from, points: track.pts.slice(from) });
    }
    if (p === '/api/track/new') { track.id++; track.pts = []; return ok({ ok: true }); }
    return { status: 404, contentType: 'text/plain', body: 'demo' };
  }

  window.NavigateDemo = { handle };
})();
