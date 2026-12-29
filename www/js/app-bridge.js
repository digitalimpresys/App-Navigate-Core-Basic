// Solo nell'app (Android e iOS, Capacitor): le richieste /api/… della grafica vanno al nodo Heltec
// attraverso il telefono, con il plugin NodeLink (NodeLinkPlugin.java su Android, NodeLinkPlugin.swift
// su iOS), che usa la WiFi del nodo anche se questa non ha internet. Le API del core Linux
// (/api/v1/…) qui non esistono: rispondono 404 subito.
// Va caricato come script normale prima dei moduli della pagina.
(function () {
  const cap = window.Capacitor;
  if (!cap || !cap.isNativePlatform || !cap.isNativePlatform()) return;
  window.NAVIGATE_APP = true;
  const P = cap.Plugins || {};
  const HOST_KEY = 'nc.nodeHost';
  const nodeHost = () => { try { return localStorage.getItem(HOST_KEY) || '192.168.4.1'; } catch { return '192.168.4.1'; } };
  window.NavigateNode = {
    host: nodeHost,
    setHost(h) { try { localStorage.setItem(HOST_KEY, h); } catch { /* ignorato */ } P.NodeLink?.setHost({ host: h }); },
  };

  // Solo Android: permesso della rete locale (Android 17) e stato del collegamento per le Impostazioni.
  if (P.NodeLink && cap.getPlatform?.() === 'android') {
    window.NavigateNode.info = () => P.NodeLink.info();
    window.NavigateNode.allowLan = () => P.NodeLink.allowLan({ force: true });
    if (!window.NavigateDemo) P.NodeLink.allowLan({}).catch(() => { /* resta il tasto in Impostazioni */ });
  }

  // Un'immagine del nodo (tasselli della SD): torna un indirizzo blob: da mettere in <img>.
  window.NavigateNode.image = async (path) => {
    if (window.NavigateDemo) throw new Error('demo');   // il nodo finto non ha la scheda SD
    let b64, type = 'image/jpeg';
    if (P.NodeLink) {
      const r = await P.NodeLink.request({ host: nodeHost(), method: 'GET', path, binary: true });
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      b64 = r.base64; type = r.contentType || type;
    } else {
      const r = await P.CapacitorHttp.request({ method: 'GET', url: `http://${nodeHost()}${path}`, responseType: 'blob', connectTimeout: 3000, readTimeout: 8000 });
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      b64 = r.data;
    }
    const bin = atob(b64), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return URL.createObjectURL(new Blob([u8], { type }));
  };

  // Modalità dimostrativa (demo-node.js): risponde il nodo finto dentro il telefono.
  window.NavigateNode.demo = !!window.NavigateDemo;
  async function send(method, path, type, body) {
    if (window.NavigateDemo) return window.NavigateDemo.handle(method, path, body);
    if (P.NodeLink) return P.NodeLink.request({ host: nodeHost(), method, path, contentType: type, body });
    const r = await P.CapacitorHttp.request({
      method, url: `http://${nodeHost()}${path}`, headers: type ? { 'Content-Type': type } : {},
      data: body ?? undefined, responseType: 'text', connectTimeout: 3000, readTimeout: 6000,
    });
    const ct = Object.entries(r.headers || {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1];
    return { status: r.status, contentType: ct, body: typeof r.data === 'string' ? r.data : JSON.stringify(r.data) };
  }

  const nativeFetch = window.fetch.bind(window);
  window.fetch = function (input, init = {}) {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    // Solo l'host, non protocollo né origine: su iOS la pagina è capacitor://localhost, ma l'indirizzo del
    // core che la grafica ricava dal suo ws:// diventa http://localhost (messaggi, letti, tacitazione, dati
    // utente), e con il protocollo diverso quelle richieste non arrivavano al nodo.
    if (url.host !== location.host || !url.pathname.startsWith('/api/')) return nativeFetch(input, init);
    if (url.pathname.startsWith('/api/v1/')) return Promise.resolve(new Response('{}', { status: 404 }));
    const method = (init.method || 'GET').toUpperCase();
    let body = init.body ?? null, type = null;
    if (body instanceof URLSearchParams) { body = body.toString(); type = 'application/x-www-form-urlencoded'; }
    else if (body instanceof FormData) { body = new URLSearchParams(body).toString(); type = 'application/x-www-form-urlencoded'; }
    else if (typeof body === 'string') { type = new Headers(init.headers || {}).get('Content-Type') || 'application/json'; }
    else if (body != null) { body = String(body); }
    return new Promise((resolve, reject) => {
      const sig = init.signal;
      if (sig?.aborted) { reject(new DOMException('Annullata', 'AbortError')); return; }
      sig?.addEventListener('abort', () => reject(new DOMException('Annullata', 'AbortError')), { once: true });
      send(method, url.pathname + url.search, type, body).then(
        (r) => resolve(new Response(r.body, { status: r.status, headers: { 'Content-Type': r.contentType || 'application/json' } })),
        (e) => reject(new TypeError(e?.message || 'Nodo non raggiungibile')),
      );
    });
  };
})();
