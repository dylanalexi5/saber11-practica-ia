import assert from "node:assert/strict";
import test from "node:test";
import { crearAlmacenes, enTransaccion, req } from "./bd.ts";
import {
  aplicarEstado,
  cambiar,
  cerrar,
  crearSesion,
  descartarSesionActiva,
  estadoMotorLocal,
  incluirQuitadas,
  pausar,
  preguntasDe,
  progresoLocal,
  reanudarSimulacro,
  repasoPendiente,
  responder,
  sesionReanudable,
  type EntradaSalida,
  type EstadoServidor,
  type RegistroHecha,
  type RegistroRepaso,
  type RespuestaLocal,
  type SesionLocalV2,
} from "./motor.ts";
import type { PreguntaPaquete } from "./paqueteDatos.ts";
import { DIAS_POR_CAJA, NUNCA } from "./srs.ts";

// Doble mínimo en memoria de IndexedDB con bloqueo de escritura, rollback completo y espía de transacciones.
function crearIDBMemoria() {
  type StoreDef = { keyPath: string | string[]; autoIncrement: boolean; seq: number; rows: Map<string, unknown>; indexes: Set<string> };
  const dbs = new Map<string, { version: number; stores: Map<string, StoreDef> }>();
  const transaccionesAbiertas: string[][] = [];
  let falloForzadoEnPut: { almacen: string; restantes: number } | null = null;
  let colaTx = Promise.resolve();

  const claveDe = (def: StoreDef, val: Record<string, unknown>): string => {
    if (Array.isArray(def.keyPath)) return JSON.stringify(def.keyPath.map((k) => val[k]));
    if (def.autoIncrement && val[def.keyPath] === undefined) {
      def.seq += 1;
      val[def.keyPath] = def.seq;
    }
    const k = val[def.keyPath];
    if (k === undefined) throw new Error("Falta clave");
    return JSON.stringify(k);
  };

  const factory = {
    open(name: string, version = 1) {
      const r = { result: null as unknown as IDBDatabase, error: null, onupgradeneeded: null as (() => void) | null, onsuccess: null as (() => void) | null, onerror: null, onblocked: null };
      queueMicrotask(() => {
        let state = dbs.get(name);
        const upgrade = !state || version > state.version;
        if (!state) {
          state = { version, stores: new Map() };
          dbs.set(name, state);
        } else if (version > state.version) {
          state.version = version;
        }
        const stMap = state.stores;
        const db = {
          get objectStoreNames() {
            const names = [...stMap.keys()];
            return { contains: (n: string) => stMap.has(n), length: names.length, item: (i: number) => names[i] ?? null };
          },
          createObjectStore(n: string, opts: { keyPath: string | string[]; autoIncrement?: boolean }) {
            const def: StoreDef = { keyPath: opts.keyPath, autoIncrement: !!opts.autoIncrement, seq: 0, rows: new Map(), indexes: new Set() };
            stMap.set(n, def);
            return { createIndex: (idx: string) => def.indexes.add(idx) };
          },
          transaction(names: string | string[]) {
            const lista = Array.isArray(names) ? names : [names];
            transaccionesAbiertas.push(lista);
            let snapshot: Map<string, { seq: number; rows: Map<string, unknown> }> | null = null;
            let aborted = false;
            let ready = false;
            let pending = 0;
            let finTimer: ReturnType<typeof setTimeout> | null = null;
            let liberarLock!: () => void;

            const inicioPromise = colaTx;
            colaTx = inicioPromise.then(
              () =>
                new Promise<void>((res) => {
                  liberarLock = res;
                  snapshot = new Map();
                  for (const n of lista) {
                    const def = stMap.get(n)!;
                    snapshot.set(n, { seq: def.seq, rows: new Map([...def.rows.entries()].map(([k, v]) => [k, structuredClone(v)])) });
                  }
                  ready = true;
                  armarFin();
                }),
            );

            const armarFin = () => {
              if (!ready || aborted || pending > 0) return;
              if (finTimer) clearTimeout(finTimer);
              finTimer = setTimeout(() => {
                if (!aborted && pending === 0) {
                  tx.oncomplete?.();
                  liberarLock();
                }
              }, 0);
            };

            const lanzar = <T>(exec: () => T): IDBRequest<T> => {
              pending++;
              if (finTimer) { clearTimeout(finTimer); finTimer = null; }
              const reqObj = { result: undefined as T, error: null as DOMException | null, onsuccess: null as (() => void) | null, onerror: null as (() => void) | null };
              inicioPromise.then(() => queueMicrotask(() => {
                try {
                  reqObj.result = exec();
                  reqObj.onsuccess?.();
                } catch (e) {
                  reqObj.error = e as DOMException;
                  reqObj.onerror?.();
                } finally {
                  pending--;
                  if (pending === 0 && !aborted) armarFin();
                }
              }));
              return reqObj as unknown as IDBRequest<T>;
            };

            const tx = {
              error: null as DOMException | null,
              oncomplete: null as (() => void) | null,
              onerror: null as (() => void) | null,
              onabort: null as (() => void) | null,
              abort() {
                if (aborted) return;
                aborted = true;
                if (finTimer) clearTimeout(finTimer);
                if (snapshot) {
                  for (const [n, snap] of snapshot) {
                    const def = stMap.get(n)!;
                    def.seq = snap.seq;
                    def.rows = snap.rows;
                  }
                }
                queueMicrotask(() => {
                  tx.onabort?.();
                  liberarLock?.();
                });
              },
              objectStore(n: string) {
                const def = stMap.get(n)!;
                return {
                  put: (v: Record<string, unknown>) =>
                    lanzar(() => {
                      if (aborted) throw new Error("abortada");
                      if (falloForzadoEnPut && falloForzadoEnPut.almacen === n) {
                        if (falloForzadoEnPut.restantes === 0) {
                          falloForzadoEnPut = null;
                          throw new Error(`Fallo simulado al reiniciar en ${n}`);
                        }
                        falloForzadoEnPut.restantes--;
                      }
                      const clone = structuredClone(v);
                      def.rows.set(claveDe(def, clone), clone);
                      return undefined;
                    }),
                  get: (k: unknown) => lanzar(() => structuredClone(def.rows.get(JSON.stringify(k)))),
                  delete: (k: unknown) => lanzar(() => { if (aborted) throw new Error("abortada"); def.rows.delete(JSON.stringify(k)); return undefined; }),
                  getAll: () => lanzar(() => [...def.rows.values()].map((x) => structuredClone(x))),
                  clear: () => lanzar(() => { if (aborted) throw new Error("abortada"); def.rows.clear(); return undefined; }),
                  count: () => lanzar(() => def.rows.size),
                };
              },
            };
            return tx as unknown as IDBTransaction;
          },
          close() {},
        } as unknown as IDBDatabase;
        r.result = db;
        if (upgrade) r.onupgradeneeded?.();
        r.onsuccess?.();
      });
      return r as unknown as IDBOpenDBRequest;
    },
  };

  return {
    idb: factory as unknown as IDBFactory,
    transaccionesAbiertas,
    forzarFalloEnPut(almacen: string, saltar = 0) {
      falloForzadoEnPut = { almacen, restantes: saltar };
    },
  };
}

