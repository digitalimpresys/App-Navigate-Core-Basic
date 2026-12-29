// Vista "Barche": le barche Navigate vicine (via LoRa) e la chat con loro. I messaggi li tiene il
// core (/api/messages, lo stesso formato dei nodi ESP32): qui si leggono e si scrivono.

import * as store from './store.js';
import { keep, lang, t } from './i18n.js';
import { loraQuiet } from './safety.js';
import { choose } from './dialogs.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const D2R = Math.PI / 180;
const ALL = 'ALL';
const STATUS = { 1: 'in invio…', 2: 'inviato', 3: 'consegnato', 4: 'letto', 5: 'nessuna conferma' };
const hex = (id) => (id >>> 0).toString(16).toUpperCase().padStart(8, '0');

function distBrg(a, b) {
  const p1 = a.lat * D2R, p2 = b.lat * D2R, dl = (b.lon - a.lon) * D2R;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const nm = 2 * 6371000 * Math.asin(Math.sqrt(h)) / 1852;
  const brg = (Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) / D2R + 360) % 360;
  return { nm, brg };
}
const ago = (s) => (s < 60 ? 'ora' : s < 3600 ? `${Math.floor(s / 60)} min fa` : `${Math.floor(s / 3600)} h fa`);

// Barche bloccate (richiesta di Apple per le app con messaggi tra utenti, regola 1.2): i loro
// messaggi non si vedono piu' in questo telefono. La lista resta nel telefono; Sblocca la svuota.
const BLOCK_KEY = 'nc.blocked';
// Indirizzo a cui arrivano le segnalazioni dei messaggi offensivi
const REPORT_EMAIL = 'digital.impresys@gmail.com';
function loadBlocked() { try { return new Set(JSON.parse(localStorage.getItem(BLOCK_KEY) || '[]')); } catch { return new Set(); } }
function saveBlocked(b) { try { localStorage.setItem(BLOCK_KEY, JSON.stringify([...b])); } catch { /* niente memoria */ } }

