import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

function cargarSW(fetchImpl: typeof fetch, archivo = "../public/sw.js", extraSelf: Record<string, unknown> = {}) {
  const listeners = new Map<string, (e: unknown) => void>();
  const cacheMaps = new Map<string, Map<string, Response>>();
  let saltos = 0;
  let claims = 0;
  const caches = {
    async open(nombre: string) {
      let m = cacheMaps.get(nombre);
      if (!m) { m = new Map(); cacheMaps.set(nombre, m); }
      return {
        async match(u: string | Request) { return m!.get(typeof u === "string" ? u : u.url); },
        async put(u: string | Request, res: Response) { m!.set(typeof u === "string" ? u : u.url, res); },
        async delete(u: string | Request) { return m!.delete(typeof u === "string" ? u : u.url); },
        async keys() { return [...m!.keys()].map((url) => ({ url } as Request)); },
      };
    },
    async keys() { return [...cacheMaps.keys()]; },
    async delete(nombre: string) { return cacheMaps.delete(nombre); },
  };
  const selfObj = {
    addEventListener: (ev: string, fn: (e: unknown) => void) => listeners.set(ev, fn),
    skipWaiting: () => {
      saltos += 1;
      return Promise.resolve();
    },
    clients: {
      claim: () => {
        claims += 1;
        return Promise.resolve();
      },
    },
    ...extraSelf,
  };
  const codigo = archivo.startsWith("RAW:")
    ? archivo.slice(4)
    : readFileSync(new URL(archivo, import.meta.url), "utf-8");
  vm.runInNewContext(codigo, {
    self: selfObj,
    caches,
    fetch: fetchImpl,
    URL,
    location: { origin: "https://mi-app.vercel.app" },
    setTimeout,
  });
  return { listeners, caches, cacheMaps, getSaltos: () => saltos, getClaims: () => claims };
}

test("sw.js sirve figura de figuras-paq y revalida por detrás con cache: no-cache", async () => {
  const url = "https://abc.supabase.co/storage/v1/object/public/figures/a.webp";
  const inits: (RequestInit | undefined)[] = [];
  const fetchMock = (async (_u: string | URL | Request, init?: RequestInit) => {
    inits.push(init);
    return new Response("nueva", { status: 200, headers: { etag: '"v2"' } });
  }) as typeof fetch;

  const { listeners, cacheMaps } = cargarSW(fetchMock);
  const paqMap = new Map<string, Response>([[url, new Response("vieja", { status: 200, headers: { etag: '"v1"' } })]]);
  cacheMaps.set("figuras-paq", paqMap);

  let respPromise: Promise<Response> | null = null;
  const waits: Promise<unknown>[] = [];
  listeners.get("fetch")!({
    request: { method: "GET", url, mode: "no-cors" },
    respondWith: (p: Promise<Response>) => { respPromise = p; },
    waitUntil: (p: Promise<unknown>) => { waits.push(p); },
  });

  const resp = await respPromise!;
  assert.equal(await resp.text(), "vieja");
  await Promise.all(waits);

  assert.equal(inits.length, 1);
  assert.equal(inits[0]?.cache, "no-cache");
  assert.equal(inits[0]?.mode, "cors");
  assert.equal(await paqMap.get(url)!.text(), "nueva");
});

test("sw.js sigue funcionando sin red cuando la figura está en figuras-paq", async () => {
  const url = "https://abc.supabase.co/storage/v1/object/public/figures/a.webp";
  const fetchOffline = (async () => {
    throw new Error("sin red");
  }) as typeof fetch;

  const { listeners, cacheMaps } = cargarSW(fetchOffline);
  cacheMaps.set("figuras-paq", new Map([[url, new Response("offline-ok", { status: 200 })]]));

  let respPromise: Promise<Response> | null = null;
  const waits: Promise<unknown>[] = [];
  listeners.get("fetch")!({
    request: { method: "GET", url, mode: "no-cors" },
    respondWith: (p: Promise<Response>) => { respPromise = p; },
    waitUntil: (p: Promise<unknown>) => { waits.push(p); },
  });

  const resp = await respPromise!;
  assert.equal(await resp.text(), "offline-ok");
  await Promise.all(waits); // No debe rechazar sin red
});