function hacerPregunta(id: string, prueba = "matematicas", eje = "mat.c1"): PreguntaPaquete {
  return {
    id,
    source_ref: id.toUpperCase(),
    page: 1,
    prueba,
    type: "mcq",
    group_id: null,
    stem_md: `Enunciado ${id}`,
    figure_paths: [],
    options: [
      { key: "A", text_md: "Op A", image: null },
      { key: "B", text_md: "Op B", image: null },
      { key: "C", text_md: "Op C", image: null },
      { key: "D", text_md: "Op D", image: null },
    ],
    original_crop: null,
    attribution: "ICFES",
    taxonomy_ids: [eje],
    group_md: null,
    group_figure_urls: [],
    figure_urls: [],
    original_url: null,
  };
}

async function sembrarBanco(
  idb: IDBFactory,
  preguntas: (PreguntaPaquete & { sealed?: boolean })[],
  claves: { id: string; clave: string; explicacion: string | null }[],
) {
  const db = await new Promise<IDBDatabase>((ok) => {
    const r = idb.open("resaltador", 1);
    r.onupgradeneeded = () => crearAlmacenes(r.result);
    r.onsuccess = () => ok(r.result);
  });
  await enTransaccion(db, ["preguntas", "claves"], "readwrite", async (tx) => {
    for (const p of preguntas) await req(tx.objectStore("preguntas").put(p));
    for (const c of claves) await req(tx.objectStore("claves").put(c));
  });
  db.close();
}

async function leerTodo<T>(idb: IDBFactory, almacen: "hechas" | "repaso" | "salida" | "sesiones" | "respuestas"): Promise<T[]> {
  const db = await new Promise<IDBDatabase>((ok) => {
    const r = idb.open("resaltador", 1);
    r.onsuccess = () => ok(r.result);
  });
  try {
    return await enTransaccion(db, [almacen], "readonly", (tx) => req(tx.objectStore(almacen).getAll()) as Promise<T[]>);
  } finally {
    db.close();
  }
}

function estadoBase(perfilId: string, name = "Sofía", extras: Partial<EstadoServidor> = {}): EstadoServidor {
  return {
    v: 1,
    perfil: { id: perfilId, name },
    motor: "local",
    paquete_version: "v1",
    hora: "2026-11-25T12:00:00.000Z",
    hechas: {},
    repaso: [],
    progreso: {
      perfil: { id: perfilId, name },
      total: 0,
      aciertos: 0,
      pct: 0,
      para_repasar: 0,
      quitadas: 0,
      por_prueba: [],
      sesiones: [],
    },
    ...extras,
  };
}

let uuidSeqGlobal = 0;

function entornoFijo(idb: IDBFactory, iso = "2026-11-25T12:00:00.000Z") {
  return {
    idb,
    ahora: () => new Date(iso),
    uuid: () => `00000000-0000-4000-8000-${String(++uuidSeqGlobal).padStart(12, "0")}`,
    azar: () => 0.1,
  };
}

test("aplicarEstado guarda hechas, repaso y progreso en una transacción y hace ganar a salida pendiente", async () => {
  const mem = crearIDBMemoria();
  await sembrarBanco(mem.idb, [hacerPregunta("q1"), hacerPregunta("q2"), hacerPregunta("q3")], [
    { id: "q1", clave: "A", explicacion: null },
    { id: "q2", clave: "B", explicacion: null },
    { id: "q3", clave: "C", explicacion: null },
  ]);

  await aplicarEstado(estadoBase("p1"), entornoFijo(mem.idb));
  const ses = await crearSesion({ modo: "libre", n: 2 }, entornoFijo(mem.idb, "2026-11-25T12:05:00.000Z"));
  await responder(ses.id, ses.question_ids[0], "A", 10, entornoFijo(mem.idb, "2026-11-25T12:06:00.000Z"));
  await cambiar(ses.id, ses.question_ids[1], "quitar", entornoFijo(mem.idb, "2026-11-25T12:07:00.000Z"));

  // Llega /api/estado viejo del servidor con fechas distintas: lo pendiente en salida debe ganar.
  await aplicarEstado(
    estadoBase("p1", "Sofía", {
      hora: "2026-11-25T12:08:00.000Z",
      hechas: { [ses.question_ids[0]]: "2026-11-20T00:00:00.000Z", q3: "2026-11-24T00:00:00.000Z" },
      repaso: [
        { question_id: ses.question_ids[1], box: 2, due_at: "2026-11-25T10:00:00.000Z" },
        { question_id: "q3", box: 1, due_at: "2026-11-25T09:00:00.000Z" },
      ],
    }),
    entornoFijo(mem.idb, "2026-11-25T12:08:00.000Z"),
  );

  const hechas = await leerTodo<RegistroHecha>(mem.idb, "hechas");
  const porHecha = new Map(hechas.map((h) => [h.question_id, h.ultima]));
  assert.equal(porHecha.get(ses.question_ids[0]), "2026-11-25T12:06:00.000Z");
  assert.equal(porHecha.get("q3"), "2026-11-24T00:00:00.000Z");

  const repaso = await leerTodo<RegistroRepaso>(mem.idb, "repaso");
  const porRep = new Map(repaso.map((r) => [r.question_id, r]));
  assert.equal(porRep.get(ses.question_ids[1])?.due_at, NUNCA);
  assert.equal(porRep.get("q3")?.box, 1);
});