export function createBoatsView(root, { coreBase, onUnread, onOpen }) {
  const list = $('#bt-list', root), chat = $('#bt-chat', root);
  let msgs = [], stamp = null, sel = ALL, error = '';
  const blocked = loadBlocked();
  // Telefono in verticale: prima l'elenco, poi la conversazione a tutto schermo (css/phone.css).
  const openChat = (on) => root.classList.toggle('chat-open', on);
  const chatSeen = () => root.classList.contains('active') && chat.offsetWidth > 0;
  const isBlocked = (m) => !m.mine && blocked.has(String(m.peer));

  async function load() {
    const base = coreBase();
    if (base === null) return;
    try {
      const j = await (await fetch(`${base}/api/messages`, { cache: 'no-store' })).json();
      msgs = (Array.isArray(j.messages) ? j.messages : []).filter((m) => !isBlocked(m));
      const changed = j.stamp !== stamp;
      stamp = j.stamp;
      onUnread?.(msgs.filter((m) => m.unread).length);
      notifyNew();
      if (root.classList.contains('active')) {
        if (changed) { markRead(); renderChat(); }
        renderList();
      }
    } catch { /* core non raggiungibile */ }
  }
  setInterval(load, 2000);

  // ---- Avviso dei messaggi nuovi (richiesta di Gianni, 5 dic 2026): oltre al numerino nel
  // menu, un riquadro in alto con chi scrive e il testo, un suono breve e "Rispondi" che apre la
  // chat giusta. Non compare se quella chat è già aperta. I messaggi non hanno un id: uno è
  // "già visto" se c'è lo stesso mittente e testo arrivato entro un minuto.
  const seenMsgs = [];
  let firstLoad = true, toast = null, toastTimer = 0;
  const arrived = (m) => Date.now() / 1000 - (m.age || 0);
  const wasSeen = (m) => seenMsgs.some((x) => x.c === convOf(m) && x.text === m.text && Math.abs(x.t - arrived(m)) < 60);
  function notifyNew() {
    const fresh = msgs.filter((m) => !m.mine && m.unread && !wasSeen(m));
    for (const m of fresh) seenMsgs.push({ c: convOf(m), text: m.text, t: arrived(m) });
    while (seenMsgs.length > 300) seenMsgs.shift();
    if (firstLoad) { firstLoad = false; return; } // all'apertura della pagina basta il numerino
    const show = fresh.filter((m) => !(chatSeen() && convOf(m) === sel));
    // Telefono con l'elenco aperto: il numerino e' gia' sulla riga della barca, basta il suono
    if (show.length && root.classList.contains('active') && !chatSeen()) { beep(); renderList(); return; }
    if (show.length) showToast(show[show.length - 1], show.length);
  }
  function beep() {
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.18].forEach((d, i) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.frequency.value = i ? 1320 : 990; o.connect(g); g.connect(ac.destination);
        g.gain.setValueAtTime(0.0001, ac.currentTime + d);
        g.gain.exponentialRampToValueAtTime(0.25, ac.currentTime + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + d + 0.15);
        o.start(ac.currentTime + d); o.stop(ac.currentTime + d + 0.16);
      });
      setTimeout(() => ac.close(), 600);
    } catch { /* niente suono */ }
  }
  function hideToast() { clearTimeout(toastTimer); toast?.remove(); toast = null; }
  function showToast(m, n) {
    hideToast();
    const conv = convOf(m);
    const who = m.all ? `${keep(m.name || m.peer)} → ${t('tutte le barche')}` : keep(m.name || m.peer);
    toast = document.createElement('div');
    toast.className = 'glass lora-toast';
    toast.setAttribute('role', 'status');
    toast.innerHTML = `<div class="lt-ic" aria-hidden="true"><svg viewBox="0 0 24 24" class="ic"><path d="M4 5h16v11H8l-4 4z"/></svg></div>
      <div class="lt-txt"><b class="lt-who">${t('Messaggio LoRa da')} ${who}${n > 1 ? ` <span class="lt-n">+${n - 1}</span>` : ''}</b><span class="lt-msg">${esc(m.text || '')}</span></div>
      <button class="set-btn primary lt-open" type="button">${t('Rispondi')}</button>
      <button class="pil-open lt-x" type="button" aria-label="${t('Chiudi')}"><svg viewBox="0 0 24 24" class="ic"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
    document.body.appendChild(toast);
    toast.querySelector('.lt-x').addEventListener('click', hideToast);
    toast.querySelector('.lt-open').addEventListener('click', () => { hideToast(); sel = conv; onOpen?.(); openChat(true); markRead(); });
    toastTimer = setTimeout(hideToast, 30000);
    beep();
  }

  const convOf = (m) => (m.all ? ALL : m.peer);
  function conversations() {
    const c = new Map([[ALL, { id: ALL, name: t('Tutte le barche'), unread: 0, last: null }]]);
    // le navi solo AIS non hanno la chat: si scrive solo alle barche LoRa
    for (const t of (store.get('ais.targets') || []).filter((x) => x.src !== 'ais' && !blocked.has(hex(x.mmsi)))) {
      const id = hex(t.mmsi);
      c.set(id, { id, name: t.name || id, unread: 0, last: null, target: t });
    }
    for (const m of msgs) {
      const id = convOf(m);
      if (!c.has(id)) c.set(id, { id, name: m.name || id, unread: 0, last: null });
      const e = c.get(id);
      if (m.unread) e.unread++;
      if (!e.last || m.age < e.last.age) e.last = m;
      if (!m.all && m.name && !e.target) e.name = m.name;
    }
    return [...c.values()];
  }

  async function markRead() {
    if (!chatSeen() || !msgs.some((m) => m.unread && convOf(m) === sel)) return;
    const body = new URLSearchParams(sel === ALL ? { all: '1' } : { peer: sel });
    await fetch(`${coreBase()}/api/messages/read`, { method: 'POST', body }).catch(() => {});
  }

  function renderList() {
    const own = store.get('nav.position');
    list.innerHTML = conversations().map((c) => {
      const t = c.target;
      const d = t && own && Number.isFinite(t.lat) ? distBrg(own, t) : null;
      const sub = c.id === ALL ? 'messaggio a tutte le barche in portata'
        : t ? `${d ? `${d.nm.toFixed(2).replace('.', lang === 'en' ? '.' : ',')} NM · ${String(Math.round(d.brg) % 360).padStart(3, '0')}°` : 'posizione sconosciuta'}${t.alarm ? ' · <b class="bad">rischio collisione</b>' : ''}`
          : 'non in vista';
      return `<button class="bt-row${c.id === sel ? ' on' : ''}${t?.alarm ? ' alarm' : ''}" data-conv="${c.id}">
        <span class="bt-name">${keep(c.name)}${c.unread ? ` <span class="bt-badge">${c.unread}</span>` : ''}</span>
        <span class="bt-sub">${sub}</span></button>`;
    }).join('');
  }

  function renderChat() {
    const old = $('.bt-send input', chat);
    const draft = old?.value || '', focused = old && document.activeElement === old;
    const c = conversations().find((x) => x.id === sel) || { id: sel, name: sel };
    const rows = msgs.filter((m) => convOf(m) === sel).sort((a, b) => b.age - a.age);
    const moreBtn = sel !== ALL || rows.some((m) => !m.mine)
      ? `<button class="bt-icon" type="button" data-more="1" aria-label="${t('Segnala o blocca')}"><svg viewBox="0 0 24 24" class="ic"><path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.4"/></svg></button>` : '';
    const blockedNote = blocked.size
      ? `<div class="bt-blocked muted-s">${t('Barche bloccate')}: ${blocked.size} <button class="set-btn" type="button" data-unblock="1">${t('Sblocca tutte')}</button></div>` : '';
    chat.innerHTML = `<div class="bt-top"><div class="bt-bar"><button class="bt-icon bt-back" type="button" data-back="1" aria-label="${t('Elenco delle barche')}"><svg viewBox="0 0 24 24" class="ic"><path d="M15 5l-7 7 7 7"/></svg></button><div class="bt-head">${keep(c.name)}</div>${moreBtn}</div><div class="bt-quiet"></div></div>
      ${blockedNote}
      <div class="bt-msgs">${rows.length ? rows.map((m, i) => `<div class="bt-msg ${m.mine ? 'mine' : ''}" data-row="${i}">
          ${!m.mine && m.all ? `<div class="bt-from">${keep(m.name || m.peer)}</div>` : ''}
          <div class="bt-text">${keep(m.text)}</div>
          <div class="bt-meta">${ago(m.age)}${m.mine ? ` · ${STATUS[m.status] || ''}` : ''}</div></div>`).join('')
        : '<div class="rt-empty">Nessun messaggio</div>'}</div>
      ${error ? `<div class="rt-error">${esc(error)}</div>` : ''}
      <form class="bt-send"><input class="set-input" name="text" maxlength="63" placeholder="Scrivi un messaggio…" autocomplete="off">
        <button class="set-btn primary">Invia</button></form>`;
    shownRows = rows;
    renderQuiet();
    const box = $('.bt-msgs', chat);
    box.scrollTop = box.scrollHeight;
    $('.bt-send', chat).addEventListener('submit', send);
    // Toccando Invia la tastiera resta aperta: si puo' scrivere il messaggio dopo
    $('.bt-send .set-btn', chat).addEventListener('mousedown', (e) => e.preventDefault());
    const inp = $('.bt-send input', chat);
    inp.value = draft;
    if (focused) inp.focus();
  }

  // Segnala: prepara un'email allo sviluppatore con il messaggio; Blocca: nasconde la barca in
  // questo telefono (dopo una conferma) e la toglie dalla chat aperta. Si aprono dal menu ⋯ accanto
  // al nome o tenendo premuto un messaggio ricevuto (regola 1.2 di Apple: devono esserci).
  let shownRows = [];
  function report(m) {
    const body = `${t('Segnalo questo messaggio ricevuto in Navigate Core Junior')}:\n\n"${m.text}"\n\n${t('Da')}: ${m.name || ''} (${m.peer})\n${t('Ricevuto')}: ${new Date(Date.now() - (m.age || 0) * 1000).toISOString()}`;
    location.href = `mailto:${REPORT_EMAIL}?subject=${encodeURIComponent('Navigate Core Junior: ' + t('segnalazione messaggio'))}&body=${encodeURIComponent(body)}`;
  }
  function block(peer) {
    if (!confirm(t('Bloccare questa barca? Non vedrai più i suoi messaggi in questo telefono.'))) return;
    blocked.add(peer); saveBlocked(blocked);
    msgs = msgs.filter((m) => !isBlocked(m));
    if (sel === peer) { sel = ALL; openChat(false); }
    renderList(); renderChat();
  }
  // Un messaggio (tenuto premuto) o, dal menu ⋯, l'ultimo ricevuto da quella barca.
  async function actions(peer, name, m, one) {
    const what = await choose(name, [
      ...(m ? [['report', t(one ? 'Segnala questo messaggio' : 'Segnala l\'ultimo messaggio ricevuto')]] : []),
      ['block', t('Blocca questa barca')]]);
    if (what === 'report') report(m); else if (what === 'block') block(peer);
  }
  async function moreMenu() {
    const got = shownRows.filter((m) => !m.mine);     // dal più vecchio al più recente
    let peer = sel;
    if (sel === ALL) {
      const who = [...new Map(got.map((m) => [String(m.peer), m.name || String(m.peer)])).entries()];
      peer = who.length > 1 ? await choose(t('Quale barca?'), who) : who[0]?.[0];
      if (!peer) return;
    }
    const last = got.filter((m) => String(m.peer) === peer).pop();
    actions(peer, conversations().find((x) => x.id === peer)?.name || last?.name || peer, last, false);
  }
  let hold = null;
  const holdEnd = () => { clearTimeout(hold?.timer); hold = null; };
  chat.addEventListener('pointerdown', (e) => {
    holdEnd();
    const m = shownRows[+e.target.closest('.bt-msg')?.dataset.row];
    if (!m || m.mine) return;
    hold = { x: e.clientX, y: e.clientY, timer: setTimeout(() => { hold = null; actions(String(m.peer), m.name || String(m.peer), m, true); }, 550) };
  });
  chat.addEventListener('pointermove', (e) => { if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 10) holdEnd(); });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) chat.addEventListener(ev, holdEnd);
  chat.addEventListener('contextmenu', (e) => { if (e.target.closest('.bt-msg')) e.preventDefault(); });
  chat.addEventListener('click', (e) => {
    if (e.target.closest('[data-back]')) { openChat(false); renderList(); return; }
    if (e.target.closest('[data-more]')) { moreMenu(); return; }
    if (e.target.closest('[data-unblock]')) {
      blocked.clear(); saveBlocked(blocked); stamp = null; load().then(renderChat);
    }
  });

  // Allarme collisione di questa barca LoRa tacitato fino al riavvio del core (per tutti gli schermi).
  let quietWant = null;            // scelta appena fatta, finché il core non la conferma
  function renderQuiet() {
    const el = $('.bt-quiet', chat);
    if (!el) return;
    const tg = (store.get('ais.targets') || []).find((x) => x.src === 'lora' && hex(x.mmsi) === sel);
    if (!tg) { el.innerHTML = ''; return; }
    if (quietWant && quietWant.id === sel && quietWant.on === !!tg.quiet) quietWant = null;
    const q = quietWant && quietWant.id === sel ? quietWant.on : !!tg.quiet;
    el.innerHTML = q
      ? `<span class="muted-s">${t('Allarme collisione tacitato fino al riavvio')}</span><button class="set-btn" data-quiet="0">${t('Riattiva allarme')}</button>`
      : `<span class="muted-s bt-quiet-q">${t('Amico sempre vicino o in regata?')}</span><button class="set-btn" data-quiet="1">${t('Tacita allarme di questa barca')}</button>`;
  }
  chat.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-quiet]'); if (!b) return;
    const tg = (store.get('ais.targets') || []).find((x) => x.src === 'lora' && hex(x.mmsi) === sel);
    if (!tg) return;
    quietWant = { id: sel, on: b.dataset.quiet === '1' };
    renderQuiet();
    await loraQuiet(coreBase(), tg.mmsi, quietWant.on);
  });

  async function send(e) {
    e.preventDefault();
    const inp = e.target.elements.text;
    const text = inp.value.trim();
    if (!text) return;
    const c = conversations().find((x) => x.id === sel);
    const body = new URLSearchParams({ to: sel === ALL ? '0' : sel, name: sel === ALL ? '' : (c?.name || ''), text });
    try {
      const r = await fetch(`${coreBase()}/api/messages`, { method: 'POST', body });
      if (!r.ok) throw new Error();
      inp.value = ''; error = '';
    } catch { error = 'Messaggio non inviato: il core non risponde.'; }
    stamp = null;
    await load();
    renderChat();
  }

  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-conv]');
    if (!b) return;
    sel = b.dataset.conv; error = '';
    openChat(true);
    renderList(); renderChat(); markRead();
  });

  // Distanze e barche vicine cambiano: si aggiorna l'elenco ogni 2 s, non la chat (si sta scrivendo).
  let last = 0;
  store.onUpdate(() => {
    if (!root.classList.contains('active') || Date.now() - last < 2000) return;
    last = Date.now(); renderList(); renderQuiet();
  });

  load();
  return { select: (id) => { sel = id; error = ''; openChat(true); if (root.classList.contains('active')) { renderList(); renderChat(); markRead(); } }, show: () => { openChat(false); renderList(); renderChat(); markRead(); load(); if (toast && root.classList.contains('active')) hideToast(); } };
}
