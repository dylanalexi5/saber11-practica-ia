import assert from "node:assert/strict";
import test from "node:test";
import { abrirBD, contarAlmacen, enTransaccion, guardarMeta, guardarPaqueteLocal, leerMeta, req } from "./bd.ts";

// Doble mínimo en memoria de IndexedDB con rollback real de transacción y soporte de versiones.
function crearIDBMemoria() {
  type StoreDef = { keyPath: string | string[]; autoIncrement: boolean; seq: number; rows: Map<string, unknown>; indexes: Set<string> };
  const dbs = new Map<string, { version: number; stores: Map<string, StoreDef> }>();

  const claveDe = (def: StoreDef, val: Record<string, unknown>, key?: unknown): string => {
    if (key !== undefined) return JSON.stringify(key);
    if (Array.isArray(def.keyPath)) return JSON.stringify(def.keyPath.map((k) => val[k]));
    if (def.autoIncrement && val[def.keyPath] === undefined) {
      def.seq += 1;
      val[def.keyPath] = def.seq;
    }
    const k = val[def.keyPath];
    if (k === undefined) throw new Error("Falta clave");
    return JSON.stringify(k);
  };

  const hacerReq = <T>(exec: () => T): IDBRequest<T> => {
    const r = { result: undefined as T, error: null as DOMException | null, onsuccess: null as (() => void) | null, onerror: null as (() => void) | null };
    queueMicrotask(() => {
      try {
        r.result = exec();
        r.onsuccess?.();
      } catch (e) {
        r.error = e as DOMException;
        r.onerror?.();
      }
    });
    return r as unknown as IDBRequest<T>;
  };

  const factory = {
    open(name: string, version = 1) {
      const r = { result: null as unknown as IDBDatabase, error: null, onupgradeneeded: null as (() => void) | null, onsuccess: null as (() => void) | null, onerror: null, onblocked: null };
      queueMicrotask(() => {
        let state = dbs.get(name);
        const necesitaUpgrade = !state || version > state.version;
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
            const snapshot = new Map<string, { seq: number; rows: Map<string, unknown> }>();
            for (const n of lista) {
              const def = stMap.get(n)!;
              snapshot.set(n, { seq: def.seq, rows: new Map([...def.rows.entries()].map(([k, v]) => [k, structuredClone(v)])) });
            }
            let aborted = false;
            let pending = 0;
            let finTimer: ReturnType<typeof setTimeout> | null = null;
            const armarFin = () => {
              if (finTimer) clearTimeout(finTimer);
              finTimer = setTimeout(() => {
                if (!aborted && pending === 0) tx.oncomplete?.();
              }, 0);
            };
            const lanzar = <T>(exec: () => T): IDBRequest<T> => {
              pending++;
              if (finTimer) {
                clearTimeout(finTimer);
                finTimer = null;
              }
              const r = hacerReq(() => {
                try {
                  return exec();
                } finally {
                  pending--;
                  if (pending === 0 && !aborted) armarFin();
                }
              });
              return r;
            };
            armarFin();
            const tx = {
              error: null as DOMException | null,
              oncomplete: null as (() => void) | null,
              onerror: null as (() => void) | null,
              onabort: null as (() => void) | null,
              abort() {
                if (aborted) return;
                aborted = true;
                if (finTimer) clearTimeout(finTimer);
                for (const [n, snap] of snapshot) {
                  const def = stMap.get(n)!;
                  def.seq = snap.seq;
                  def.rows = snap.rows;
                }
                queueMicrotask(() => tx.onabort?.());
              },
              objectStore(n: string) {
                const def = stMap.get(n)!;
                return {
                  put: (v: Record<string, unknown>) => lanzar(() => {
                    if (aborted) throw new Error("abortada");
                    const clone = structuredClone(v);
                    def.rows.set(claveDe(def, clone), clone);
                    return undefined;
                  }),
                  get: (k: unknown) => lanzar(() => structuredClone(def.rows.get(JSON.stringify(k)))),
                  delete: (k: unknown) => lanzar(() => {
                    if (aborted) throw new Error("abortada");
                    def.rows.delete(JSON.stringify(k));
                    return undefined;
                  }),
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
        r.result = db;
        if (necesitaUpgrade) r.onupgradeneeded?.();
        r.onsuccess?.();
      });
      return r as unknown as IDBOpenDBRequest;
    },
  };
  return factory as unknown as IDBFactory;
}

test("guardarPaqueteLocal es atómico y conserva el paquete previo si aborta a mitad", async () => {
  const idb = crearIDBMemoria();
  const ok1 = await guardarPaqueteLocal(
    [{ id: "q1" }],
    [{ id: "q1", clave: "A", explicacion: null }],
    { version: "v1", generado_el: "2026-11-25T00:00:00Z", descargado_el: "2026-11-25T00:00:00Z", total_preguntas: 1, total_figuras: 0, figuras_listas: 0 },
    idb,
    { figuras_urls: ["f1"], ejes: { a: "1" } },
  );
  assert.equal(ok1, true);

  // Falta el campo `id` en la segunda pregunta: falla tras limpiar/escribir la primera y revierte todo.
  const ok2 = await guardarPaqueteLocal(
    [{ id: "q2" }, {} as { id: string }],
    [{ id: "q2", clave: "B", explicacion: null }],
    { version: "v2", generado_el: "2026-11-25T01:00:00Z", descargado_el: "2026-11-25T01:00:00Z", total_preguntas: 2, total_figuras: 0, figuras_listas: 0 },
    idb,
    { figuras_urls: ["f2"], ejes: { b: "2" } },
  );
  assert.equal(ok2, false);
  const meta = await leerMeta<{ version: string }>("paquete", idb);
  assert.equal(meta?.version, "v1");
  assert.deepEqual(await leerMeta("figuras_urls", idb), ["f1"]);
  assert.deepEqual(await leerMeta("ejes", idb), { a: "1" });
  assert.equal(await contarAlmacen("preguntas", idb), 1);
  assert.equal(await contarAlmacen("claves", idb), 1);
});

test("guardarPaqueteLocal conserva preguntas de sesiones abiertas y subir versión conserva salida", async () => {
  const idb = crearIDBMemoria();
  await guardarPaqueteLocal(
    [{ id: "q-vieja" }, { id: "q-cerrada" }],
    [{ id: "q-vieja", clave: "A", explicacion: null }, { id: "q-cerrada", clave: "B", explicacion: null }],
    { version: "v1", generado_el: "2026-11-25T00:00:00Z", descargado_el: "2026-11-25T00:00:00Z", total_preguntas: 2, total_figuras: 0, figuras_listas: 0 },
    idb,
  );

  const db1 = (await abrirBD(idb, 1))!;
  await enTransaccion(db1, ["sesiones", "respuestas", "salida"], "readwrite", async (tx) => {
    await req(tx.objectStore("sesiones").put({ id: "s-abierta", estado: "abierta", question_ids: ["q-vieja"] }));
    await req(tx.objectStore("sesiones").put({ id: "s-cerrada", estado: "cerrada", question_ids: ["q-cerrada"] }));
    await req(tx.objectStore("respuestas").put({ sesion_id: "s-abierta", question_id: "q-vieja", selected: "A" }));
    await req(tx.objectStore("salida").put({ op_id: "op-1", tipo: "respuesta" }));
  });
  db1.close();

  await guardarPaqueteLocal(
    [{ id: "q-nueva" }],
    [{ id: "q-nueva", clave: "C", explicacion: null }],
    { version: "v2", generado_el: "2026-11-25T02:00:00Z", descargado_el: "2026-11-25T02:00:00Z", total_preguntas: 1, total_figuras: 0, figuras_listas: 0 },
    idb,
  );

  // q-nueva + q-vieja (sesión abierta); q-cerrada salió.
  assert.equal(await contarAlmacen("preguntas", idb), 2);
  assert.equal(await contarAlmacen("claves", idb), 2);

  // Subir de versión v1 -> v2 conserva salida, sesiones y respuestas.
  const db2 = (await abrirBD(idb, 2))!;
  const guardadas = await enTransaccion(db2, ["salida", "sesiones", "respuestas"], "readonly", async (tx) => ({
    salida: await req(tx.objectStore("salida").getAll()),
    sesiones: await req(tx.objectStore("sesiones").getAll()),
    respuestas: await req(tx.objectStore("respuestas").getAll()),
  }));
  db2.close();
  assert.equal(guardadas.salida.length, 1);
  assert.equal(guardadas.sesiones.length, 2);
  assert.equal(guardadas.respuestas.length, 1);
});

test("basura o falta de IndexedDB no rompen la lectura ni escritura", async () => {
  assert.equal(await leerMeta("paquete"), null);
  assert.equal(await contarAlmacen("preguntas"), 0);
  assert.equal(await guardarMeta("x", 1), false);

  const idb = crearIDBMemoria();
  const db = (await abrirBD(idb))!;
  await enTransaccion(db, ["meta"], "readwrite", (tx) => req(tx.objectStore("meta").put({ k: "roto" })));
  db.close();
  assert.equal(await leerMeta("roto", idb), null);
});