test("perfiles: comprueba perfil actual, aísla sesiones/respuestas y al cambiar marca salida ajena sin borrarla", async () => {
  const mem = crearIDBMemoria();
  await sembrarBanco(mem.idb, [hacerPregunta("q1"), hacerPregunta("q2")], [
    { id: "q1", clave: "A", explicacion: null },
    { id: "q2", clave: "B", explicacion: null },
  ]);

  // Sin perfil activo, ninguna función del motor opera.
  await assert.rejects(() => crearSesion({ modo: "libre", n: 1 }, entornoFijo(mem.idb)), /perfil/i);
  await assert.rejects(() => progresoLocal(entornoFijo(mem.idb)), /perfil/i);

  await aplicarEstado(estadoBase("p1", "Sofía"), entornoFijo(mem.idb));
  const sesP1 = await crearSesion({ modo: "libre", n: 1 }, entornoFijo(mem.idb));
  await responder(sesP1.id, sesP1.question_ids[0], "A", 8, entornoFijo(mem.idb));

  // Cambia al perfil p2: reemplaza hechas/repaso/progreso y marca salida de p1 como ajena (sin borrar).
  await aplicarEstado(
    estadoBase("p2", "Camila", {
      hechas: { q2: "2026-11-24T10:00:00.000Z" },
      repaso: [{ question_id: "q2", box: 1, due_at: "2026-11-25T08:00:00.000Z" }],
      progreso: {
        perfil: { id: "p2", name: "Camila" },
        total: 1,
        aciertos: 1,
        pct: 100,
        para_repasar: 1,
        quitadas: 0,
        por_prueba: [{ id: "matematicas", total: 1, aciertos: 1, pct: 100 }],
        sesiones: [{ id: "srv-p2", fecha: "2026-11-24T10:00:00.000Z", terminada: true, total: 1, aciertos: 1 }],
      },
    }),
    entornoFijo(mem.idb),
  );

  const salidas = await leerTodo<EntradaSalida>(mem.idb, "salida");
  assert.equal(salidas.length, 2);
  assert.equal(salidas.every((op) => op.ajena === true), true);

  // p2 no puede leer, responder, cambiar, pausar ni cerrar la sesión de p1.
  await assert.rejects(() => preguntasDe(sesP1.id, entornoFijo(mem.idb)), /otro perfil/i);
  await assert.rejects(() => responder(sesP1.id, sesP1.question_ids[0], "A", 5, entornoFijo(mem.idb)), /otro perfil/i);
  await assert.rejects(() => cambiar(sesP1.id, sesP1.question_ids[0], undefined, entornoFijo(mem.idb)), /otro perfil/i);
  await assert.rejects(() => pausar(sesP1.id, 10, entornoFijo(mem.idb)), /otro perfil/i);
  await assert.rejects(() => cerrar(sesP1.id, entornoFijo(mem.idb)), /otro perfil/i);

  const progP2 = await progresoLocal(entornoFijo(mem.idb));
  assert.equal(progP2.perfil.id, "p2");
  assert.equal(progP2.total, 1);
  assert.equal(progP2.sesiones.length, 1);
});

test("elegir_acota_cantidad_filtra_excluye_quitadas_y_selladas y simulacro fija limite_s", async () => {
  const mem = crearIDBMemoria();
  await sembrarBanco(
    mem.idb,
    [
      hacerPregunta("q1", "matematicas", "mat.c1"),
      hacerPregunta("q2", "matematicas", "mat.c2"),
      hacerPregunta("q3", "ingles", "ing.c1"),
      { ...hacerPregunta("q-sellada", "matematicas", "mat.c1"), sealed: true },
    ],
    [
      { id: "q1", clave: "A", explicacion: null },
      { id: "q2", clave: "A", explicacion: null },
      { id: "q3", clave: "A", explicacion: null },
      { id: "q-sellada", clave: "A", explicacion: null },
    ],
  );
  await aplicarEstado(
    estadoBase("p1", "Sofía", {
      repaso: [{ question_id: "q2", box: 1, due_at: NUNCA }],
    }),
    entornoFijo(mem.idb),
  );

  const sesPrac = await crearSesion({ modo: "libre", prueba: "matematicas", n: 99 }, entornoFijo(mem.idb));
  assert.deepEqual(sesPrac.question_ids, ["q1"]);
  assert.equal(sesPrac.limite_s, null);

  const sesSim = await crearSesion({ modo: "simulacro", n: 2 }, entornoFijo(mem.idb));
  assert.equal(sesSim.limite_s, sesSim.question_ids.length * 120);
  assert.equal(sesSim.restante, sesSim.limite_s);

  const salidas = await leerTodo<EntradaSalida>(mem.idb, "salida");
  assert.deepEqual(salidas[0].datos.filtros, { prueba: "matematicas", eje: null, modo: "libre" });
  assert.equal(salidas[0].datos.modo, "practica");
  assert.equal(salidas[1].datos.modo, "simulacro");
});

test("repasoPendiente ordena por caja y vencimiento, salta retiradas y guarda modo pendientes", async () => {
  const mem = crearIDBMemoria();
  await sembrarBanco(
    mem.idb,
    [hacerPregunta("q1"), hacerPregunta("q2"), hacerPregunta("q3")],
    [
      { id: "q1", clave: "A", explicacion: null },
      { id: "q2", clave: "A", explicacion: null },
      { id: "q3", clave: "A", explicacion: null },
    ],
  );
  await aplicarEstado(
    estadoBase("p1", "Sofía", {
      repaso: [
        { question_id: "q-retirada", box: 1, due_at: "2026-11-20T00:00:00.000Z" },
        { question_id: "q1", box: 2, due_at: "2026-11-21T00:00:00.000Z" },
        { question_id: "q2", box: 1, due_at: "2026-11-24T00:00:00.000Z" },
        { question_id: "q3", box: 1, due_at: "2026-11-22T00:00:00.000Z" },
      ],
    }),
    entornoFijo(mem.idb),
  );

  const pendientes = await repasoPendiente(2, entornoFijo(mem.idb));
  assert.deepEqual(pendientes.map((q) => q.id), ["q3", "q2"]);

  const ses = await crearSesion({ modo: "pendientes", n: 2 }, entornoFijo(mem.idb));
  assert.deepEqual(ses.question_ids, ["q3", "q2"]);
  const salidas = await leerTodo<EntradaSalida>(mem.idb, "salida");
  assert.deepEqual(salidas[0].datos.filtros, { prueba: null, eje: null, modo: "pendientes" });
  assert.equal(salidas[0].datos.modo, "practica");
});

