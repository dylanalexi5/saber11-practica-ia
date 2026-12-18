import assert from "node:assert/strict";
import test from "node:test";
import { crearAlmacenes, enTransaccion, req } from "./bd.ts";
import {
  CLAVE_STORAGE_COLA,
  CLAVE_STORAGE_SESION,
  obtenerColaLocal,
  obtenerSesionLocal,
} from "./colaOffline.ts";
import type { EntradaSalida, RespuestaLocal, SesionLocalV2 } from "./motor.ts";
import {
  calcularEsperaMs,
  contarPendientesSalida,
  desactivarSinInternetConSeguridad,
  ESPERA_INICIAL_MS,
  ESPERA_MAX_MS,
  leerEstadoSincroniaLocal,
  sincronizarSalida,
  vaciarTransicionVieja,
} from "./sincronia.ts";

function crearIDBMemoria() {
  type StoreDef = { keyPath: string | string[]; autoIncrement: boolean; seq: number; rows: Map<string, unknown> };
  const dbs = new Map<string, { version: number; stores: Map<string, StoreDef> }>();
  const claveDe = (def: StoreDef, val: Record<string, unknown>) => {
    if (Array.isArray(def.keyPath)) return JSON.stringify(def.keyPath.map((k) => val[k]));
    if (def.autoIncrement && val[def.keyPath] === undefined) {
      def.seq += 1;
      val[def.keyPath] = def.seq;
    }
    return JSON.stringify(val[def.keyPath]);
  };
  const factory = {
    open(name: string, version = 1) {
      const r = { result: null as unknown as IDBDatabase, onupgradeneeded: null as (() => void) | null, onsuccess: null as (() => void) | null };
      queueMicrotask(() => {
        let st = dbs.get(name);
        const upgrade = !st || version > st.version;
        if (!st) {
          st = { version, stores: new Map() };
          dbs.set(name, st);
        }
        const stMap = st.stores;
        r.result = {
          get objectStoreNames() {
            return { contains: (n: string) => stMap.has(n) };
          },
          createObjectStore(n: string, opts: { keyPath: string | string[]; autoIncrement?: boolean }) {
            stMap.set(n, { keyPath: opts.keyPath, autoIncrement: !!opts.autoIncrement, seq: 0, rows: new Map() });
            return { createIndex: () => {} };
          },
          transaction(names: string | string[]) {
            const lista = Array.isArray(names) ? names : [names];
            for (const n of lista) if (!stMap.has(n)) throw new Error(`Falta ${n}`);
            let pending = 0;
            let timer: ReturnType<typeof setTimeout> | null = null;
            const armar = () => {
              if (timer) clearTimeout(timer);
              timer = setTimeout(() => { if (pending === 0) tx.oncomplete?.(); }, 0);
            };
            const lanzar = <T>(fn: () => T) => {
              pending++;
              if (timer) { clearTimeout(timer); timer = null; }
              const ro = { result: undefined as T, onsuccess: null as (() => void) | null, onerror: null as (() => void) | null };
              queueMicrotask(() => {
                try { ro.result = fn(); ro.onsuccess?.(); } catch (e) { ro.onerror?.(); throw e; } finally { pending--; if (pending === 0) armar(); }
              });
              return ro as unknown as IDBRequest<T>;
            };
            armar();
            const tx = {
              oncomplete: null as (() => void) | null,
              onerror: null,
              onabort: null,
              abort() {},
              objectStore(n: string) {
                const def = stMap.get(n)!;
                return {
                  put: (v: Record<string, unknown>) => lanzar(() => { const c = structuredClone(v); def.rows.set(claveDe(def, c), c); return undefined; }),
                  get: (k: unknown) => lanzar(() => structuredClone(def.rows.get(JSON.stringify(k)))),
                  delete: (k: unknown) => lanzar(() => { def.rows.delete(JSON.stringify(k)); return undefined; }),
                  getAll: () => lanzar(() => [...def.rows.values()].map((x) => structuredClone(x))),
                  clear: () => lanzar(() => { def.rows.clear(); return undefined; }),
                  count: () => lanzar(() => def.rows.size),
                };
              },
            };
            return tx as unknown as IDBTransaction;
          },
          close() {},
        } as unknown as IDBDatabase;
        if (upgrade) r.onupgradeneeded?.();
        r.onsuccess?.();
      });
      return r as unknown as IDBOpenDBRequest;
    },
  };
  return factory as unknown as IDBFactory;
}

