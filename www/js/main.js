// Avvio dell'interfaccia: sceglie la sorgente dati, collega store, barca, carta e app.

import { LOCALE, lang, setLang, t, T, keep } from './i18n.js';
import * as store from './store.js';
import { fmt } from './units.js';
import { createBoat } from './boat.js';
import { createChart } from './chart.js';
import { startDataSource, fetchInfo } from './source.js';
import { createMap, setSimulated } from './map.js';
import { createRoutesView } from './routes.js';
import { initSafety } from './safety.js';
import { createAnchorView } from './anchor.js';
import { createBoatsView } from './boats.js';
import { createAisView } from './aisview.js';
import * as userdata from './userdata.js';
import { confirmBox, notice } from './dialogs.js';
import { initDemo } from './demo.js';
import { option, setOption, watchOptions } from './options.js';
import { startAppNav } from './appnav.js';
import { boatKind, setBoatKind, watchBoatKind } from './boatkind.js';
// Navigate Core Basic: niente luci di navigazione comandate, le vele restano alzate nel disegno.
const sailsUp = () => true;
import { createHeel, createHighway, createRadar, createPager } from './navviews.js';
import { createWind } from './windview.js';
import { getUp, setUp, nextUp, onUpChange, createDirTracker } from './orient.js';
const hms = (t) => new Date(t).toLocaleTimeString(LOCALE);

const $ = (s) => document.querySelector(s);
const g = store.get;

// ---------- Tema ----------
const THEMES = [['night', 'Notte'], ['day', 'Giorno'], ['red', 'Notte rossa']];
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  $('#theme-label').textContent = THEMES.find(([k]) => k === t)[1];
  document.querySelectorAll('#theme-seg button').forEach((b) => b.classList.toggle('on', b.dataset.theme === t));
  try { localStorage.setItem('nc.theme', t); } catch { /* storage non disponibile */ }
}
$('#theme-btn').addEventListener('click', () => {
  const i = THEMES.findIndex(([k]) => k === document.documentElement.dataset.theme);
  setTheme(THEMES[(i + 1) % THEMES.length][0]);
});
document.querySelectorAll('#theme-seg button').forEach((b) => b.addEventListener('click', () => setTheme(b.dataset.theme)));
document.querySelectorAll('#lang-seg button').forEach((b) => {
  b.classList.toggle('on', b.dataset.lang === lang);
  b.addEventListener('click', () => { if (b.dataset.lang !== lang) changeLang(b.dataset.lang); });
});
// Il cambio lingua ricarica la pagina: prima si controlla che non si perda niente (MOB in invio,
// core spento: la pagina non si riaprirebbe e sparirebbe il pulsante MOB).
let langBusy = false;
async function changeLang(l) {
  if (langBusy) return;
  langBusy = true;
  try {
    const why = safety?.reloadBlock?.();
    if (why) { notice(t('Lingua non cambiata'), t(why), 'dlg-alarm'); return; }
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 3000);
    let ok = false;
    try { ok = (await fetch(location.pathname, { cache: 'no-store', signal: ctl.signal })).ok; } catch { ok = false; }
    clearTimeout(timer);
    const again = safety?.reloadBlock?.();
    if (!ok || again) { notice(t('Lingua non cambiata'), t(again || 'Il core non risponde: ricaricando la pagina potresti perdere il pulsante MOB e gli allarmi. Riprova quando il core è collegato.'), 'dlg-alarm'); return; }
    setLang(l);
  } finally { langBusy = false; }
}
const params = new URLSearchParams(location.search);
let savedTheme = null;
try { savedTheme = localStorage.getItem('nc.theme'); } catch { /* ignorato */ }
setTheme(params.get('theme') || savedTheme || 'night');

initDemo();

// ---------- Dock / app ----------
let routesView = null, anchorView = null, boatsView = null, aisView = null;
function openApp(name) {
  document.querySelectorAll('.dock-btn').forEach((b) => b.classList.toggle('active', b.dataset.app === name));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.dataset.view === name));
  if (name === 'routes') routesView?.show();
  if (name === 'anchor') anchorView?.show();
  if (name === 'boats') boatsView?.show();
  if (name === 'ais') aisView?.show();
  if (name === 'nav') realMap?.redraw();
}
document.querySelectorAll('.dock-btn').forEach((b) => b.addEventListener('click', () => openApp(b.dataset.app)));