test("fallos acepta solo preguntas falladas de sesión cerrada del mismo perfil, sin duplicados y máximo 50", async () => {
  const mem = crearIDBMemoria();
  const preguntas = Array.from({ length: 55 }, (_, i) => hacerPregunta(`q${i}`));
  const claves = preguntas.map((p) => ({ id: p.id, clave: "A", explicacion: null }));
  await sembrarBanco(mem.idb, preguntas, claves);
  await aplicarEstado(estadoBase("p1"), entornoFijo(mem.idb));

  // Sesión cerrada con 52 fallos (debe aceptar máx 50) + 1 acierto (q52).
  const s1 = await crearSesion({ modo: "libre", n: 50 }, entornoFijo(mem.idb));
  for (let k = 0; k < 50; k++) {
    await responder(s1.id, s1.question_ids[k], "B", 3, entornoFijo(mem.idb));
  }
  await cerrar(s1.id, entornoFijo(mem.idb));

  const s2 = await crearSesion({ modo: "libre", n: 5 }, entornoFijo(mem.idb));
  await responder(s2.id, s2.question_ids[0], "B", 3, entornoFijo(mem.idb));
  await responder(s2.id, s2.question_ids[1], "B", 3, entornoFijo(mem.idb));
  await responder(s2.id, s2.question_ids[2], "A", 3, entornoFijo(mem.idb)); // acierto
  await cerrar(s2.id, entornoFijo(mem.idb));

  const sAbierta = await crearSesion({ modo: "libre", n: 2 }, entornoFijo(mem.idb));
  await responder(sAbierta.id, sAbierta.question_ids[0], "B", 3, entornoFijo(mem.idb));

  await assert.rejects(
    () => crearSesion({ modo: "fallos", sesionOrigenId: sAbierta.id }, entornoFijo(mem.idb)),
    /cerrada/i,
  );

  const candidatas = [
    s1.question_ids[0],
    s1.question_ids[0], // duplicada
    s2.question_ids[2], // acertada: debe excluirse
    ...s1.question_ids,
    s2.question_ids[0],
    s2.question_ids[1],
  ];
  const sFallos = await crearSesion({ modo: "fallos", preguntasFallos: candidatas }, entornoFijo(mem.idb));
  assert.equal(sFallos.question_ids.length, 50);
  assert.equal(new Set(sFallos.question_ids).size, 50);
  assert.equal(sFallos.question_ids.includes(s2.question_ids[2]), false);
});

test("preguntasDe mantiene orden exacto sin clave y salta pregunta retirada", async () => {
  const mem = crearIDBMemoria();
  await sembrarBanco(mem.idb, [hacerPregunta("q1"), hacerPregunta("q2")], [
    { id: "q1", clave: "A", explicacion: null },
    { id: "q2", clave: "B", explicacion: null },
  ]);
  await aplicarEstado(estadoBase("p1", "Sofía", { hechas: { q2: "2026-11-24T00:00:00.000Z" } }), entornoFijo(mem.idb));
  const ses = await crearSesion({ modo: "libre", n: 2 }, entornoFijo(mem.idb));

  // Retirar q1 del almacén `preguntas`.
  const db = await new Promise<IDBDatabase>((ok) => {
    const r = mem.idb.open("resaltador", 1);
    r.onsuccess = () => ok(r.result);
  });
  await enTransaccion(db, ["preguntas"], "readwrite", (tx) => req(tx.objectStore("preguntas").delete("q1")));
  db.close();

  const lista = await preguntasDe(ses.id, entornoFijo(mem.idb));
  assert.deepEqual(lista.map((q) => q.id), ["q2"]);
  assert.equal(lista[0].hecha_el, "2026-11-24T00:00:00.000Z");
  assert.equal("clave" in lista[0], false);
});

test("responder: doble respuesta en práctica conserva la primera; doble clave A o B; clave retirada", async () => {
  const mem = crearIDBMemoria();
  await sembrarBanco(
    mem.idb,
    [hacerPregunta("q1"), hacerPregunta("q-retirada")],
    [{ id: "q1", clave: "A, B", explicacion: "Revisada" }],
  );
  await aplicarEstado(estadoBase("p1"), entornoFijo(mem.idb));
  const ses = await crearSesion({ modo: "libre", n: 2 }, entornoFijo(mem.idb));

  // Dos respuestas seguidas (y simultáneas) a la misma pregunta en práctica: gana la primera.
  const [v1, v2] = await Promise.all([
    responder(ses.id, "q1", "B", 12, entornoFijo(mem.idb)),
    responder(ses.id, "q1", "C", 25, entornoFijo(mem.idb)),
  ]);
  assert.deepEqual(v1, { estado: "corregida", correcta: true, clave: "A, B", explicacion: "Revisada" });
  assert.deepEqual(v2, v1);

  const salidas = (await leerTodo<EntradaSalida>(mem.idb, "salida")).filter((op) => op.tipo === "respuesta");
  assert.equal(salidas.length, 1);
  assert.equal(salidas[0].datos.selected, "B");

  // Clave retirada: guarda respuesta y salida sin inventar clave.
  const vRet = await responder(ses.id, "q-retirada", "A", 4, entornoFijo(mem.idb));
  assert.deepEqual(vRet, { estado: "guardada" });

  // Sesión cerrada rechaza nuevas respuestas (diferencia documentada frente a /api/answers).
  await cerrar(ses.id, entornoFijo(mem.idb));
  await assert.rejects(() => responder(ses.id, "q1", "A", 5, entornoFijo(mem.idb)), /cerrada/i);
});

test("simulacro: nunca abre claves al responder y permite cambiar opción hasta cerrar", async () => {
  const mem = crearIDBMemoria();
  await sembrarBanco(mem.idb, [hacerPregunta("q1"), hacerPregunta("q2")], [
    { id: "q1", clave: "B", explicacion: "Ok" },
    { id: "q2", clave: "C", explicacion: "Ok" },
  ]);
  await aplicarEstado(estadoBase("p1"), entornoFijo(mem.idb));
  const sim = await crearSesion({ modo: "simulacro", n: 2 }, entornoFijo(mem.idb));

  mem.transaccionesAbiertas.length = 0;
  const r1 = await responder(sim.id, "q1", "A", 10, entornoFijo(mem.idb));
  const r2 = await responder(sim.id, "q1", "B", 15, entornoFijo(mem.idb));
  assert.deepEqual(r1, { estado: "guardada" });
  assert.deepEqual(r2, { estado: "guardada" });
  assert.equal(mem.transaccionesAbiertas.some((t) => t.includes("claves")), false);

  await pausar(sim.id, 180, entornoFijo(mem.idb));
  const sesGuardada = (await leerTodo<SesionLocalV2>(mem.idb, "sesiones")).find((s) => s.id === sim.id)!;
  assert.equal(sesGuardada.restante, 180);
  assert.equal(sesGuardada.termina_en, null);
});

