// Solo nell'app Android: le richieste /api/… della grafica vanno al nodo Heltec attraverso il
// telefono (NavigateApp, vedi AppBridge.kt), che le manda sulla WiFi del nodo anche se questa
// non ha internet. Le API del core Linux (/api/v1/…) qui non esistono: rispondono 404 subito.
// Va caricato come script normale prima dei moduli della pagina.
(function () {
  const app = window.NavigateApp;
  if (!app) return;
  window.NAVIGATE_APP = true;
  const pending = new Map();
  let next = 1;
  window.__navReply = (id, status, type, text) => {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    if (status === 0) p.reject(new TypeError(`Nodo non raggiungibile: ${text}`));
    else p.resolve(new Response(text, { status, headers: { 'Content-Type': type || 'application/json' } }));
  };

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
      const id = next++;
      pending.set(id, { resolve, reject });
      const sig = init.signal;
      if (sig) sig.addEventListener('abort', () => { if (pending.delete(id)) reject(new DOMException('Annullata', 'AbortError')); }, { once: true });
      app.request(id, method, url.pathname + url.search, type, body);
    });
  };
})();