// Menu flottante a scomparsa: la linguetta lo apre, si richiude dopo la scelta o dopo 6 s.
{
  const dock = $('#dock'), handle = $('#dock-handle');
  let timer = null;
  const close = () => { clearTimeout(timer); dock.classList.remove('open'); };
  const arm = () => { clearTimeout(timer); timer = setTimeout(close, 6000); };
  const open = () => { dock.classList.add('open'); arm(); };
  handle.addEventListener('click', open);
  dock.addEventListener('pointerdown', arm);
  dock.addEventListener('scroll', arm, { passive: true });
  dock.querySelectorAll('.dock-btn').forEach((b) => b.addEventListener('click', () => setTimeout(close, 250)));
  document.addEventListener('pointerdown', (e) => { if (dock.classList.contains('open') && !dock.contains(e.target) && !handle.contains(e.target)) close(); }, true);
  // Un trascinamento verso l'alto dal bordo basso dello schermo apre il menu.
  let y0 = null;
  document.addEventListener('touchstart', (e) => { const t = e.touches[0]; y0 = t && t.clientY > innerHeight - 28 ? t.clientY : null; }, { passive: true });
  document.addEventListener('touchmove', (e) => { if (y0 !== null && y0 - e.touches[0].clientY > 30) { y0 = null; open(); } }, { passive: true });
  // La linguetta dice dove si è e porta il numero dei messaggi non letti.
  const label = () => {
    const act = document.querySelector('.dock-btn.active span');
    $('#dock-handle-l').textContent = act ? act.textContent : '';
    const n = [$('#boats-badge'), $('#ais-badge')].filter((x) => x && !x.hidden).reduce((a, x) => a + (+x.textContent || 0), 0);
    $('#dock-handle-badge').hidden = !n; $('#dock-handle-badge').textContent = n;
  };
  new MutationObserver(label).observe(dock, { subtree: true, attributes: true, childList: true, characterData: true });
  label();
  // Telefono: con piu' di 6 voci la barra in basso mostra solo il nome di quella aperta.
  const many = () => dock.classList.toggle('many', dock.querySelectorAll('.dock-btn:not([hidden])').length > 6);
  new MutationObserver(many).observe(dock, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  many();
  // Telefono: mentre si scrive la barra lascia il posto alla tastiera.
  const typing = (el) => el?.matches?.('textarea, input:not([type=checkbox]):not([type=radio]):not([type=range])');
  const app = $('.app');
  // Con un attimo di ritardo: spostando la pagina subito, il tocco in corso (Invia) finirebbe altrove.
  let typTimer = 0;
  const typed = () => { clearTimeout(typTimer); typTimer = setTimeout(() => {
    const on = !!typing(document.activeElement), was = app.classList.contains('typing');
    app.classList.toggle('typing', on);
    if (was && !on && innerWidth <= 540) scrollTo(0, 0);   // iPhone: la pagina resta spostata in su dopo la tastiera
  }, 200); };
  document.addEventListener('focusin', typed);
  document.addEventListener('focusout', typed);
}
if (params.get('app')) openApp(params.get('app'));

// ---------- LoRa e AIS nel dock: solo le fonti accese in Setup → Traffico ----------
async function trafficDock() {
  if (window.NAVIGATE_APP) return;   // nell'app LoRa c'è sempre, AIS e Strumenti seguono gli opzionali
  let tr = null;
  try { tr = (await (await fetch(`${coreBase}/api/v1/setup`, { cache: 'no-store', signal: AbortSignal.timeout(5000) })).json()).traffic || {}; } catch { return; }
  for (const [k, id] of [['lora', '#dock-lora'], ['ais', '#dock-ais']]) {
    const off = tr[k] === false;
    $(id).hidden = off;
    if (off && $(id).classList.contains('active')) openApp('nav');
  }
}
setInterval(() => { if (coreBase !== null && routesView) trafficDock(); }, 30000);

// ---------- Orologio ----------
const tick = () => { $('#sb-clock').textContent = new Date().toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }); };
tick(); setInterval(tick, 10000);