test("cambiar e incluirQuitadas: usa prueba actual si falta filtro, excluye sesión/quitadas y deshace quitadas", async () => {
  const mem = crearIDBMemoria();
  await sembrarBanco(
    mem.idb,
    [
      hacerPregunta("q1", "matematicas"),
      hacerPregunta("q2", "matematicas"),
      hacerPregunta("q3", "matematicas"),
      hacerPregunta("q4", "ingles"),
    ],
    [
      { id: "q1", clave: "A", explicacion: null },
      { id: "q2", clave: "A", explicacion: null },
      { id: "q3", clave: "A", explicacion: null },
      { id: "q4", clave: "A", explicacion: null },
    ],
  );
  await aplicarEstado(
    estadoBase("p1", "Sofía", {
      hechas: { q2: "2026-11-24T10:00:00.000Z" },
      repaso: [{ question_id: "q3", box: 1, due_at: NUNCA }],
    }),
    entornoFijo(mem.idb),
  );

  // Sesión sin filtro de prueba; al cambiar q1 (matematicas), solo debe buscar en matematicas, excluyendo q3 (quitada).
  const ses = await crearSesion({ modo: "libre", n: 1 }, entornoFijo(mem.idb));
  const qInicial = ses.question_ids[0];
  if (qInicial === "q1") {
    const nueva = await cambiar(ses.id, "q1", "quitar", entornoFijo(mem.idb));
    assert.equal(nueva?.id, "q2");
    assert.equal(nueva?.hecha_el, "2026-11-24T10:00:00.000Z");

    // Si ya no hay reemplazo en matematicas, la saca de la sesión.
    const sinReemplazo = await cambiar(ses.id, "q2", "guardar", entornoFijo(mem.idb));
    assert.equal(sinReemplazo, null);
  }

  await incluirQuitadas(entornoFijo(mem.idb));
  const repaso = await leerTodo<RegistroRepaso>(mem.idb, "repaso");
  assert.equal(repaso.some((r) => r.due_at === NUNCA), false);
  const marcas = (await leerTodo<EntradaSalida>(mem.idb, "salida")).filter((op) => op.tipo === "marca");
  assert.equal(marcas.at(-1)?.datos.marca, "incluir");
  assert.equal(marcas.at(-1)?.datos.question_id, null);
});

test("cerrar: dos cierres a la vez es idempotente y cerrar sin respuestas no toca repaso", async () => {
  const mem = crearIDBMemoria();
  await sembrarBanco(mem.idb, [hacerPregunta("q1"), hacerPregunta("q2")], [
    { id: "q1", clave: "B", explicacion: null },
    { id: "q2", clave: "C", explicacion: null },
  ]);
  await aplicarEstado(estadoBase("p1"), entornoFijo(mem.idb));

  const sim = await crearSesion({ modo: "simulacro", n: 2 }, entornoFijo(mem.idb));
  await responder(sim.id, "q1", "B", 10, entornoFijo(mem.idb));

  const [c1, c2] = await Promise.all([cerrar(sim.id, entornoFijo(mem.idb)), cerrar(sim.id, entornoFijo(mem.idb))]);
  const c3 = await cerrar(sim.id, entornoFijo(mem.idb));
  assert.deepEqual(c1, c2);
  assert.deepEqual(c1, c3);
  assert.equal(c1.score, 1);
  assert.equal(c1.total, 2);
  assert.equal(c1.sin_responder, 1);

  const cierresSalida = (await leerTodo<EntradaSalida>(mem.idb, "salida")).filter((op) => op.tipo === "cierre");
  assert.equal(cierresSalida.length, 1);

  // Repaso solo se actualizó para q1 (la respondida), y subió una sola vez a caja 2.
  const repaso = await leerTodo<RegistroRepaso>(mem.idb, "repaso");
  assert.equal(repaso.length, 1);
  assert.equal(repaso[0].question_id, "q1");
  assert.equal(repaso[0].box, 2);

  // Cerrar sin respuestas en práctica: no toca repaso.
  const vacia = await crearSesion({ modo: "libre", n: 1 }, entornoFijo(mem.idb));
  const cVacia = await cerrar(vacia.id, entornoFijo(mem.idb));
  assert.equal(cVacia.score, 0);
  assert.equal(cVacia.total, 0);
  assert.equal((await leerTodo<RegistroRepaso>(mem.idb, "repaso")).length, 1);
});

test("reiniciar a mitad de una transacción revierte estado y salida sin dejar nada a medias", async () => {
  const mem = crearIDBMemoria();
  await sembrarBanco(mem.idb, [hacerPregunta("q1"), hacerPregunta("q2")], [
    { id: "q1", clave: "A", explicacion: null },
    { id: "q2", clave: "B", explicacion: null },
  ]);
  await aplicarEstado(estadoBase("p1"), entornoFijo(mem.idb));

  const ses = await crearSesion({ modo: "libre", n: 2 }, entornoFijo(mem.idb));

  // Falla al escribir en `salida` durante `responder`: también revierte `respuestas` y `hechas`.
  mem.forzarFalloEnPut("salida");
  await assert.rejects(() => responder(ses.id, ses.question_ids[0], "A", 5, entornoFijo(mem.idb)), /reiniciar/i);

  const respuestas = await leerTodo<RespuestaLocal>(mem.idb, "respuestas");
  const hechas = await leerTodo<RegistroHecha>(mem.idb, "hechas");
  const salidas = await leerTodo<EntradaSalida>(mem.idb, "salida");
  assert.equal(respuestas.length, 0);
  assert.equal(hechas.length, 0);
  assert.equal(salidas.length, 1); // solo el `sesion` inicial

  // Responde bien y luego falla en `salida` durante `cerrar`: `sesiones` vuelve a "abierta" y `repaso` queda vacío.
  await responder(ses.id, ses.question_ids[0], "A", 5, entornoFijo(mem.idb));
  mem.forzarFalloEnPut("salida");
  await assert.rejects(() => cerrar(ses.id, entornoFijo(mem.idb)), /reiniciar/i);

  const sesDespues = (await leerTodo<SesionLocalV2>(mem.idb, "sesiones")).find((s) => s.id === ses.id)!;
  assert.equal(sesDespues.estado, "abierta");
  assert.equal((await leerTodo<RegistroRepaso>(mem.idb, "repaso")).length, 0);
});