const P1 = "11111111-1111-4111-8111-111111111111";
const S1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const qId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const opId = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;

async function sembrarBase(idb: IDBFactory, ops: Omit<EntradaSalida, "n">[]) {
  const db = await new Promise<IDBDatabase>((ok) => {
    const r = idb.open("resaltador", 1);
    r.onupgradeneeded = () => crearAlmacenes(r.result);
    r.onsuccess = () => ok(r.result);
  });
  await enTransaccion(db, ["meta", "salida", "preguntas", "claves"], "readwrite", async (tx) => {
    await req(tx.objectStore("meta").put({ k: "motor", v: "local" }));
    await req(tx.objectStore("meta").put({ k: "perfil", v: { id: P1, name: "Sofía" } }));
    for (const op of ops) await req(tx.objectStore("salida").put(op));
  });
  db.close();
}

test("sincronizarSalida envía en lotes de 50 en orden y nunca en paralelo", async () => {
  const idb = crearIDBMemoria();
  const ops = Array.from({ length: 120 }, (_, k) => ({
    op_id: opId(k + 1),
    perfil_id: P1,
    tipo: "marca" as const,
    datos: { question_id: qId(k + 1), marca: "guardar", hecha_el: "2026-11-25T10:00:00Z" },
    creada_el: "2026-11-25T10:00:00Z",
    intentos: 0,
  }));
  await sembrarBase(idb, ops);

  const lotesRecibidos: string[][] = [];
  let enVuelo = 0;
  let maxEnVuelo = 0;
  const fetchFn = (async (_: string | URL | Request, init?: RequestInit) => {
    maxEnVuelo = Math.max(maxEnVuelo, ++enVuelo);
    await new Promise((r) => setTimeout(r, 15));
    const parsed = JSON.parse(String(init?.body)) as { ops: { op_id: string }[] };
    lotesRecibidos.push(parsed.ops.map((o) => o.op_id));
    enVuelo--;
    return Response.json({
      v: 1,
      resultados: parsed.ops.map((o) => ({ op_id: o.op_id, estado: "ok" })),
      cierres: {},
    });
  }) as typeof fetch;

  const [r1, r2] = await Promise.all([
    sincronizarSalida({ idb, fetchFn, alConfirmar: () => {} }),
    sincronizarSalida({ idb, fetchFn, alConfirmar: () => {} }),
  ]);

  assert.equal(maxEnVuelo, 1);
  assert.deepEqual(lotesRecibidos.map((l) => l.length), [50, 50, 20]);
  assert.deepEqual(lotesRecibidos.flat(), ops.map((o) => o.op_id));
  assert.equal(r1.enviadas, 120);
  assert.equal(r2.pendientes, 0);
  assert.equal(await contarPendientesSalida(idb), 0);
});