// ---------- Barca e carta ----------
const boat = createBoat($('#boat-stage'));
const heel = createHeel($('#heel'));
const highway = createHighway($('#lp-highway'));
const radar = createRadar($('#lp-radar'));
const wind = createWind($('#lp-wind'));
const pager = createPager($('#left-pager'), (i) => { $('.boat-panel').dataset.page = i; highway.setVisible(i === 1); radar.setVisible(i === 2); });
// Pagina Vento: solo barca a vela con gli strumenti NMEA 2000 (opzione nelle Impostazioni)
const showWindPage = () => {
  const on = option('n2k') && boatKind() === 'sail';
  $('#lp-wind-dot').hidden = !on;
  if (!on && pager.page === 3) pager.go(0);
};
watchOptions(showWindPage);
watchBoatKind(showWindPage);
const chart = createChart($('#chart'), {
  onFollowChange: (on) => $('#recenter').classList.toggle('on', on),
});
$('#recenter').classList.add('on');
// Con dati veri (niente simulatore) la plancia mostra la carta vera a tasselli; con il simulatore
// (o senza core) torna la carta disegnata con l'isola inventata, segnata come simulazione.
let realMap = null, realOn = false;
function useRealMap(on) {
  if (on && !realMap) realMap = createMap($('#real-map'), { onFollowChange: (f) => $('#recenter').classList.toggle('on', f) });
  if (on === realOn) return;
  realOn = on;
  $('#real-map').hidden = !on;
  $('#chart').hidden = on;
  $('#recenter').classList.add('on');
  if (on) realMap.recenter(); else chart.recenter();
}
$('#zoom-in').addEventListener('click', () => (realOn ? realMap.zoom(1) : chart.zoom(1.4)));
$('#zoom-out').addEventListener('click', () => (realOn ? realMap.zoom(-1) : chart.zoom(1 / 1.4)));
$('#recenter').addEventListener('click', () => (realOn ? realMap.recenter() : chart.recenter()));
// Nord in alto, prua in alto o rotta in alto: il tasto li fa girare tutti e tre. Vale per la
// carta vera e per il radar; si ricorda sullo schermo.
const UP_TXT = {
  north: { l: 'N', it: 'Nord in alto: tocca per la prua in alto', en: 'North up: tap for head up' },
  head: { l: 'Prua', le: 'HDG', it: 'Prua in alto: tocca per la rotta in alto', en: 'Head up: tap for course up' },
  course: { l: 'Rotta', le: 'COG', it: 'Rotta in alto: tocca per il nord in alto', en: 'Course up: tap for north up' },
};
function showUp() {
  const m = getUp(), u = UP_TXT[m];
  $('#map-up-l').textContent = lang === 'en' ? u.le || u.l : u.l; // corto: deve stare nel cerchio
  $('#map-up').classList.toggle('on', m !== 'north');
  $('#map-up').title = lang === 'en' ? u.en : u.it;
}
$('#map-up').addEventListener('click', () => setUp(nextUp(getUp())));
onUpChange(showUp);
showUp();
const radarDir = createDirTracker();
// Carta a tutto schermo e ritorno: la carta prende anche il posto della colonna di sinistra
// (barra di stato, allarmi e menu restano).
const ICON_FULL = '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', ICON_BACK = '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>';
// Telefono: gli strumenti (bussola, strada, radar, vento) a tutto schermo e ritorno.
$('#panel-full').addEventListener('click', () => {
  const full = $('.view-nav').classList.toggle('instr-full');
  $('#panel-full').classList.toggle('on', full);
  $('#panel-full').setAttribute('aria-label', full ? t('Torna alla carta') : t('Strumenti a tutto schermo'));
  $('#panel-full-ic').innerHTML = full ? ICON_BACK : ICON_FULL;
  if (!full) { realMap?.redraw(); chart.redraw?.(); }
});
$('#map-full').addEventListener('click', () => {
  const full = !$('.view-nav').classList.contains('map-full');
  $('.view-nav').classList.toggle('map-full', full);
  $('#map-full').classList.toggle('on', full);
  $('#map-full').title = full ? t('Torna alla plancia') : t('Carta a tutto schermo');
  $('#map-full-ic').innerHTML = full ? ICON_BACK : ICON_FULL;
  realMap?.redraw(); chart.redraw?.();
});

// ---------- Collegamento dati ----------
// Barche LoRa dal nodo: distanza in NM dalla nostra posizione, CPA del nodo.
const loraBoats = () => (g('ais.targets') || []).filter((b) => b.src === 'lora');
function nmTo(b) {
  const p = g('nav.position');
  if (!p || !Number.isFinite(b.lat)) return Infinity;
  const R = Math.PI / 180, dLat = (b.lat - p.lat) * 60, dLon = (b.lon - p.lon) * 60 * Math.cos(p.lat * R);
  return Math.hypot(dLat, dLon);
}
function nearestBoat() {
  let best = null;
  for (const b of loraBoats()) { const d = nmTo(b); if (d < Infinity && (!best || d < best.dist)) best = { ...b, dist: d }; }
  return best;
}
function worstCpa() {
  let best = null;
  for (const b of loraBoats()) if (b.cpaValid && Number.isFinite(b.cpa) && b.tcpa > 0 && (!best || b.cpa < best.cpa)) best = b;
  return best;
}
// Telefono: nel riquadro stretto stanno solo i messaggi mandati e ricevuti
const PHONE = matchMedia('(max-width: 540px), (min-width: 541px) and (max-width: 1000px) and (max-height: 500px)');
const bindings = {
  // Senza GPS: velocità e rotta della navigazione stimata, segnate con "≈".
  sog: () => (Number.isFinite(g('nav.sog')) ? fmt.knots(g('nav.sog')) : g('nav.dr')?.active ? `≈${fmt.knots(g('nav.dr').speed)}` : fmt.knots(undefined)),
  // Prua vera; se manca (giroscopio senza declinazione) quella magnetica, segnata con "M".
  hdg: () => (Number.isFinite(g('nav.heading')) ? fmt.bearing(g('nav.heading')) : Number.isFinite(g('nav.headingMagnetic')) ? `${fmt.bearing(g('nav.headingMagnetic'))} M` : '—'),
  cog: () => (Number.isFinite(g('nav.cog')) ? fmt.bearing(g('nav.cog')) : g('nav.dr')?.active ? `≈${fmt.bearing(g('nav.dr').course)}` : fmt.bearing(undefined)),
  loraCount: () => { const n = loraBoats().length; return g('node.lora') ? String(n) : '—'; },
  loraNearest: () => { const b = nearestBoat(); return b ? `${b.name || b.mmsi} · ${b.dist.toFixed(2)} NM` : t('nessuna in vista'); },
  cpa: () => { const b = worstCpa(); return b ? b.cpa.toFixed(2) : '—'; },
  tcpa: () => { const b = worstCpa(); return b ? `${b.name || b.mmsi} · ${Math.round(b.tcpa / 60)} min` : '—'; },
  loraState: () => { const l = g('node.lora'); return !l ? '—' : l.ok ? 'OK' : t('guasta'); },
  loraTraffic: () => { const l = g('node.lora'); return l ? (Number.isFinite(l.tx) ? `tx ${l.tx} · rx ${l.rx}${PHONE.matches ? '' : ` · rel ${l.relay ?? 0}`}` : '') : t('nodo non collegato'); },
  nodeBatt: () => { const v = g('node.battery.voltage'); return Number.isFinite(v) ? v.toFixed(2) : '—'; },
  nodeHost: () => window.NavigateNode?.host?.() || '192.168.4.1',
  battV: () => { const v = g('node.battery.voltage'); return Number.isFinite(v) ? `${v.toFixed(2)} V` : '—'; },
  // posizione stimata (GPS perso): segnata con "≈"
  lat: () => `${g('nav.position')?.est === true ? '≈ ' : ''}${fmt.lat(g('nav.position')?.lat)}`,
  lon: () => `${g('nav.position')?.est === true ? '≈ ' : ''}${fmt.lon(g('nav.position')?.lon)}`,
  wpName: () => g('route.nextWp')?.name ?? t('Nessuna rotta'),
  routeName: () => g('route.active')?.name ?? '',
  dtw: () => fmt.nm(g('route.dtw')),
  btw: () => fmt.bearing(g('route.btw')),
  eta: () => fmt.time(g('route.eta')),
  xte: () => fmt.xte(g('route.xte')),
  gnss: () => {
    // GPS perso: la posizione viene dalla navigazione stimata del core.
    const p = g('nav.position');
    if (p?.est === true) return `${t('POSIZIONE STIMATA')}${Number.isFinite(p.errM) ? ` ±${p.errM >= 1000 ? `${(p.errM / 1852).toFixed(1)} NM` : `${Math.round(p.errM)} m`}` : ''}`;
    // GSA dà 2D/3D; un GPS che manda solo RMC/GGA (es. Heltec V4) dà solo la qualità.
    const f = g('sys.gnss.fix') ?? (g('sys.gnss.quality') > 0 ? 'OK' : undefined);
    const sats = g('sys.gnss.sats');
    return f && f !== 'none' ? `GPS ${f}${sats !== undefined ? ` · ${sats} sat` : ''}` : f === 'none' ? 'GPS senza fix' : 'GPS —';
  },
};
const bound = [...document.querySelectorAll('[data-bind]')].map((el) => [el, bindings[el.dataset.bind]]);