test("reloj atrasado: salida pendiente sigue ganando y repaso/progreso usan hora corregida por servidor", async () => {
  const mem = crearIDBMemoria();
  await sembrarBanco(mem.idb, [hacerPregunta("q1"), hacerPregunta("q2")], [
    { id: "q1", clave: "A", explicacion: null },
    { id: "q2", clave: "B", explicacion: null },
  ]);

  // Reloj del teléfono atrasado 5 días (20 nov vs 25 nov en el servidor).
  const relojTel = () => new Date("2026-11-20T12:00:00.000Z");
  await aplicarEstado(
    estadoBase("p1", "Sofía", {
      hora: "2026-11-25T12:00:00.000Z",
      repaso: [{ question_id: "q1", box: 1, due_at: "2026-11-24T12:00:00.000Z" }],
    }),
    { idb: mem.idb, ahora: relojTel, uuid: () => "u-1" },
  );

  // Aunque el reloj del teléfono dice 20 nov, con desfase (+5d) q1 vencía el 24 nov y ya toca hoy (25 nov).
  const toca = await repasoPendiente(5, { idb: mem.idb, ahora: relojTel });
  assert.deepEqual(toca.map((q) => q.id), ["q1"]);

  // Al responder q1 (pendiente) con reloj atrasado y recibir otro estado del servidor, la respuesta pendiente gana.
  const ses = await crearSesion({ modo: "pendientes", n: 1 }, { idb: mem.idb, ahora: relojTel, uuid: () => "u-2" });
  await responder(ses.id, ses.question_ids[0], "A", 9, { idb: mem.idb, ahora: relojTel, uuid: () => "u-3" });
  await cerrar(ses.id, { idb: mem.idb, ahora: relojTel, uuid: () => "u-4" });

  // Al cerrar con reloj atrasado (20 nov + 5d = 25 nov), caja 2 (+3 días) queda para el 28 nov, no vencida hoy!
  const trasCierre = await repasoPendiente(5, { idb: mem.idb, ahora: relojTel });
  assert.equal(trasCierre.length, 0);
  const rep = (await leerTodo<RegistroRepaso>(mem.idb, "repaso")).find((r) => r.question_id === ses.question_ids[0])!;
  const esperado = new Date("2026-11-25T12:00:00.000Z");
  esperado.setDate(esperado.getDate() + DIAS_POR_CAJA[1]);
  assert.equal(rep.due_at, esperado.toISOString());

  // Re-aplicar estado con reloj atrasado mantiene lo pendiente en salida (ya corregido por desfase de +5d5m).
  await aplicarEstado(
    estadoBase("p1", "Sofía", {
      hora: "2026-11-25T12:05:00.000Z",
      hechas: { [ses.question_ids[0]]: "2026-11-22T00:00:00.000Z" },
    }),
    { idb: mem.idb, ahora: relojTel },
  );
  const hechas = await leerTodo<RegistroHecha>(mem.idb, "hechas");
  assert.equal(hechas[0].ultima, "2026-11-25T12:05:00.000Z");
});

test("progresoLocal combina espejo del servidor y locales sin contar dos veces lo ya confirmado", async () => {
  const mem = crearIDBMemoria();
  await sembrarBanco(mem.idb, [hacerPregunta("q1", "matematicas"), hacerPregunta("q2", "ingles")], [
    { id: "q1", clave: "A", explicacion: null },
    { id: "q2", clave: "B", explicacion: null },
  ]);

  await aplicarEstado(
    estadoBase("p1", "Sofía", {
      progreso: {
        perfil: { id: "p1", name: "Sofía" },
        total: 4,
        aciertos: 3,
        pct: 75,
        para_repasar: 0,
        quitadas: 0,
        por_prueba: [{ id: "matematicas", total: 4, aciertos: 3, pct: 75 }],
        sesiones: [{ id: "srv-1", fecha: "2026-11-24T10:00:00.000Z", terminada: true, total: 4, aciertos: 3 }],
      },
    }),
    entornoFijo(mem.idb),
  );

  // Crea una sesión local y responde q1 bien (aún sin confirmar).
  const ses = await crearSesion({ modo: "libre", prueba: "matematicas", n: 1 }, entornoFijo(mem.idb, "2026-11-25T13:00:00.000Z"));
  await responder(ses.id, "q1", "A", 6, entornoFijo(mem.idb, "2026-11-25T13:01:00.000Z"));
  await cerrar(ses.id, entornoFijo(mem.idb, "2026-11-25T13:02:00.000Z"));

  const antesDeConfirmar = await progresoLocal(entornoFijo(mem.idb));
  assert.equal(antesDeConfirmar.total, 5);
  assert.equal(antesDeConfirmar.aciertos, 4);
  assert.equal(antesDeConfirmar.pct, 80);
  assert.equal(antesDeConfirmar.sesiones.length, 2);

  // Simula que el servidor ya confirmó esa sesión y refrescó /api/estado.
  const db = await new Promise<IDBDatabase>((ok) => {
    const r = mem.idb.open("resaltador", 1);
    r.onsuccess = () => ok(r.result);
  });
  await enTransaccion(db, ["sesiones", "salida"], "readwrite", async (tx) => {
    const s = (await req(tx.objectStore("sesiones").get(ses.id))) as SesionLocalV2;
    await req(tx.objectStore("sesiones").put({ ...s, confirmada: true }));
    await req(tx.objectStore("salida").clear());
  });
  db.close();

  await aplicarEstado(
    estadoBase("p1", "Sofía", {
      progreso: {
        perfil: { id: "p1", name: "Sofía" },
        total: 5,
        aciertos: 4,
        pct: 80,
        para_repasar: 0,
        quitadas: 0,
        por_prueba: [{ id: "matematicas", total: 5, aciertos: 4, pct: 80 }],
        sesiones: [
          { id: ses.id, fecha: "2026-11-25T13:00:00.000Z", terminada: true, total: 1, aciertos: 1 },
          { id: "srv-1", fecha: "2026-11-24T10:00:00.000Z", terminada: true, total: 4, aciertos: 3 },
        ],
      },
    }),
    entornoFijo(mem.idb),
  );

  const yaConfirmado = await progresoLocal(entornoFijo(mem.idb));
  assert.equal(yaConfirmado.total, 5);
  assert.equal(yaConfirmado.aciertos, 4);
  assert.equal(yaConfirmado.sesiones.length, 2);
});