test("espera exponencial de 2s a 5min, rechazo sale de salida, y servidor corrige distinto actualiza local", async () => {
  assert.equal(calcularEsperaMs(1), ESPERA_INICIAL_MS);
  assert.equal(calcularEsperaMs(2), 4_000);
  assert.equal(calcularEsperaMs(3), 8_000);
  assert.equal(calcularEsperaMs(10), ESPERA_MAX_MS);

  const idb = crearIDBMemoria();
  const db = await new Promise<IDBDatabase>((ok) => {
    const r = idb.open("resaltador", 1);
    r.onupgradeneeded = () => crearAlmacenes(r.result);
    r.onsuccess = () => ok(r.result);
  });
  await enTransaccion(db, ["meta", "preguntas", "sesiones", "respuestas", "salida"], "readwrite", async (tx) => {
    await req(tx.objectStore("meta").put({ k: "motor", v: "local" }));
    await req(tx.objectStore("meta").put({ k: "perfil", v: { id: P1, name: "Sofía" } }));
    await req(tx.objectStore("preguntas").put({ id: qId(1) }));
    await req(tx.objectStore("preguntas").put({ id: qId(2) }));
    await req(tx.objectStore("sesiones").put({
      id: S1,
      perfil_id: P1,
      modo: "libre",
      filtros: { prueba: null, eje: null },
      question_ids: [qId(1)],
      indice: 1,
      creada_el: "2026-11-25T10:00:00Z",
      terminada_el: "2026-11-25T10:02:00Z",
      limite_s: null,
      restante: null,
      termina_en: null,
      estado: "cerrada",
      confirmada: false,
      score: 0,
    } satisfies SesionLocalV2));
    // Teléfono creía que era incorrecta (`correcta: false`).
    await req(tx.objectStore("respuestas").put({
      sesion_id: S1,
      question_id: qId(1),
      selected: "B",
      segundos: 5,
      respondida_el: "2026-11-25T10:01:00Z",
      correcta: false,
    } satisfies RespuestaLocal));
    await req(tx.objectStore("salida").put({
      op_id: opId(1),
      perfil_id: P1,
      tipo: "respuesta",
      datos: { sesion_id: S1, question_id: qId(1), selected: "B", segundos: 5, respondida_el: "2026-11-25T10:01:00Z" },
      creada_el: "2026-11-25T10:01:00Z",
      intentos: 0,
    }));
    await req(tx.objectStore("salida").put({
      op_id: opId(2),
      perfil_id: P1,
      tipo: "cierre",
      datos: { sesion_id: S1, terminada_el: "2026-11-25T10:02:00Z" },
      creada_el: "2026-11-25T10:02:00Z",
      intentos: 0,
    }));
    // Tercera op con pregunta retirada.
    await req(tx.objectStore("salida").put({
      op_id: opId(3),
      perfil_id: P1,
      tipo: "respuesta",
      datos: { sesion_id: S1, question_id: qId(2), selected: "A", segundos: 4, respondida_el: "2026-11-25T10:01:30Z" },
      creada_el: "2026-11-25T10:01:30Z",
      intentos: 0,
    }));
  });
  db.close();

  const programadas: number[] = [];
  const res500 = await sincronizarSalida({
    idb,
    fetchFn: (async () => new Response("error", { status: 500 })) as typeof fetch,
    programarReintento: (_fn, ms) => {
      programadas.push(ms);
      return 1 as unknown as ReturnType<typeof setTimeout>;
    },
    cancelarReintento: () => {},
  });
  assert.equal(res500.detenida, true);
  assert.equal(res500.pendientes, 3);
  assert.deepEqual(programadas, [2_000]);

  let confirmoEstado = false;
  const resOk = await sincronizarSalida({
    idb,
    fetchFn: (async () =>
      Response.json({
        v: 1,
        resultados: [
          { op_id: opId(1), estado: "ok" },
          { op_id: opId(2), estado: "ok" },
          { op_id: opId(3), estado: "rechazada", motivo: "retirada" },
        ],
        cierres: {
          [S1]: {
            score: 1,
            total: 1,
            porcentaje: 100,
            sin_responder: 0,
            detalle: [{ question_id: qId(1), selected: "B", correcta: "B", acerto: true }],
          },
        },
        correcciones: {
          [opId(1)]: { sesion_id: S1, question_id: qId(1), selected: "B", correcta: true, clave: "B" },
        },
      })) as typeof fetch,
    alConfirmar: () => {
      confirmoEstado = true;
    },
  });

  assert.equal(resOk.enviadas, 2);
  assert.equal(resOk.rechazadas, 1);
  assert.equal(resOk.pendientes, 0);
  assert.equal(confirmoEstado, true);
  assert.equal(leerEstadoSincroniaLocal().avisoRetirada, true);

  const dbCheck = await new Promise<IDBDatabase>((ok) => {
    const r = idb.open("resaltador", 1);
    r.onsuccess = () => ok(r.result);
  });
  const [ses, resp, pregs] = await enTransaccion(dbCheck, ["sesiones", "respuestas", "preguntas"], "readonly", (tx) =>
    Promise.all([
      req(tx.objectStore("sesiones").get(S1)) as Promise<SesionLocalV2>,
      req(tx.objectStore("respuestas").get([S1, qId(1)])) as Promise<RespuestaLocal>,
      req(tx.objectStore("preguntas").getAll()) as Promise<{ id: string }[]>,
    ]),
  );
  dbCheck.close();

  assert.equal(ses.confirmada, true);
  assert.equal(ses.score, 1);
  assert.equal(resp.correcta, true);
  assert.deepEqual(pregs.map((p) => p.id), [qId(1)]); // q2 retirada fue eliminada
});