// Sbandamento e beccheggio in gradi (rollio > 0 = sbandata a dritta, beccheggio > 0 = prua su).
const tilt = (rad, pos, neg) => {
  if (!Number.isFinite(rad)) return '—';
  const d = Math.round(rad * 180 / Math.PI);
  return d === 0 ? '0°' : `${Math.abs(d)}° ${d > 0 ? pos : neg}`;
};
// Nell'app il montaggio della bussola si verifica sul nodo: qui vale come verificato.
let imuMount = window.NAVIGATE_APP ? { verified: true } : null;
const imuCheck = () => (imuMount?.verified ? '' : ' · montaggio da verificare');
// Strumenti (opzionale NMEA 2000): i valori arrivano dal nodo quando il ponte ESP32-CAN li manda.
const INSTRUMENTS = [
  ['Profondità', 'metri', () => fmt.meters(g('nav.depth'))],
  ['Velocità sull\'acqua', 'nodi · STW', () => fmt.knots(g('nav.stw'))],
  ['Vento reale', 'nodi', () => fmt.knots(g('wind.tws'))],
  ['Direzione vento', 'da', () => fmt.bearing(g('wind.twd'))],
  ['Vento apparente', 'nodi', () => fmt.knots(g('wind.aws'))],
  ['Angolo apparente', 'D = dritta · S = sinistra', () => fmt.relShort(g('wind.awa'))],
  ['Temp. acqua', '°C', () => { const v = g('env.waterTemp'); return Number.isFinite(v) ? v.toFixed(1) : '—'; }],
  ['Temp. aria', '°C', () => { const v = g('env.airTemp'); return Number.isFinite(v) ? v.toFixed(1) : '—'; }],
  ['Pressione', 'hPa', () => { const v = g('env.pressure'); return Number.isFinite(v) ? (v / 100).toFixed(1) : '—'; }],
  ['Batteria servizi', 'volt', () => fmt.volts(g('elec.battery.house.voltage'))],
];
$('#inst-grid').innerHTML = INSTRUMENTS.map(([label, unit]) =>
  `<div class="inst"><div class="t-label">${label}</div><div class="big">—</div><div class="unit">${unit}</div></div>`).join('');
const instEls = [...document.querySelectorAll('#inst-grid .big')];