test("sw.js en install no llama skipWaiting(), precarga las 5 rutas y extrae /_next/static/* + fuentes CSS, ignorando redirección a /login", async () => {
  const fetchMock = (async (input: string | URL | Request) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const p = new URL(raw, "https://mi-app.vercel.app").pathname;
    if (p === "/progreso") {
      // Simular redirección a /login: nunca debe guardarse en PAGINAS ni extraer sus chunks bajo /progreso.
      const r = new Response("<script src=\"/_next/static/chunks/solo-login.js\"></script>", { status: 200 });
      Object.defineProperty(r, "redirected", { value: true });
      Object.defineProperty(r, "url", { value: "https://mi-app.vercel.app/login" });
      return r;
    }
    if (p === "/_next/static/css/app.css") {
      return new Response("body{font:1rem} @font-face{src:url(/_next/static/media/fuente.woff2)}", { status: 200 });
    }
    if (p.startsWith("/_next/static/")) {
      return new Response(`js(${p})`, { status: 200 });
    }
    return new Response(
      `<link rel="stylesheet" href="/_next/static/css/app.css"><script src="/_next/static/chunks/${p === "/" ? "inicio" : p.slice(1)}.js"></script>`,
      { status: 200 },
    );
  }) as typeof fetch;

  const { listeners, cacheMaps, getSaltos } = cargarSW(fetchMock);
  const waits: Promise<unknown>[] = [];
  listeners.get("install")!({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
  await Promise.all(waits);

  assert.equal(getSaltos(), 0, "install no debe llamar skipWaiting()");

  const paginas = cacheMaps.get("paginas-v5");
  const estaticos = cacheMaps.get("estaticos-v5");
  assert.ok(paginas?.has("/"));
  assert.ok(paginas?.has("/guia"));
  assert.ok(paginas?.has("/practica"));
  assert.ok(paginas?.has("/login"));
  assert.equal(paginas?.has("/progreso"), false, "no debe guardar redirección a /login");

  assert.ok(estaticos?.has("https://mi-app.vercel.app/_next/static/chunks/inicio.js"));
  assert.ok(estaticos?.has("https://mi-app.vercel.app/_next/static/chunks/practica.js"));
  assert.ok(estaticos?.has("https://mi-app.vercel.app/_next/static/css/app.css"));
  assert.ok(estaticos?.has("https://mi-app.vercel.app/_next/static/media/fuente.woff2"));
  assert.equal(estaticos?.has("https://mi-app.vercel.app/_next/static/chunks/solo-login.js"), false);
});

test("sw.js activa versión nueva solo al recibir SALTAR, borra figuras-v* y conserva figuras y figuras-paq", async () => {
  const { listeners, cacheMaps, getSaltos, getClaims } = cargarSW((async () => new Response("ok")) as typeof fetch);
  cacheMaps.set("estaticos-v4", new Map([["old", new Response("1")]]));
  cacheMaps.set("paginas-v4", new Map([["/", new Response("old")]]));
  cacheMaps.set("figuras-v3", new Map([["https://x/a.webp", new Response("fig-vieja")]]));
  cacheMaps.set("figuras-paq", new Map([["https://x/b.webp", new Response("paq")]]));
  cacheMaps.set("figuras", new Map([["https://x/c.webp", new Response("fig-perm")]]));

  const waitsMsg: Promise<unknown>[] = [];
  listeners.get("message")!({ data: { type: "SALTAR" }, waitUntil: (p: Promise<unknown>) => waitsMsg.push(p) });
  await Promise.all(waitsMsg);
  assert.equal(getSaltos(), 1);

  const waitsAct: Promise<unknown>[] = [];
  listeners.get("activate")!({ waitUntil: (p: Promise<unknown>) => waitsAct.push(p) });
  await Promise.all(waitsAct);

  assert.equal(getClaims(), 1);
  assert.equal(cacheMaps.has("estaticos-v4"), false);
  assert.equal(cacheMaps.has("paginas-v4"), false);
  assert.equal(cacheMaps.has("figuras-v3"), false);
  assert.equal(cacheMaps.has("figuras-paq"), true);
  assert.equal(cacheMaps.has("figuras"), true);
});

test("sw.js nunca intercepta ni cachea /api/* ni peticiones RSC", async () => {
  const { listeners } = cargarSW((async () => new Response("ok")) as typeof fetch);
  let respondido = false;
  const fetchHandler = listeners.get("fetch")!;

  fetchHandler({
    request: { method: "GET", url: "https://mi-app.vercel.app/api/datos", mode: "cors", headers: new Headers() },
    respondWith: () => { respondido = true; },
  });
  fetchHandler({
    request: { method: "GET", url: "https://mi-app.vercel.app/practica?_rsc=123", mode: "cors", headers: new Headers() },
    respondWith: () => { respondido = true; },
  });
  fetchHandler({
    request: { method: "GET", url: "https://mi-app.vercel.app/guia", mode: "cors", headers: new Headers({ rsc: "1" }) },
    respondWith: () => { respondido = true; },
  });
  assert.equal(respondido, false);
});

test("receta de retiro de SW borra sus cachés y llama self.registration.unregister()", async () => {
  const receta = `
    self.addEventListener("install", () => self.skipWaiting());
    self.addEventListener("activate", (e) => {
      e.waitUntil(
        caches.keys()
          .then((ks) => Promise.all(ks.map((k) => caches.delete(k))))
          .then(() => self.registration.unregister())
      );
    });
  `;
  let unregistered = 0;
  const { listeners, cacheMaps, getSaltos } = cargarSW(
    (async () => new Response("ok")) as typeof fetch,
    `RAW:${receta}`,
    { registration: { unregister: async () => { unregistered += 1; return true; } } },
  );
  cacheMaps.set("estaticos-v4", new Map([["a", new Response("1")]]));
  cacheMaps.set("paginas-v4", new Map([["/", new Response("2")]]));

  listeners.get("install")!({});
  assert.equal(getSaltos(), 1);

  const waits: Promise<unknown>[] = [];
  listeners.get("activate")!({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
  await Promise.all(waits);

  assert.equal(cacheMaps.size, 0);
  assert.equal(unregistered, 1);
});