test("401 no autorizado limpia banco/lecturas pero conserva salida, sesiones y respuestas", async () => {
  const idb = crearIDBMemoria();
  const db = await new Promise<IDBDatabase>((ok) => {
    const r = idb.open("resaltador", 1);
    r.onupgradeneeded = () => crearAlmacenes(r.result);
    r.onsuccess = () => ok(r.result);
  });
  await enTransaccion(db, ["meta", "preguntas", "claves", "sesiones", "respuestas", "salida"], "readwrite", async (tx) => {
    await req(tx.objectStore("meta").put({ k: "motor", v: "local" }));
    await req(tx.objectStore("meta").put({ k: "perfil", v: { id: P1, name: "Sofía" } }));
    await req(tx.objectStore("meta").put({ k: "paquete", v: { version: "v1" } }));
    await req(tx.objectStore("preguntas").put({ id: qId(1) }));
    await req(tx.objectStore("claves").put({ id: qId(1), clave: "A", explicacion: null }));
    await req(tx.objectStore("sesiones").put({ id: S1, perfil_id: P1, estado: "abierta" }));
    await req(tx.objectStore("respuestas").put({ sesion_id: S1, question_id: qId(1), selected: "A" }));
    await req(tx.objectStore("salida").put({
      op_id: opId(1),
      perfil_id: P1,
      tipo: "respuesta",
      datos: { sesion_id: S1, question_id: qId(1), selected: "A", segundos: 5, respondida_el: "2026-11-25T10:00:00Z" },
      creada_el: "2026-11-25T10:00:00Z",
      intentos: 0,
    }));
  });
  db.close();

  const res = await sincronizarSalida({
    idb,
    fetchFn: (async () => new Response(JSON.stringify({ error: "no autorizado" }), { status: 401 })) as typeof fetch,
  });
  assert.equal(res.detenida, true);
  assert.equal(res.pendientes, 1);
  assert.equal(leerEstadoSincroniaLocal().requiereAcceso, "codigo");
  assert.equal(await contarPendientesSalida(idb), 1);

  const dbDespues = await new Promise<IDBDatabase>((ok) => {
    const r = idb.open("resaltador", 1);
    r.onsuccess = () => ok(r.result);
  });
  const [nPreg, nClav, nSes, nResp] = await enTransaccion(
    dbDespues,
    ["preguntas", "claves", "sesiones", "respuestas"],
    "readonly",
    (tx) =>
      Promise.all([
        req(tx.objectStore("preguntas").count()),
        req(tx.objectStore("claves").count()),
        req(tx.objectStore("sesiones").count()),
        req(tx.objectStore("respuestas").count()),
      ]),
  );
  dbDespues.close();
  assert.equal(nPreg, 0);
  assert.equal(nClav, 0);
  assert.equal(nSes, 1);
  assert.equal(nResp, 1);
});

test("vaciarTransicionVieja vacía icfes_cola_respuestas y cierra icfes_sesion_activa antes de activar motor", async () => {
  const datos = new Map<string, string>();
  const g = globalThis as Record<string, unknown>;
  const fetchReal = globalThis.fetch;
  g.window = {};
  g.localStorage = {
    getItem: (k: string) => datos.get(k) ?? null,
    setItem: (k: string, v: string) => void datos.set(k, v),
    removeItem: (k: string) => void datos.delete(k),
  };

  try {
    datos.set(
      CLAVE_STORAGE_COLA,
      JSON.stringify([{ id: qId(1), selected: "B", session_id: S1, seconds: 6, enqueued_at: 1000 }]),
    );
    datos.set(
      CLAVE_STORAGE_SESION,
      JSON.stringify({
        sessionId: S1,
        modo: "practica",
        questions: [{ id: qId(1) }],
        indice: 1,
        hechas: [],
        restante: null,
        termina_en: null,
        guardadaEn: Date.now(),
      }),
    );

    // Sin red: no vacía y bloquea transición.
    g.fetch = async () => {
      throw new TypeError("sin red");
    };
    const rOffline = await vaciarTransicionVieja();
    assert.equal(rOffline.lista, false);
    assert.equal(obtenerColaLocal().length, 1);
    assert.notEqual(obtenerSesionLocal(), null);

    // Con red: envía /api/answers y luego PATCH /api/sesiones.
    const llamadas: string[] = [];
    const fetchOk = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = String(input);
      llamadas.push(`${init?.method ?? "GET"} ${u}`);
      if (u === "/api/answers") return Response.json({ persistida: true });
      if (u === "/api/sesiones") return Response.json({ score: 1, total: 1, detalle: [] });
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    g.fetch = fetchOk;

    const rOk = await vaciarTransicionVieja({ fetchFn: fetchOk });
    assert.equal(rOk.lista, true);
    assert.equal(rOk.sincronizoAlgo, true);
    assert.equal(obtenerColaLocal().length, 0);
    assert.equal(obtenerSesionLocal(), null);
    assert.deepEqual(llamadas, ["POST /api/answers", "PATCH /api/sesiones", "GET /api/progreso"]);
  } finally {
    globalThis.fetch = fetchReal;
    delete g.window;
    delete g.localStorage;
  }
});