function render(msg) {
  instEls.forEach((el, i) => { el.textContent = INSTRUMENTS[i][2](); });
  for (const [el, fn] of bound) if (fn) el.textContent = fn();
  $('.map-panel').classList.toggle('has-route', !!g('route.nextWp'));


  const fix = g('sys.gnss.fix');
  const est = g('nav.position')?.est === true;
  $('#sb-gps').classList.toggle('ok', !est && (fix === '3D' || fix === '2D' || (fix === undefined && g('sys.gnss.quality') > 0)));
  $('#sb-gps').classList.toggle('est', est);

  $('#tile-cpa').classList.toggle('t-alarm', g('lora.alarm') != null);

  const hdgAny = g('nav.heading') ?? g('nav.headingMagnetic');
  boat.update({ heading: hdgAny, cog: g('nav.cog'), awa: g('wind.awa'), twa: g('wind.twa'), sog: g('nav.sog'), roll: g('nav.roll'), wp: { btw: g('route.btw'), name: g('route.nextWp')?.name } });
  wind.update({ awa: g('wind.awa'), aws: g('wind.aws'), twa: g('wind.twa'), tws: g('wind.tws'), twd: g('wind.twd'), stw: g('nav.stw') });
  heel.update(g('nav.roll'), imuMount?.verified === true ? '' : 'montaggio da verificare', imuMount?.verified === true);
  {
    // Direzione di riferimento per la strada: in prova di rotta la rotta simulata (la prua
    // del giroscopio è quella vera, ferma al tavolo); altrimenti la prua, poi il COG.
    const own = g('nav.position'), cog = g('nav.cog'), sog = g('nav.sog');
    const simOn = g('sim.route')?.active || own?.sim === true;
    let ref = null, label = '';
    if (simOn && Number.isFinite(cog)) { ref = cog; label = 'SIMULAZIONE · rotta simulata in alto'; }
    else if (Number.isFinite(g('nav.heading'))) ref = g('nav.heading');
    else if (Number.isFinite(g('nav.headingMagnetic'))) { ref = g('nav.headingMagnetic'); label = 'prua magnetica (senza declinazione)'; }
    else if (Number.isFinite(cog) && Number.isFinite(sog) && sog > 0.5 * 0.514444) { ref = cog; label = 'rotta (COG) in alto: manca la prua'; }
    const ok = own && Number.isFinite(own.lat);
    const targets = g('ais.targets') || [];
    // Il radar segue l'orientamento della carta (nord, prua o rotta in alto).
    {
      const m = getUp();
      const hasDir = ref !== null;
      let up = null, rlabel = label;
      if (m === 'north') { up = 0; rlabel = 'nord in alto'; }
      else if (m === 'course') {
        const moving = Number.isFinite(cog) && Number.isFinite(sog) && sog > 0.5 * 0.514444;
        if (simOn && Number.isFinite(cog)) up = cog;
        else if (moving || hasDir) up = radarDir.course({ heading: ref, cog, sog });
        rlabel = simOn ? label : moving ? 'rotta in alto' : 'rotta in alto (barca ferma: ultima rotta)';
      } else if (hasDir) { up = ref; rlabel = label || 'prua in alto'; }
      radar.update(ok && up !== null ? { own, hdg: up, boatDir: ref, label: rlabel, targets } : null);
    }
    // La strada va dove va la barca: in moto il COG, da ferma la stessa direzione del radar.
    const moving = Number.isFinite(cog) && Number.isFinite(sog) && sog > 0.5 * 0.514444;
    const road = simOn || !moving ? ref : cog;
    const roadLabel = simOn ? label : moving ? 'rotta (COG) in alto' : label || 'prua in alto (barca ferma)';
    // La barca 3D si inclina solo con il montaggio del giroscopio verificato; senza vento, vele al centro.
    const boatInfo = { sog, roll: imuMount?.verified === true ? g('nav.roll') : null, awa: g('wind.awa'), sailsUp: sailsUp() };
    const wp = { btw: g('route.btw'), name: g('route.nextWp')?.name };
    highway.update(ok && road !== null ? { own, hdg: road, label: roadLabel, targets, boat: boatInfo, wp } : { boat: boatInfo, none: true });
  }

  if (msg.values['sim.trackHistory']) chart.seedTrack(msg.values['sim.trackHistory']);
  const routeWps = g('route.active')?.waypoints;
  const next = g('route.nextWp');
  if (realOn) {
    const p = g('nav.position');
    const mob = g('alarm.mob');
    const wps = (routeWps || (next ? [next] : [])).map((w, i) => ({ id: i, name: w.name, lat: w.lat, lon: w.lon }));
    // I punti MOB si vedono sempre, anche se la destinazione è un'altra: ogni persona, e la
    // seconda posizione nota alla pressione (schermo o core) quando è diversa.
    const marks = [];
    for (const p of (mob && mob.persons) || []) {
      const tag = mob.persons.length > 1 ? ` · persona ${p.n}` : '';
      if (Number.isFinite(p.lat)) marks.push({ id: `mob-${p.id}`, name: `${p.name}${tag}`, lat: p.lat, lon: p.lon });
      if (Number.isFinite(p.altLat)) marks.push({ id: `mob-alt-${p.id}`, name: `${p.name}${tag} · ${t('altra posizione')} (${p.altSrc || '?'})`, lat: p.altLat, lon: p.altLon });
    }
    // Pressioni da decidere (o con una scelta in salvataggio): contano come persone possibili,
    // quindi sulla carta ci sono sempre.
    for (const o of (mob && mob.others) || []) {
      if (o.person !== 'pending') continue;
      if (Number.isFinite(o.lat)) marks.push({ id: `mob-${o.id}`, name: `MOB ${hms(o.t)} · da decidere`, lat: o.lat, lon: o.lon });
      if (Number.isFinite(o.altLat)) marks.push({ id: `mob-alt-${o.id}`, name: `MOB ${hms(o.t)} · ${t('altra posizione')} (${o.altSrc || '?'})`, lat: o.altLat, lon: o.altLon });
    }
    if (window.NAVIGATE_APP) for (const w of (userdata.get()?.wps || []).filter((x) => x.mob === true)) marks.push({ id: `mobw-${w.id}`, name: w.name, lat: w.lat, lon: w.lon });
    for (const m of marks) {
      const i = wps.findIndex((w) => w.lat === m.lat && w.lon === m.lon);
      if (i >= 0) wps[i].mob = true; else wps.push({ ...m, mob: true });
    }
    const an = g('anchor.position');
    realMap.update({
      own: p ? { lat: p.lat, lon: p.lon, est: p.est === true, errM: p.errM, heading: hdgAny, cog: g('nav.cog'), sog: g('nav.sog') } : null,
      targets: g('ais.targets') || [],
      wps, dest: next ? (routeWps ? next.index : 0) : null, route: routeWps || [],
      anchor: an ? { lat: an.lat, lon: an.lon, radius: g('anchor.radius') ?? 40, alarm: !!g('alarm.anchor') } : null,
    });
  } else {
    chart.update({
      position: g('nav.position'), cog: g('nav.cog'), sog: g('nav.sog'), heading: g('nav.heading'),
      aisTargets: g('ais.targets'), nextWpIndex: routeWps && next ? next.index : undefined, nextWpPos: next,
    });
  }

  setSimulated(g('sim.route')?.active || g('nav.position')?.sim === true ? 'sim' : baseSim);
}

