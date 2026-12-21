// Solo nell'app (Android e iOS, Capacitor): le richieste /api/… della grafica vanno al nodo Heltec
// attraverso il telefono. Su Android passa dal plugin NodeLink (NodeLinkPlugin.java), che usa la
// WiFi del nodo anche se questa non ha internet; su iOS da CapacitorHttp. Le API del core Linux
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

  async function send(method, path, type, body) {
    if (P.NodeLink) return P.NodeLink.request({ method, path, contentType: type, body });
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
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return nativeFetch(input, init);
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