test("desactivarSinInternetConSeguridad no borra con pendientes sin red; con red envía primero y luego borra", async () => {
  const mem = crearIDBMemoria();
  const datos = new Map<string, string>([["icfes_sin_internet", "si"]]);
  const storageLocal = {
    getItem: (k: string) => datos.get(k) ?? null,
    setItem: (k: string, v: string) => { datos.set(k, v); },
  };
  const cacheMap = new Map<string, Response>([["https://cdn/f1.webp", new Response("img")]]);
  const cachesMock = {
    async open() { return cacheMap as unknown as Cache; },
    async delete(k: string) { return k === "figuras-paq" ? (cacheMap.clear(), true) : false; },
  } as unknown as CacheStorage;

  const db = await new Promise<IDBDatabase>((ok) => {
    const r = mem.open("resaltador", 1);
    r.onupgradeneeded = () => crearAlmacenes(r.result);
    r.onsuccess = () => ok(r.result);
  });
  await enTransaccion(db, ["meta", "preguntas", "claves", "salida"], "readwrite", async (tx) => {
    await req(tx.objectStore("meta").put({ k: "motor", v: "local" }));
    await req(tx.objectStore("meta").put({ k: "perfil", v: { id: "p1", name: "Sofía" } }));
    await req(tx.objectStore("meta").put({ k: "paquete", v: { version: "v1", total_preguntas: 1, total_figuras: 1, figuras_listas: 1 } }));
    await req(tx.objectStore("preguntas").put({ id: qId(1) }));
    await req(tx.objectStore("claves").put({ id: qId(1), clave: "A", explicacion: null }));
    await req(tx.objectStore("salida").put({
      op_id: "op-pend",
      perfil_id: "p1",
      tipo: "respuesta",
      datos: { session_id: S1, question_id: qId(1), selected: "A", seconds: 5 },
      creada_el: "2026-11-26T10:00:00Z",
      intentos: 0,
    }));
  });

  // 1) Sin internet: bloquea y avisa que hay 1 pendiente; conserva salida y banco.
  const resOffline = await desactivarSinInternetConSeguridad({
    idb: mem,
    caches: cachesMock,
    storageLocal,
    online: () => false,
    fetchFn: (async () => { throw new Error("sin red"); }) as typeof fetch,
  });
  assert.deepEqual(resOffline, { ok: false, pendientes: 1 });
  assert.equal(datos.get("icfes_sin_internet"), "si");
  assert.equal(await contarPendientesSalida(mem), 1);

  const nPregOffline = await enTransaccion(db, ["preguntas"], "readonly", (tx) => req(tx.objectStore("preguntas").count()));
  assert.equal(nPregOffline, 1);
  assert.equal(cacheMap.size, 1);

  // 2) Con internet: envía /api/sync primero, y solo después desactiva y borra banco/imágenes.
  const llamadas: string[] = [];
  const resOnline = await desactivarSinInternetConSeguridad({
    idb: mem,
    caches: cachesMock,
    storageLocal,
    online: () => true,
    fetchFn: (async (input: string | URL | Request) => {
      const u = String(input);
      llamadas.push(u);
      if (u === "/api/sync") {
        return Response.json({ v: 1, resultados: [{ op_id: "op-pend", estado: "ok" }] });
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch,
  });
  assert.deepEqual(resOnline, { ok: true, pendientes: 0 });
  assert.equal(llamadas[0], "/api/sync");
  assert.equal(datos.get("icfes_sin_internet"), "no");
  assert.equal(await contarPendientesSalida(mem), 0);

  const nPregOnline = await enTransaccion(db, ["preguntas"], "readonly", (tx) => req(tx.objectStore("preguntas").count()));
  assert.equal(nPregOnline, 0);
  assert.equal(cacheMap.size, 0);
  db.close();
});