store.onUpdate(render);

let coreBase = null;
// Stato del simulatore NMEA (dal core); la simulazione di rotta si aggiunge quando è accesa.
let baseSim = false;
// Scritta in alto: cambia anche quando sulla rete NMEA 2000 compare o sparisce un simulatore.
let coreChip = () => {};
setInterval(() => coreChip(), 2000);
startDataSource(store.apply, (st) => {
  const chip = $('#sb-source');
  if (st.kind === 'mock') {
    $('#set-source').textContent = 'Simulazione nel browser';
    return;
  }
  coreBase = st.url.replace(/^ws/, 'http').replace(/\/api\/v1\/stream.*$/, '');
  if (!imuMount && !st.node) loadImu();
  // simulator: true, false o null (non verificato: trattato come non reale e detto).
  const real = st.simulator === false;
  // La dimostrazione naviga sulla carta vera (Arcipelago Toscano): la carta disegnata resta
  // solo per le anteprime senza core.
  chart.setDemo(false);
  baseSim = st.simulator === true ? 'sim' : real ? false : 'unknown';
  setSimulated(g('sim.route')?.active || g('nav.position')?.sim === true ? 'sim' : baseSim);
  if (st.live) useRealMap(true);
  if (st.live && !routesView) {
    userdata.start();
    routesView = createRoutesView($('.view-routes:not(.view-anchor)'), { mapEl: $('#rt-map') });
    anchorView = createAnchorView($('.view-anchor'), { mapEl: $('#an-map'), coreBase: () => coreBase });
    boatsView = createBoatsView($('.view-boats'), {
      coreBase: () => coreBase,
      onUnread: (n) => { const b = $('#boats-badge'); b.hidden = !n; b.textContent = n; },
      onOpen: () => openApp('boats'),
    });
    aisView = createAisView($('.view-ais'), { onCount: (n) => { const b = $('#ais-badge'); b.hidden = !n; b.textContent = n; } });
    // Tasto Chat nella scheda di una barca toccata sul radar o sulla carta
    document.addEventListener('nc-chat', (e) => { openApp('boats'); boatsView.select(e.detail); });
    if (params.get('mmsi')) aisView.select(params.get('mmsi'));
    if (/^[0-9A-F]{8}$/.test(params.get('peer') || '')) boatsView.select(params.get('peer'));
    trafficDock();
  }
  coreChip = () => { const n2k = st.live && Number.isFinite(g('sys.n2k.simulator')); const txt = st.node ? (window.NavigateNode?.demo ? 'DEMO' : st.live ? 'NODO' : 'NODO SCOLLEGATO') : !st.live ? 'CORE OFFLINE' : st.simulator === true ? 'CORE · SIM' : n2k ? 'CORE · N2K SIM' : real ? 'CORE' : 'CORE · ?'; if (chip.textContent !== txt) chip.textContent = txt; chip.classList.toggle('live', st.live && real && !n2k); chip.classList.toggle('off', !st.live); chip.classList.toggle('sim', st.live && (!real || n2k)); };
  coreChip();
  $('#set-source').textContent = st.node ? (window.NavigateNode?.demo ? 'Modalità dimostrativa (nodo finto nel telefono)' : `Nodo Navigate (${window.NavigateNode?.host?.() || '192.168.4.1'})`) : st.simulator === true ? 'Core di bordo (simulatore NMEA attivo)' : real ? 'Core di bordo' : 'Core di bordo (stato del simulatore non verificato)';
});

