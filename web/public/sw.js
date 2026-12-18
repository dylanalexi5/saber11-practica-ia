// Service worker: la app abre al instante y las figuras no se vuelven a bajar.
// No guarda nada de /api ni peticiones RSC: los datos personales y las respuestas pasan siempre por la red.
//
// Receta para retirarlo si hace falta:
//   self.addEventListener("install", () => self.skipWaiting());
//   self.addEventListener("activate", (e) => {
//     e.waitUntil(caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))).then(() => self.registration.unregister()));
//   });
const VERSION = "v5";
const ESTATICOS = `estaticos-${VERSION}`;
const PAGINAS = `paginas-${VERSION}`;
const FIGURAS = "figuras";
const FIGURAS_PAQ = "figuras-paq";
const RUTAS = ["/", "/guia", "/progreso", "/practica", "/login"];
const ESPERA_MS = 3500;
const RE_ESTATICOS = /\/_next\/static\/[^"'\s\\<>)]+/g;

function extraerEstaticos(texto, conjunto) {
  for (const m of texto.match(RE_ESTATICOS) ?? []) {
    const u = new URL(m, location.origin);
    conjunto.add(u.origin + u.pathname + u.search);
  }
}

function esRespuestaPropiaValida(res) {
  return Boolean(res && res.ok && !res.redirected && (res.type === "basic" || res.type === "default"));
}

async function precargarCascaron() {
  const cPag = await caches.open(PAGINAS);
  const cEst = await caches.open(ESTATICOS);
  const estaticos = new Set();

  await Promise.all(
    RUTAS.map(async (r) => {
      const res = await fetch(r).catch(() => null);
      if (!esRespuestaPropiaValida(res)) return;
      const destino = new URL(res.url || r, location.origin).pathname;
      if (destino === "/login" && r !== "/login") return;
      const html = await res.clone().text().catch(() => "");
      if (html) extraerEstaticos(html, estaticos);
      await cPag.put(r, res);
    }),
  );

  const cssTextos = [];
  await Promise.all(
    [...estaticos].map(async (ruta) => {
      if (await cEst.match(ruta)) return;
      const res = await fetch(ruta).catch(() => null);
      if (!esRespuestaPropiaValida(res)) return;
      if (ruta.includes(".css")) {
        const css = await res.clone().text().catch(() => "");
        if (css) cssTextos.push(css);
      }
      await cEst.put(ruta, res);
    }),
  );

  if (cssTextos.length > 0) {
    const fuentes = new Set();
    for (const css of cssTextos) extraerEstaticos(css, fuentes);
    await Promise.all(
      [...fuentes].map(async (ruta) => {
        if (estaticos.has(ruta) || (await cEst.match(ruta))) return;
        const res = await fetch(ruta).catch(() => null);
        if (esRespuestaPropiaValida(res)) await cEst.put(ruta, res);
      }),
    );
  }
}

self.addEventListener("install", (e) => {
  // No llama skipWaiting() al instalar: si hay pregunta abierta, espera a volver a Inicio ("SALTAR").
  e.waitUntil(precargarCascaron());
});

self.addEventListener("activate", (e) => {
  const vigentes = [ESTATICOS, PAGINAS, FIGURAS, FIGURAS_PAQ];
  e.waitUntil(
    caches.keys()
      .then((ks) =>
        Promise.all(
          // Borra cachés viejas (incluidas figuras-v*), pero conserva figuras y figuras-paq.
          ks.filter((k) => !vigentes.includes(k)).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (e) => {
  if (e.data === "SALTAR" || e.data?.type === "SALTAR") {
    e.waitUntil?.(self.skipWaiting());
  }
});

// Sin el código de acceso el servidor manda a /login: esa respuesta nunca se guarda como si fuera la página
async function guardarPagina(ruta, res) {
  if (!esRespuestaPropiaValida(res)) return;
  const destino = new URL(res.url || ruta, location.origin).pathname;
  if (destino === "/login" && ruta !== "/login") return;
  await (await caches.open(PAGINAS)).put(ruta, res);
}

async function recortar(nombre, max) {
  const c = await caches.open(nombre);
  const ks = await c.keys();
  await Promise.all(ks.slice(0, Math.max(0, ks.length - max)).map((k) => c.delete(k)));
}

/** Archivos con huella en el nombre: si está, sirve para siempre. */
async function primeroCache(req) {
  const c = await caches.open(ESTATICOS);
  const hay = await c.match(req);
  if (hay) return hay;
  const res = await fetch(req);
  if (res.ok) {
    await c.put(req, res.clone());
    recortar(ESTATICOS, 250);
  }
  return res;
}

/** Figuras: si está en `figuras-paq`, se sirve y revalida por detrás sin tope; si no, usa caché normal. */
function figura(e) {
  const url = e.request.url;
  const paso = (async () => {
    const cPaq = await caches.open(FIGURAS_PAQ);
    const paq = await cPaq.match(url);
    const c = paq ? cPaq : await caches.open(FIGURAS);
    const hay = paq ?? (await c.match(url));

    const red = fetch(url, { mode: "cors", credentials: "omit", cache: "no-cache" }).then(async (res) => {
      if (res.ok) {
        const ev = hay?.headers.get("etag");
        const en = res.headers.get("etag");
        if (!hay || !ev || !en || ev !== en) {
          await c.put(url, res.clone());
          if (!paq) recortar(FIGURAS, 400);
        }
      }
      return res;
    });
    if (!hay) return { res: await red, fondo: null };
    return { res: hay, fondo: red.catch(() => {}) };
  })();
  e.waitUntil?.(paso.then((x) => x.fondo).catch(() => {}));
  return paso.then((x) => x.res);
}

/** Páginas: la red manda; si tarda o no hay, la última guardada. */
function pagina(e) {
  const { pathname } = new URL(e.request.url);
  const red = fetch(e.request).then(async (res) => {
    if (RUTAS.includes(pathname)) await guardarPagina(pathname, res.clone());
    return res;
  });
  e.waitUntil?.(red.catch(() => {}));
  return caches
    .open(PAGINAS)
    .then((c) => c.match(pathname))
    .then((hay) => {
      if (!hay) return red;
      const tarde = new Promise((r) => setTimeout(() => r(hay), ESPERA_MS));
      return Promise.race([red.catch(() => hay), tarde]);
    });
}

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const u = new URL(e.request.url);
  if (u.origin === location.origin) {
    const esRsc = u.searchParams.has("_rsc") || Boolean(e.request.headers?.get?.("rsc"));
    if (u.pathname.startsWith("/api/") || esRsc) return;
    if (e.request.mode === "navigate") e.respondWith(pagina(e));
    else if (u.pathname.startsWith("/_next/static/")) e.respondWith(primeroCache(e.request));
    return;
  }
  if (u.hostname.endsWith(".supabase.co") && u.pathname.startsWith("/storage/v1/object/public/figures/")) {
    e.respondWith(figura(e));
  }
});
