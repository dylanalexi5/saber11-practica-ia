import assert from "node:assert/strict";
import test from "node:test";
import { contarAlmacen, leerMeta } from "./bd.ts";
import {
  activarSinInternet,
  CACHE_FIGURAS_PAQ,
  descargarPaquete,
  guardarPreferenciaSinInternet,
  leerEstadoPaqueteLocal,
  leerPreferenciaSinInternet,
  refrescarEstadoPaquete,
  requiereConfirmarDatos,
  sincronizarPaqueteSiConviene,
  suscribirPaquete,
  textoAntiguedad,
  validarPaquete,
  type EntornoPaquete,
} from "./paquete.ts";

// Doble mínimo en memoria de IndexedDB y CacheStorage para probar `lib/paquete.ts` sin navegador.
function crearEntornoPrueba() {
  const stores = new Map<string, Map<string, unknown>>([
    ["meta", new Map()],
    ["preguntas", new Map()],
    ["claves", new Map()],
    ["sesiones", new Map()],
    ["respuestas", new Map()],
    ["hechas", new Map()],
    ["repaso", new Map()],
    ["salida", new Map()],
  ]);
  const keyPaths: Record<string, string | string[]> = {
    meta: "k",
    preguntas: "id",
    claves: "id",
    sesiones: "id",
    respuestas: ["sesion_id", "question_id"],
    hechas: "question_id",
    repaso: "question_id",
    salida: "n",
  };
  const keyOf = (store: string, v: Record<string, unknown>) => {
    const kp = keyPaths[store];
    return JSON.stringify(Array.isArray(kp) ? kp.map((k) => v[k]) : v[kp]);
  };
  const txEscritura: string[][] = [];
  const idb = {
    open() {
      const req = { result: null as unknown as IDBDatabase, onupgradeneeded: null as (() => void) | null, onsuccess: null as (() => void) | null };
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => true },
          transaction(names: string | string[], mode: IDBTransactionMode) {
            if (mode === "readwrite") txEscritura.push(Array.isArray(names) ? names : [names]);
            const tx = {
              oncomplete: null as (() => void) | null,
              onerror: null,
              onabort: null,
              abort() {},
              objectStore(n: string) {
                const m = stores.get(n)!;
                const lanzar = <T>(f: () => T) => {
                  const r = { result: undefined as T, onsuccess: null as (() => void) | null, onerror: null };
                  queueMicrotask(() => { r.result = f(); r.onsuccess?.(); });
                  return r as unknown as IDBRequest<T>;
                };
                return {
                  put: (v: Record<string, unknown>) => lanzar(() => { m.set(keyOf(n, v), structuredClone(v)); return undefined; }),
                  get: (k: unknown) => lanzar(() => structuredClone(m.get(JSON.stringify(k)))),
                  delete: (k: unknown) => lanzar(() => { m.delete(JSON.stringify(k)); return undefined; }),
                  getAll: () => lanzar(() => [...m.values()].map((x) => structuredClone(x))),
                  clear: () => lanzar(() => { m.clear(); return undefined; }),
                  count: () => lanzar(() => m.size),
                };
              },
            };
            setTimeout(() => tx.oncomplete?.(), 2);
            return tx as unknown as IDBTransaction;
          },
          close() {},
        } as unknown as IDBDatabase;
        req.onsuccess?.();
      });
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  const cacheMaps = new Map<string, Map<string, Response>>();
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
    async delete(nombre: string) {
      return cacheMaps.delete(nombre);
    },
  } as unknown as CacheStorage;

  const lsMap = new Map<string, string>();
  const storageLocal = {
    getItem: (k: string) => lsMap.get(k) ?? null,
    setItem: (k: string, v: string) => { lsMap.set(k, v); },
  };
  return { idb, caches, storageLocal, stores, cacheMaps, txEscritura };
}