// MOB e allarmi (anche nelle altre pagine). "Mostra" porta la carta sul punto MOB.
function showMob(mob) {
  openApp('nav');
  if (!mob || !Number.isFinite(mob.lat)) return;
  if (realOn) realMap.center(mob.lat, mob.lon);
}
const safety = initSafety({ showMob, openApp });
// Arrivati da un'altra pagina con "Mostra" o dopo un MOB: si centra appena arriva il punto.
if (location.hash === '#mob') {
  openApp('nav');
  const wait = setInterval(() => {
    const mw = window.NAVIGATE_APP ? (userdata.get()?.wps || []).filter((w) => w.mob === true).pop() : null;
    const m = mw || safety?.values['alarm.mob'];
    if (Number.isFinite(m?.lat) && realOn) { showMob(m); clearInterval(wait); }
  }, 500);
  setTimeout(() => clearInterval(wait), 15000);
}

// Stato dei sensori in Impostazioni.
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);


// Aggiorna anche senza messaggi, così i dati scaduti diventano "—".
setInterval(() => render({ values: {} }), 2000);

// ---------- Giroscopio: solo lettura del montaggio (le modifiche sono nel Setup protetto) ----------
async function loadImu() {
  if (coreBase === null || window.NAVIGATE_APP) return;   // nell'app il montaggio si verifica sul nodo
  try { imuMount = await (await fetch(`${coreBase}/api/v1/imu`, { cache: 'no-store' })).json(); } catch { /* core non raggiungibile */ }
}
// Montaggio cambiato dal Setup: le scritte "da verificare" si aggiornano.
setInterval(loadImu, 60000);

// ---------- Indirizzo del nodo (Impostazioni) ----------
{
  const inp = $('#node-host');
  if (inp) {
    inp.value = window.NavigateNode?.host?.() || '192.168.4.1';
    inp.addEventListener('change', () => {
      const v = inp.value.trim() || '192.168.4.1';
      inp.value = v;
      window.NavigateNode?.setHost?.(v);
    });
  }
}

// ---------- Collegamento al nodo (Impostazioni, solo Android): cosa vede l'app su WiFi e cavo ----------
{
  const row = $('#link-row'), node = window.NavigateNode;
  if (row && node?.info && !node.demo) {
    row.hidden = false;
    const CABLE = {
      none: 'Cavo USB: nessun nodo collegato', unknown: 'Cavo USB: apparecchio non riconosciuto',
      permission: "Cavo USB: manca il permesso, stacca e riattacca il cavo e scegli l'app", open: 'Cavo USB: collegato, in attesa del nodo',
      ok: 'Cavo USB: collegato, il nodo risponde', silent: 'Cavo USB: collegato, ma il nodo non risponde', error: 'Cavo USB: apertura non riuscita',
    };
    const put = (sel, s) => { const e = $(sel); if (e.dataset.s !== s) { e.dataset.s = s; e.textContent = s; } };
    const update = async () => {
      if (!row.offsetParent) return;
      let i;
      try { i = await node.info(); } catch { return; }
      $('#link-allow').hidden = i.lan;
      put('#link-wifi', !i.lan ? 'WiFi: Android blocca la rete locale, serve il permesso Dispositivi nelle vicinanze'
        : !i.wifi ? 'WiFi: telefono non collegato a una rete WiFi'
        : i.error ? 'WiFi: collegata, ma il nodo non risponde' : 'WiFi: collegata');
      put('#link-cable', CABLE[i.cableState] || CABLE.none);
      $('#link-more').textContent = [`Android ${i.android}`, i.error, i.cableDetail].filter(Boolean).join(' · ');
    };
    setInterval(update, 2000);
    $('#link-allow').addEventListener('click', async () => { try { await node.allowLan(); } catch { /* resta il tasto */ } update(); });
  }
}

// ---------- Modalità dimostrativa (Impostazioni, solo app): il nodo finto di demo-node.js ----------
// Accesa: carta online (il nodo finto non ha la SD) e tutti gli opzionali visibili; spenta:
// tornano le scelte di prima. La pagina si ricarica, così nessun dato inventato resta.
{
  const box = $('#demo-node');
  if (box && window.NAVIGATE_APP) {
    $('#demo-row').hidden = false;
    box.checked = !!window.NavigateNode?.demo;
    box.addEventListener('change', () => {
      try {
        if (box.checked) {
          localStorage.setItem('nc.demo.saved', JSON.stringify({ tiles: localStorage.getItem('nc.tiles'), options: localStorage.getItem('nc.options') }));
          localStorage.setItem('nc.tiles', 'online');
          localStorage.setItem('nc.options', JSON.stringify({ compass: true, n2k: true, ais: true }));
          localStorage.setItem('nc.demoNode', '1');
        } else {
          const sv = JSON.parse(localStorage.getItem('nc.demo.saved') || '{}');
          for (const [k, v] of [['nc.tiles', sv.tiles], ['nc.options', sv.options]]) { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); }
          localStorage.removeItem('nc.demoNode');
          localStorage.removeItem('nc.demo.saved');
        }
      } catch { /* storage non disponibile */ }
      location.reload();
    });
  }
}