test("base local no disponible lanza error claro y nunca finge guardado", async () => {
  const idbRota = {
    open() {
      const r = { onupgradeneeded: null, onsuccess: null, onerror: null as (() => void) | null, onblocked: null };
      queueMicrotask(() => r.onerror?.());
      return r as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  await assert.rejects(() => aplicarEstado(estadoBase("p1"), { idb: idbRota }), /base local no está disponible/i);
  await assert.rejects(() => crearSesion({ modo: "libre", n: 1 }, { idb: idbRota }), /base local no está disponible/i);
  await assert.rejects(() => responder("s1", "q1", "A", 5, { idb: idbRota }), /base local no está disponible/i);
  await assert.rejects(() => cambiar("s1", "q1", undefined, { idb: idbRota }), /base local no está disponible/i);
  await assert.rejects(() => incluirQuitadas({ idb: idbRota }), /base local no está disponible/i);
  await assert.rejects(() => pausar("s1", 10, { idb: idbRota }), /base local no está disponible/i);
  await assert.rejects(() => cerrar("s1", { idb: idbRota }), /base local no está disponible/i);
  await assert.rejects(() => repasoPendiente(5, { idb: idbRota }), /base local no está disponible/i);
  await assert.rejects(() => progresoLocal({ idb: idbRota }), /base local no está disponible/i);
});

test("usa misma base de tiempo al comparar hechas y respuestas locales para no repetir", async () => {
  const mem = crearIDBMemoria();
  await sembrarBanco(mem.idb, [hacerPregunta("q1"), hacerPregunta("q2")], [
    { id: "q1", clave: "A", explicacion: null },
    { id: "q2", clave: "B", explicacion: null },
  ]);

  // Reloj del teléfono atrasado 5 días (20 nov en teléfono, 25 nov en servidor).
  const relojAtrasado = () => new Date("2026-11-20T12:00:00.000Z");
  await aplicarEstado(
    estadoBase("p1", "Sofía", {
      hora: "2026-11-25T12:00:00.000Z",
      hechas: { q2: "2026-11-23T12:00:00.000Z" }, // hace 2 días en hora real
    }),
    { idb: mem.idb, ahora: relojAtrasado, uuid: () => "u-tiempo-1" },
  );

  // q1 se responde localmente hace 10 minutos (20 nov 11:50 en teléfono = 25 nov 11:50 real),
  // y simulamos que `hechas` aún no tiene q1 o solo quedó su respuesta en `respuestas`.
  const ses1 = await crearSesion({ modo: "libre", n: 1 }, { idb: mem.idb, ahora: relojAtrasado, uuid: () => "u-tiempo-2" });
  assert.deepEqual(ses1.question_ids, ["q1"]);
  await responder(ses1.id, "q1", "A", 5, {
    idb: mem.idb,
    ahora: () => new Date("2026-11-20T11:50:00.000Z"),
    uuid: () => "u-tiempo-3",
  });
  const db = await new Promise<IDBDatabase>((ok) => {
    const r = mem.idb.open("resaltador", 1);
    r.onsuccess = () => ok(r.result);
  });
  await enTransaccion(db, ["hechas"], "readwrite", (tx) => req(tx.objectStore("hechas").delete("q1")));
  db.close();

  // Al pedir 1 pregunta nueva, q2 (23 nov) es más antigua que q1 (25 nov 11:50 real): NO debe repetir q1.
  const ses2 = await crearSesion({ modo: "libre", n: 1 }, { idb: mem.idb, ahora: relojAtrasado, uuid: () => "u-tiempo-4" });
  assert.deepEqual(ses2.question_ids, ["q2"]);
});

test("al cerrar, una pregunta sin clave local no cuenta como fallada: se marca sin corregir y queda para el servidor", async () => {
  const mem = crearIDBMemoria();
  await sembrarBanco(
    mem.idb,
    [hacerPregunta("q1"), hacerPregunta("q-sin-clave")],
    [{ id: "q1", clave: "A", explicacion: null }],
  );
  await aplicarEstado(estadoBase("p1"), entornoFijo(mem.idb));

  const ses = await crearSesion({ modo: "libre", n: 2 }, entornoFijo(mem.idb));
  await responder(ses.id, "q1", "A", 5, entornoFijo(mem.idb));
  await responder(ses.id, "q-sin-clave", "B", 6, entornoFijo(mem.idb));

  const cierre = await cerrar(ses.id, entornoFijo(mem.idb));
  assert.equal(cierre.score, 1);
  assert.equal(cierre.total, 1);
  assert.equal(cierre.porcentaje, 100);
  assert.equal(cierre.sin_corregir, 1);

  const detSinClave = cierre.detalle.find((d) => d.question_id === "q-sin-clave");
  assert.deepEqual(detSinClave, { question_id: "q-sin-clave", selected: "B", correcta: null, acerto: null });

  const respSinClave = (await leerTodo<RespuestaLocal>(mem.idb, "respuestas")).find((r) => r.question_id === "q-sin-clave");
  assert.equal(respSinClave?.correcta, null);

  // No entra a repaso como fallada y no aparece en modo fallos.
  const repaso = await leerTodo<RegistroRepaso>(mem.idb, "repaso");
  assert.equal(repaso.some((r) => r.question_id === "q-sin-clave"), false);
  await assert.rejects(
    () => crearSesion({ modo: "fallos", sesionOrigenId: ses.id }, entornoFijo(mem.idb)),
    /no hay preguntas/i,
  );

  const prog = await progresoLocal(entornoFijo(mem.idb));
  assert.equal(prog.total, 1);
  assert.equal(prog.aciertos, 1);
});

test("estadoMotorLocal, sesionReanudable y descartarSesionActiva permiten pausar y retomar práctica libre", async () => {
  const mem = crearIDBMemoria();
  assert.deepEqual(await estadoMotorLocal({ idb: mem.idb }), { motor: null, listo: false });

  await sembrarBanco(mem.idb, [hacerPregunta("q1"), hacerPregunta("q2")], [
    { id: "q1", clave: "A", explicacion: null },
    { id: "q2", clave: "B", explicacion: null },
  ]);
  await aplicarEstado(estadoBase("p1"), entornoFijo(mem.idb));
  assert.deepEqual(await estadoMotorLocal({ idb: mem.idb }), { motor: "local", listo: true });

  const ses = await crearSesion({ modo: "libre", n: 2 }, entornoFijo(mem.idb));
  await responder(ses.id, ses.question_ids[0], "A", 7, entornoFijo(mem.idb));
  await pausar(ses.id, null, entornoFijo(mem.idb));

  const re = await sesionReanudable(null, entornoFijo(mem.idb));
  assert.ok(re);
  assert.equal(re.sesion.id, ses.id);
  assert.equal(re.sesion.indice, 1);
  assert.equal(re.questions.length, 2);
  assert.equal(re.hechas.length, 1);
  assert.equal(re.hechas[0].elegida, "A");
  assert.equal(re.hechas[0].correcta, true);

  await descartarSesionActiva({ idb: mem.idb });
  assert.equal(await sesionReanudable(null, entornoFijo(mem.idb)), null);

  // Simulacro pausado y reanudado recupera el reloj sin filtrar clave.
  const sim = await crearSesion({ modo: "simulacro", n: 2 }, entornoFijo(mem.idb));
  await pausar(sim.id, 150, entornoFijo(mem.idb));
  const simPausado = await sesionReanudable(sim.id, entornoFijo(mem.idb));
  assert.equal(simPausado?.sesion.termina_en, null);
  assert.equal(simPausado?.sesion.restante, 150);
  await reanudarSimulacro(sim.id, 1_900_000_000_000, entornoFijo(mem.idb));
  const simReanudado = await sesionReanudable(sim.id, entornoFijo(mem.idb));
  assert.equal(simReanudado?.sesion.termina_en, 1_900_000_000_000);
});

test("estadoMotorLocal exige aceptación del celular y descarga completa de imágenes", async () => {
  const mem = crearIDBMemoria();
  await sembrarBanco(mem.idb, [hacerPregunta("q1")], [{ id: "q1", clave: "A", explicacion: null }]);
  await aplicarEstado(estadoBase("p1"), entornoFijo(mem.idb));

  const storageLocal = {
    valor: null as string | null,
    getItem(k: string) {
      return k === "icfes_sin_internet" ? this.valor : null;
    },
  };

  // Sin aceptar o rechazado -> motor local apagado.
  assert.deepEqual(await estadoMotorLocal({ idb: mem.idb, storageLocal }), { motor: "local", listo: false });
  storageLocal.valor = "no";
  assert.deepEqual(await estadoMotorLocal({ idb: mem.idb, storageLocal }), { motor: "local", listo: false });

  // Aceptado pero imágenes incompletas -> sigue apagado (usa servidor hasta terminar).
  storageLocal.valor = "si";
  const db = await new Promise<IDBDatabase>((ok) => {
    const r = mem.idb.open("resaltador", 1);
    r.onsuccess = () => ok(r.result);
  });
  await enTransaccion(db, ["meta"], "readwrite", (tx) =>
    req(tx.objectStore("meta").put({
      k: "paquete",
      v: {
        version: "v1",
        generado_el: "2026-11-26T00:00:00Z",
        descargado_el: "2026-11-26T00:00:00Z",
        total_preguntas: 1,
        total_figuras: 10,
        figuras_listas: 5,
      },
    })),
  );
  assert.deepEqual(await estadoMotorLocal({ idb: mem.idb, storageLocal }), { motor: "local", listo: false });

  // Al completar 10 de 10 -> se activa.
  await enTransaccion(db, ["meta"], "readwrite", (tx) =>
    req(tx.objectStore("meta").put({
      k: "paquete",
      v: {
        version: "v1",
        generado_el: "2026-11-26T00:00:00Z",
        descargado_el: "2026-11-26T00:00:00Z",
        total_preguntas: 1,
        total_figuras: 10,
        figuras_listas: 10,
      },
    })),
  );
  db.close();
  assert.deepEqual(await estadoMotorLocal({ idb: mem.idb, storageLocal }), { motor: "local", listo: true });
});

test("estadoMotorLocal activa con >=95 % de imágenes y sigue activo aunque una actualización quede con <95 %", async () => {
  const mem = crearIDBMemoria();
  await sembrarBanco(mem.idb, [hacerPregunta("q1")], [{ id: "q1", clave: "A", explicacion: null }]);
  await aplicarEstado(estadoBase("p1"), entornoFijo(mem.idb));
  const storageLocal = { getItem: (k: string) => (k === "icfes_sin_internet" ? "si" : null) };

  const db = await new Promise<IDBDatabase>((ok) => {
    const r = mem.idb.open("resaltador", 1);
    r.onsuccess = () => ok(r.result);
  });

  // 18/20 (90 %) primera vez -> apagado.
  await enTransaccion(db, ["meta"], "readwrite", (tx) =>
    req(tx.objectStore("meta").put({
      k: "paquete",
      v: { version: "v1", generado_el: "", descargado_el: "", total_preguntas: 1, total_figuras: 20, figuras_listas: 18 },
    })),
  );
  assert.deepEqual(await estadoMotorLocal({ idb: mem.idb, storageLocal }), { motor: "local", listo: false });

  // 19/20 (95 %) primera vez -> listo.
  await enTransaccion(db, ["meta"], "readwrite", (tx) =>
    req(tx.objectStore("meta").put({
      k: "paquete",
      v: { version: "v1", generado_el: "", descargado_el: "", total_preguntas: 1, total_figuras: 20, figuras_listas: 19 },
    })),
  );
  assert.deepEqual(await estadoMotorLocal({ idb: mem.idb, storageLocal }), { motor: "local", listo: true });

  // Ya activado (`motor_activado: true`), aunque v2 quede a medias con 2/20 (10 %), sigue activo.
  await enTransaccion(db, ["meta"], "readwrite", async (tx) => {
    await req(tx.objectStore("meta").put({ k: "motor_activado", v: true }));
    await req(tx.objectStore("meta").put({
      k: "paquete",
      v: { version: "v2", generado_el: "", descargado_el: "", total_preguntas: 1, total_figuras: 20, figuras_listas: 2 },
    }));
  });
  db.close();
  assert.deepEqual(await estadoMotorLocal({ idb: mem.idb, storageLocal }), { motor: "local", listo: true });
});