test("descargarPaquete excluye sealed, guarda atómicamente, pide persist() y reanuda figuras de 6 en 6", async () => {
  const env = crearEntornoPrueba();
  const urls = Array.from({ length: 8 }, (_, k) => `https://cdn/f${k}.webp`);
  let persistCalls = 0;
  let fallarUnaFigura = true;
  const fetchOpts: (RequestInit | undefined)[] = [];

  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const u = String(input);
    if (u === "/api/paquete") {
      return new Response(
        JSON.stringify({
          v: 1,
          version: "sha-v1",
          generado_el: "2026-11-25T10:00:00Z",
          preguntas: [
            { id: "q1", stem_md: "Ok", sealed: false, clave: "A" },
            { id: "q2", stem_md: "Sellada", sealed: true },
          ],
          claves: { q1: { clave: "A", explicacion: null }, q2: { clave: "B", explicacion: null } },
          ejes: { "mat.c1": "Interpretación" },
          figuras: urls,
          originales: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    fetchOpts.push(init);
    if (fallarUnaFigura && u.endsWith("f7.webp")) {
      fallarUnaFigura = false;
      throw new Error("red cortada");
    }
    return new Response("img", { status: 200 });
  }) as typeof fetch;

  const entorno: EntornoPaquete = {
    fetchFn,
    idb: env.idb,
    caches: env.caches,
    storage: { persist: async () => { persistCalls++; return true; } } as unknown as StorageManager,
    storageLocal: env.storageLocal,
    ahora: () => new Date("2026-11-25T12:00:00Z"),
  };

  // Primera pasada: baja el paquete, persiste, pero se corta en f7.webp (queda pausado, no listo).
  const r1 = await descargarPaquete({ entorno });
  assert.equal(r1.fase, "pausado");
  assert.equal(r1.meta?.total_preguntas, 1);
  assert.equal(r1.faltanFiguras, 1);
  assert.equal(r1.avisoListo, false);
  assert.equal(persistCalls, 1);
  assert.equal(await contarAlmacen("preguntas", env.idb), 1);
  assert.equal(await contarAlmacen("claves", env.idb), 1);

  const qGuardada = [...env.stores.get("preguntas")!.values()][0] as Record<string, unknown>;
  assert.equal("clave" in qGuardada, false);
  assert.equal("sealed" in qGuardada, false);
  assert.equal(fetchOpts[0]?.mode, "cors");

  // Segunda pasada con 304: no reescribe IndexedDB, pero completa la figura faltante sin re-bajar las 7 ya guardadas.
  let llamadas304 = 0;
  let figurasPedidasEnReanudacion = 0;
  const fetchReanudar = (async (input: string | URL | Request) => {
    const u = String(input);
    if (u === "/api/paquete") {
      llamadas304++;
      return new Response(null, { status: 304 });
    }
    figurasPedidasEnReanudacion++;
    return new Response("img", { status: 200 });
  }) as typeof fetch;

  const r2 = await descargarPaquete({ entorno: { ...entorno, fetchFn: fetchReanudar } });
  assert.equal(llamadas304, 1);
  assert.equal(figurasPedidasEnReanudacion, 1);
  assert.equal(r2.faltanFiguras, 0);
  assert.equal(env.cacheMaps.get(CACHE_FIGURAS_PAQ)?.size, 8);
});

test("descarga cortada o corrupta no reemplaza el paquete válido previo", async () => {
  const env = crearEntornoPrueba();
  const okFetch = (async () =>
    new Response(
      JSON.stringify({
        v: 1,
        version: "v1",
        generado_el: "2026-11-25T00:00:00Z",
        preguntas: [{ id: "q1" }],
        claves: { q1: { clave: "A", explicacion: null } },
        ejes: {},
        figuras: [],
        originales: [],
      }),
      { status: 200 },
    )) as typeof fetch;
  await descargarPaquete({ entorno: { fetchFn: okFetch, idb: env.idb, caches: env.caches, storageLocal: env.storageLocal } });

  const rotoFetch = (async () => new Response("{json roto", { status: 200 })) as typeof fetch;
  const r = await descargarPaquete({ entorno: { fetchFn: rotoFetch, idb: env.idb, caches: env.caches, storageLocal: env.storageLocal } });
  assert.equal(r.meta?.version, "v1");
  assert.equal((await leerMeta<{ version: string }>("paquete", env.idb))?.version, "v1");
});

test("datos móviles piden confirmación una vez y textoAntiguedad formatea días", async () => {
  const env = crearEntornoPrueba();
  assert.equal(requiereConfirmarDatos({ connection: { type: "cellular" }, storageLocal: env.storageLocal }), true);
  assert.equal(requiereConfirmarDatos({ connection: { type: "wifi" }, storageLocal: env.storageLocal }), false);

  const okFetch = (async () =>
    new Response(
      JSON.stringify({
        v: 1,
        version: "v1",
        generado_el: "2026-11-25T00:00:00Z",
        preguntas: [{ id: "q1" }],
        claves: { q1: { clave: "A", explicacion: null } },
        ejes: {},
        figuras: [],
        originales: [],
      }),
      { status: 200 },
    )) as typeof fetch;

  // Sin aceptar datos no llama a la red.
  let redLlamada = false;
  await descargarPaquete({
    entorno: {
      fetchFn: (async () => { redLlamada = true; return okFetch("/api/paquete"); }) as typeof fetch,
      idb: env.idb,
      caches: env.caches,
      storageLocal: env.storageLocal,
      connection: { type: "cellular" },
    },
  });
  assert.equal(redLlamada, false);

  // Al aceptar una vez, queda recordado.
  await descargarPaquete({
    aceptarDatos: true,
    entorno: {
      fetchFn: okFetch,
      idb: env.idb,
      caches: env.caches,
      storageLocal: env.storageLocal,
      connection: { type: "cellular" },
    },
  });
  assert.equal(requiereConfirmarDatos({ connection: { type: "cellular" }, storageLocal: env.storageLocal }), false);
  assert.equal(textoAntiguedad("2026-11-23T00:00:00Z", new Date("2026-11-25T12:00:00Z")), "hace 2 días");
  assert.equal(textoAntiguedad("2026-11-25T08:00:00Z", new Date("2026-11-25T12:00:00Z")), "hoy");
});

test("sincronizarPaqueteSiConviene con motor servidor no descarga /api/paquete", async () => {
  const env = crearEntornoPrueba();
  let pidioPaquete = false;
  const fetchFn = (async (input: string | URL | Request) => {
    const u = String(input);
    if (u === "/api/estado") {
      return new Response(JSON.stringify({ v: 1, motor: "servidor", paquete_version: null }), { status: 200 });
    }
    if (u === "/api/paquete") pidioPaquete = true;
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  await sincronizarPaqueteSiConviene({ fetchFn, idb: env.idb, caches: env.caches, storageLocal: env.storageLocal });
  assert.equal(pidioPaquete, false);
  assert.equal(await contarAlmacen("preguntas", env.idb), 0);
  assert.equal((leerEstadoPaqueteLocal() as { motor?: string | null }).motor, "servidor");
});

test("preguntas, claves, meta, figuras_urls y ejes se escriben en una sola transacción", async () => {
  const env = crearEntornoPrueba();
  const okFetch = (async () =>
    new Response(
      JSON.stringify({
        v: 1,
        version: "v-tx",
        generado_el: "2026-11-25T00:00:00Z",
        preguntas: [{ id: "q1" }],
        claves: { q1: { clave: "A", explicacion: null } },
        ejes: { "mat.c1": "Interpretación" },
        figuras: [],
        originales: [],
      }),
      { status: 200 },
    )) as typeof fetch;

  await descargarPaquete({ entorno: { fetchFn: okFetch, idb: env.idb, caches: env.caches, storageLocal: env.storageLocal } });
  assert.equal(env.txEscritura.length, 1);
  assert.deepEqual(await leerMeta("figuras_urls", env.idb), []);
  assert.deepEqual(await leerMeta("ejes", env.idb), { "mat.c1": "Interpretación" });
});

test("validarPaquete rechaza cero preguntas o una pregunta sin clave y conserva el banco anterior", async () => {
  assert.equal(
    validarPaquete({
      v: 1,
      version: "v0",
      generado_el: "2026-11-25T00:00:00Z",
      preguntas: [],
      claves: {},
      figuras: [],
    }),
    null,
  );
  assert.equal(
    validarPaquete({
      v: 1,
      version: "v-sin",
      generado_el: "2026-11-25T00:00:00Z",
      preguntas: [{ id: "q1" }],
      claves: {},
      figuras: [],
    }),
    null,
  );
  const env = crearEntornoPrueba();
  const baseFetch = (async () =>
    new Response(
      JSON.stringify({
        v: 1,
        version: "v-bueno",
        generado_el: "2026-11-25T00:00:00Z",
        preguntas: [{ id: "q1" }],
        claves: { q1: { clave: "A", explicacion: null } },
        ejes: {},
        figuras: [],
        originales: [],
      }),
      { status: 200 },
    )) as typeof fetch;

  await descargarPaquete({ entorno: { fetchFn: baseFetch, idb: env.idb, caches: env.caches, storageLocal: env.storageLocal } });

  const ceroFetch = (async () =>
    new Response(
      JSON.stringify({
        v: 1,
        version: "v-cero",
        generado_el: "2026-11-25T00:01:00Z",
        preguntas: [],
        claves: {},
        ejes: {},
        figuras: [],
        originales: [],
      }),
      { status: 200 },
    )) as typeof fetch;

  const rCero = await descargarPaquete({
    entorno: { fetchFn: ceroFetch, idb: env.idb, caches: env.caches, storageLocal: env.storageLocal },
  });
  assert.equal(rCero.meta?.version, "v-bueno");
  assert.equal(await contarAlmacen("preguntas", env.idb), 1);

  const sinClaveFetch = (async () =>
    new Response(
      JSON.stringify({
        v: 1,
        version: "v-sin-clave",
        generado_el: "2026-11-25T00:02:00Z",
        preguntas: [{ id: "q1" }, { id: "q2" }],
        claves: { q1: { clave: "A", explicacion: null } },
        ejes: {},
        figuras: [],
        originales: [],
      }),
      { status: 200 },
    )) as typeof fetch;

  const rSinClave = await descargarPaquete({
    entorno: { fetchFn: sinClaveFetch, idb: env.idb, caches: env.caches, storageLocal: env.storageLocal },
  });
  assert.equal(rSinClave.meta?.version, "v-bueno");
  assert.equal(await contarAlmacen("preguntas", env.idb), 1);
  assert.equal((await leerMeta<{ version: string }>("paquete", env.idb))?.version, "v-bueno");
});

test("sincronizarPaqueteSiConviene coalesca llamadas simultáneas y recién hechas (Telefono + Progreso)", async () => {
  const env = crearEntornoPrueba();
  let llamadasEstado = 0;
  const fetchFn = (async (input: string | URL | Request) => {
    const u = String(input);
    if (u === "/api/estado") {
      llamadasEstado++;
      await new Promise((r) => setTimeout(r, 15));
      return new Response(JSON.stringify({ v: 1, motor: "servidor", paquete_version: null }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  const ahora = () => new Date("2026-11-25T12:00:00Z");
  await Promise.all([
    sincronizarPaqueteSiConviene({ fetchFn, idb: env.idb, caches: env.caches, storageLocal: env.storageLocal, ahora }),
    sincronizarPaqueteSiConviene({ fetchFn, idb: env.idb, caches: env.caches, storageLocal: env.storageLocal, ahora }),
  ]);
  // Si Progreso termina de leer IDB 1ms después de que Telefono terminó /api/estado, tampoco repite al instante.
  await sincronizarPaqueteSiConviene({
    fetchFn,
    idb: env.idb,
    caches: env.caches,
    storageLocal: env.storageLocal,
    ahora: () => new Date("2026-11-25T12:00:01Z"),
  });
  assert.equal(llamadasEstado, 1);
});

test("401 no autorizado borra banco y figuras-paq pero conserva salida/sesiones/respuestas; sin perfil y red no borran", async () => {
  async function sembrarEnv() {
    const env = crearEntornoPrueba();
    const okFetch = (async (input: string | URL | Request) => {
      const u = String(input);
      if (u === "/api/paquete") {
        return new Response(
          JSON.stringify({
            v: 1,
            version: "v-seguro",
            generado_el: "2026-11-25T00:00:00Z",
            preguntas: [{ id: "q1" }],
            claves: { q1: { clave: "A", explicacion: null } },
            ejes: { "mat.c1": "Eje" },
            figuras: ["https://cdn/fig.webp"],
            originales: [],
          }),
          { status: 200 },
        );
      }
      return new Response("img", { status: 200 });
    }) as typeof fetch;

    await descargarPaquete({ entorno: { fetchFn: okFetch, idb: env.idb, caches: env.caches, storageLocal: env.storageLocal } });
    env.stores.get("sesiones")!.set('"s1"', { id: "s1", estado: "abierta" });
    env.stores.get("respuestas")!.set('["s1","q1"]', { sesion_id: "s1", question_id: "q1", selected: "A" });
    env.stores.get("salida")!.set("1", { n: 1, op_id: "op1" });
    return env;
  }

  // 1) 401 "sin perfil" no borra nada.
  const envPerfil = await sembrarEnv();
  await sincronizarPaqueteSiConviene(
    {
      fetchFn: (async () => new Response(JSON.stringify({ error: "sin perfil" }), { status: 401 })) as typeof fetch,
      idb: envPerfil.idb,
      caches: envPerfil.caches,
      storageLocal: envPerfil.storageLocal,
    },
    { forzar: true },
  );
  assert.equal(await contarAlmacen("preguntas", envPerfil.idb), 1);
  assert.equal(await contarAlmacen("claves", envPerfil.idb), 1);
  assert.equal((await leerMeta<{ version: string }>("paquete", envPerfil.idb))?.version, "v-seguro");
  assert.equal(envPerfil.cacheMaps.get(CACHE_FIGURAS_PAQ)?.size, 1);

  // 2) Error de red no borra nada.
  await sincronizarPaqueteSiConviene(
    {
      fetchFn: (async () => { throw new Error("sin red"); }) as typeof fetch,
      idb: envPerfil.idb,
      caches: envPerfil.caches,
      storageLocal: envPerfil.storageLocal,
    },
    { forzar: true },
  );
  assert.equal(await contarAlmacen("preguntas", envPerfil.idb), 1);
  assert.equal(envPerfil.cacheMaps.get(CACHE_FIGURAS_PAQ)?.size, 1);

  // 3) 401 "no autorizado" en /api/estado borra preguntas, claves, meta del paquete y figuras-paq; conserva salida/sesiones/respuestas.
  await sincronizarPaqueteSiConviene(
    {
      fetchFn: (async () => new Response(JSON.stringify({ error: "no autorizado" }), { status: 401 })) as typeof fetch,
      idb: envPerfil.idb,
      caches: envPerfil.caches,
      storageLocal: envPerfil.storageLocal,
    },
    { forzar: true },
  );
  assert.equal(await contarAlmacen("preguntas", envPerfil.idb), 0);
  assert.equal(await contarAlmacen("claves", envPerfil.idb), 0);
  assert.equal(await leerMeta("paquete", envPerfil.idb), null);
  assert.equal(await leerMeta("figuras_urls", envPerfil.idb), null);
  assert.equal(await leerMeta("ejes", envPerfil.idb), null);
  assert.equal(envPerfil.cacheMaps.has(CACHE_FIGURAS_PAQ), false);
  assert.equal(envPerfil.stores.get("salida")?.size, 1);
  assert.equal(envPerfil.stores.get("sesiones")?.size, 1);
  assert.equal(envPerfil.stores.get("respuestas")?.size, 1);

  // 4) 401 "no autorizado" también limpia cuando ocurre directo en /api/paquete.
  const envPaq = await sembrarEnv();
  const r401 = await descargarPaquete({
    entorno: {
      fetchFn: (async () => new Response(JSON.stringify({ error: "no autorizado" }), { status: 401 })) as typeof fetch,
      idb: envPaq.idb,
      caches: envPaq.caches,
      storageLocal: envPaq.storageLocal,
    },
  });
  assert.equal(r401.fase, "vacio");
  assert.equal(r401.meta, null);
  assert.equal(await contarAlmacen("preguntas", envPaq.idb), 0);
  assert.equal(envPaq.cacheMaps.has(CACHE_FIGURAS_PAQ), false);
  assert.equal(envPaq.stores.get("salida")?.size, 1);
});

test("si el código vence durante la descarga de figuras o en paralelo, no queda banco a medias", async () => {
  const env = crearEntornoPrueba();
  env.stores.get("salida")!.set("1", { n: 1, op_id: "op-1", tipo: "respuesta" });
  const urls = ["https://cdn/f1.webp", "https://cdn/f2.webp"];

  const fetchVenceEnFigura = (async (input: string | URL | Request) => {
    const u = String(input);
    if (u === "/api/paquete") {
      return new Response(
        JSON.stringify({
          v: 1,
          version: "v-medias",
          generado_el: "2026-11-25T00:00:00Z",
          preguntas: [{ id: "q1" }],
          claves: { q1: { clave: "A", explicacion: null } },
          ejes: {},
          figuras: urls,
          originales: [],
        }),
        { status: 200 },
      );
    }
    if (u.endsWith("f2.webp")) {
      return new Response(JSON.stringify({ error: "no autorizado" }), { status: 401 });
    }
    return new Response("img", { status: 200 });
  }) as typeof fetch;

  const r = await descargarPaquete({
    entorno: { fetchFn: fetchVenceEnFigura, idb: env.idb, caches: env.caches, storageLocal: env.storageLocal },
  });
  assert.equal(r.fase, "vacio");
  assert.equal(r.meta, null);
  assert.equal(await contarAlmacen("preguntas", env.idb), 0);
  assert.equal(await contarAlmacen("claves", env.idb), 0);
  assert.equal(await leerMeta("paquete", env.idb), null);
  assert.equal(env.cacheMaps.has(CACHE_FIGURAS_PAQ), false);
  assert.equal(env.stores.get("salida")?.size, 1);
});

test("refrescarEstadoPaquete no pisa una descarga en curso y error deja fase error", async () => {
  const env = crearEntornoPrueba();
  let liberar!: (r: Response) => void;
  const lentoFetch = (() => new Promise<Response>((res) => { liberar = res; })) as typeof fetch;

  const promesa = descargarPaquete({
    entorno: { fetchFn: lentoFetch, idb: env.idb, caches: env.caches, storageLocal: env.storageLocal },
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(leerEstadoPaqueteLocal().fase, "descargando");

  const durante = await refrescarEstadoPaquete({ idb: env.idb, caches: env.caches, storageLocal: env.storageLocal });
  assert.equal(durante.fase, "descargando");
  assert.equal(leerEstadoPaqueteLocal().fase, "descargando");

  liberar(new Response("boom", { status: 500 }));
  const final = await promesa;
  assert.equal(final.fase, "error");
});

test("MOTOR_LOCAL=1 no descarga sin aceptación; al aceptar reporta progreso real y oculta avisoListo", async () => {
  const env = crearEntornoPrueba();
  const urls = Array.from({ length: 8 }, (_, k) => `https://cdn/img${k}.webp`);
  let pidioPaquete = false;
  const fetchFn = (async (input: string | URL | Request) => {
    const u = String(input);
    if (u === "/api/estado") {
      return new Response(JSON.stringify({ v: 1, motor: "local", paquete_version: "v-opt" }), { status: 200 });
    }
    if (u === "/api/paquete") {
      pidioPaquete = true;
      return new Response(
        JSON.stringify({
          v: 1,
          version: "v-opt",
          generado_el: "2026-11-26T10:00:00Z",
          preguntas: [{ id: "q1" }],
          claves: { q1: { clave: "A", explicacion: null } },
          ejes: {},
          figuras: urls,
          originales: [],
        }),
        { status: 200 },
      );
    }
    return new Response("img", { status: 200 });
  }) as typeof fetch;

  const entorno: EntornoPaquete = {
    fetchFn,
    idb: env.idb,
    caches: env.caches,
    storageLocal: env.storageLocal,
    duracionAvisoMs: 30,
  };

  // Sin preferencia ("null") ni al declinar ("no") descarga el paquete.
  await sincronizarPaqueteSiConviene(entorno, { forzar: true });
  assert.equal(pidioPaquete, false);
  assert.equal(leerPreferenciaSinInternet(entorno), null);

  guardarPreferenciaSinInternet("no", entorno);
  await sincronizarPaqueteSiConviene(entorno, { forzar: true });
  assert.equal(pidioPaquete, false);
  assert.equal(leerPreferenciaSinInternet(entorno), "no");

  // Al activar reporta avances intermedios de imágenes (0 -> 6 -> 8 de 8) y avisoListo auto-ocultable.
  const avances: string[] = [];
  const off = suscribirPaquete(() => {
    const s = leerEstadoPaqueteLocal();
    if (s.fase === "descargando" && s.progreso) {
      avances.push(`${s.progreso.etapa}:${s.progreso.listas}/${s.progreso.total}`);
    }
  });
  await activarSinInternet(entorno);
  off();

  assert.equal(pidioPaquete, true);
  assert.equal(leerPreferenciaSinInternet(entorno), "si");
  assert.ok(avances.includes("figuras:0/8"));
  assert.ok(avances.includes("figuras:6/8"));
  assert.ok(avances.includes("figuras:8/8"));
  assert.equal(leerEstadoPaqueteLocal().fase, "listo");
  assert.equal(leerEstadoPaqueteLocal().avisoListo, true);

  await new Promise((r) => setTimeout(r, 50));
  assert.equal(leerEstadoPaqueteLocal().avisoListo, false);
});

test("primera activación exige 95 % de imágenes; luego reintenta faltantes en silencio y actualizaciones a medias no desactivan", async () => {
  const env = crearEntornoPrueba();
  const urls20 = Array.from({ length: 20 }, (_, k) => `https://cdn/p${k}.webp`);
  let fallarSet = new Set(["https://cdn/p18.webp", "https://cdn/p19.webp"]); // 18/20 = 90 % (< 95 %)
  let versionActual = "v1";

  const fetchFn = (async (input: string | URL | Request) => {
    const u = String(input);
    if (u === "/api/estado") {
      return new Response(JSON.stringify({ v: 1, motor: "local", paquete_version: versionActual }), { status: 200 });
    }
    if (u === "/api/paquete") {
      if (versionActual === "v2-rota") return new Response("error", { status: 500 });
      return new Response(
        JSON.stringify({
          v: 1,
          version: versionActual,
          generado_el: "2026-11-26T10:00:00Z",
          preguntas: [{ id: "q1" }],
          claves: { q1: { clave: "A", explicacion: null } },
          ejes: {},
          figuras: urls20,
          originales: [],
        }),
        { status: 200 },
      );
    }
    if (fallarSet.has(u)) throw new Error("imagen falló");
    return new Response("img", { status: 200 });
  }) as typeof fetch;

  const entorno: EntornoPaquete = {
    fetchFn,
    idb: env.idb,
    caches: env.caches,
    storageLocal: env.storageLocal,
    duracionAvisoMs: 0,
  };

  // 1) 18/20 (90 %) -> NO activa todavía (queda pausado).
  await activarSinInternet(entorno);
  assert.equal(leerEstadoPaqueteLocal().fase, "pausado");
  assert.equal(leerEstadoPaqueteLocal().faltanFiguras, 2);
  assert.equal(leerEstadoPaqueteLocal().avisoListo, false);
  assert.equal(await leerMeta<boolean>("motor_activado", env.idb), null);

  // 2) 19/20 (95 %) -> SÍ activa por primera vez aunque falte 1 imagen.
  fallarSet = new Set(["https://cdn/p19.webp"]);
  await sincronizarPaqueteSiConviene(entorno, { forzar: true });
  assert.equal(leerEstadoPaqueteLocal().fase, "listo");
  assert.equal(leerEstadoPaqueteLocal().faltanFiguras, 1);
  assert.equal(leerEstadoPaqueteLocal().avisoListo, true);
  assert.equal(await leerMeta<boolean>("motor_activado", env.idb), true);

  // 3) Al recuperarse la imagen faltante, la reintenta en silencio (sin mostrar barra ni avisoListo).
  fallarSet = new Set();
  const vioDescargandoSilenciosa: string[] = [];
  const off = suscribirPaquete(() => vioDescargandoSilenciosa.push(leerEstadoPaqueteLocal().fase));
  await sincronizarPaqueteSiConviene(entorno, { forzar: true });
  off();
  assert.equal(leerEstadoPaqueteLocal().fase, "listo");
  assert.equal(leerEstadoPaqueteLocal().faltanFiguras, 0);
  assert.equal(leerEstadoPaqueteLocal().avisoListo, false);
  assert.equal(vioDescargandoSilenciosa.includes("descargando"), false);

  // 4) Ya activado, si llega v2 y falla /api/paquete, conserva v1 y sigue activado.
  versionActual = "v2-rota";
  await sincronizarPaqueteSiConviene(entorno, { forzar: true });
  assert.equal(leerEstadoPaqueteLocal().fase, "listo");
  assert.equal((await leerMeta<{ version: string }>("paquete", env.idb))?.version, "v1");
  assert.equal(await leerMeta<boolean>("motor_activado", env.idb), true);
});