// ---------- Barca e opzionali (Impostazioni) ----------
{
  const nameEl = $('#boat-name');
  // Impostazioni che vivono nel nodo: si leggono da /api/config e si salvano una alla volta.
  const PROFILES = [[0.05, 2], [0.1, 5], [0.5, 10], [1, 20]];
  let cfg = null;
  const nf = (v) => Number(v).toLocaleString(LOCALE, { maximumFractionDigits: 2 });
  function showCfg() {
    if (!cfg) return;
    if (nameEl && document.activeElement !== nameEl) nameEl.value = cfg.name || '';
    document.querySelectorAll('[data-cfg]').forEach((i) => { i.checked = cfg[i.dataset.cfg] !== false; });
    const prof = Number.isInteger(cfg.alarmProfile) ? cfg.alarmProfile : 1;
    $('#cfg-profile').value = String(prof);
    $('#cfg-custom').hidden = prof !== 4;
    if (document.activeElement !== $('#cfg-cpa')) $('#cfg-cpa').value = cfg.alarmCpa ?? 0.1;
    if (document.activeElement !== $('#cfg-tcpa')) $('#cfg-tcpa').value = cfg.alarmTcpa ?? 5;
    const [cpa, tcpa] = prof === 4 ? [cfg.alarmCpa ?? 0.1, cfg.alarmTcpa ?? 5] : PROFILES[prof];
    $('#prof-hint').textContent = `allarme se un'altra barca passerà a meno di ${nf(cpa)} NM (${Math.round(cpa * 1852)} m) entro ${tcpa} min`;
    document.querySelectorAll('#cfg-range button').forEach((b) => b.classList.toggle('on', +b.dataset.v === +cfg.alarmRange));
  }
  async function loadCfg() {
    try { cfg = await (await fetch('/api/config', { cache: 'no-store', signal: AbortSignal.timeout(6000) })).json(); showCfg(); } catch { /* nodo non raggiungibile */ }
  }
  async function saveCfg(fields) {
    try {
      const r = await fetch('/api/config', { method: 'POST', body: new URLSearchParams(fields), signal: AbortSignal.timeout(6000) });
      if (!r.ok) throw new Error(r.status);
      Object.assign(cfg || (cfg = {}), Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, k === 'share' || k === 'sound' ? v === '1' : k === 'name' ? v : +v])));
      showCfg();
    } catch {
      notice(t('Impostazione non salvata'), t('Il nodo non risponde: riprova quando il telefono è collegato alla sua WiFi.'));
      loadCfg();
    }
  }
  loadCfg();
  document.querySelectorAll('.dock-btn[data-app="settings"]').forEach((b) => b.addEventListener('click', loadCfg));
  document.querySelectorAll('[data-cfg]').forEach((i) => i.addEventListener('change', () => saveCfg({ [i.dataset.cfg]: i.checked ? '1' : '0' })));
  $('#cfg-profile').addEventListener('change', (e) => saveCfg({ alarmProfile: e.target.value }));
  $('#cfg-cpa').addEventListener('change', (e) => { const v = Math.min(5, Math.max(0.02, +e.target.value || 0.1)); saveCfg({ alarmCpa: v.toFixed(2) }); });
  $('#cfg-tcpa').addEventListener('change', (e) => { const v = Math.min(60, Math.max(1, Math.round(+e.target.value || 5))); saveCfg({ alarmTcpa: String(v) }); });
  document.querySelectorAll('#cfg-range button').forEach((b) => b.addEventListener('click', () => saveCfg({ alarmRange: b.dataset.v })));
  nameEl?.addEventListener('change', async () => {
    const v = nameEl.value.trim().slice(0, 15);
    nameEl.value = v;
    saveCfg({ name: v });
  });
  const showKind = () => document.querySelectorAll('#kind-seg button').forEach((b) => b.classList.toggle('on', b.dataset.kind === boatKind()));
  document.querySelectorAll('#kind-seg button').forEach((b) => b.addEventListener('click', () => { setBoatKind(b.dataset.kind); showKind(); }));
  showKind();
  document.querySelectorAll('[data-opt]').forEach((i) => i.addEventListener('change', () => setOption(i.dataset.opt, i.checked)));
  watchOptions((o) => {
    document.querySelectorAll('[data-opt]').forEach((i) => { i.checked = !!o[i.dataset.opt]; });
    $('#dock-inst').hidden = !o.n2k;
    $('#dock-ais').hidden = !o.ais;
    const act = document.querySelector('.dock-btn.active')?.dataset.app;
    if ((act === 'instruments' && !o.n2k) || (act === 'ais' && !o.ais)) openApp('nav');
    if (!o.compass) store.apply({ type: 'delta', ts: Date.now(), values: { 'nav.heading': null, 'nav.roll': null, 'nav.pitch': null } });
  });
}

// Navigazione verso la destinazione calcolata dal telefono (nel Linux la calcola il core).
if (window.NAVIGATE_APP) startAppNav();
