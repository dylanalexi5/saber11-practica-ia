import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { crearAlmacenes, enTransaccion, req } from "./bd.ts";
import { esOpcionCorrecta, formatearClave } from "./clave.ts";
import { corregirPregunta, enTransaccionCierreConClaves } from "./corrector.ts";

// Doble mínimo en memoria de IndexedDB para pruebas aisladas de `corrector.ts`.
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
        let state = dbs.get(name);
        const upgrade = !state || version > state.version;
        if (!state) {
          state = { version, stores: new Map() };
          dbs.set(name, state);
        } else if (version > state.version) {
          state.version = version;
        }
        const stMap = state.stores;
        r.result = {
          get objectStoreNames() {
            const names = [...stMap.keys()];
            return { contains: (n: string) => stMap.has(n), length: names.length, item: (i: number) => names[i] ?? null };
          },
          createObjectStore(n: string, opts: { keyPath: string | string[]; autoIncrement?: boolean }) {
            const def: StoreDef = { keyPath: opts.keyPath, autoIncrement: !!opts.autoIncrement, seq: 0, rows: new Map() };
            stMap.set(n, def);
            return { createIndex: () => {} };
          },
          transaction(names: string | string[]) {
            const lista = Array.isArray(names) ? names : [names];
            for (const n of lista) if (!stMap.has(n)) throw new Error(`No existe almacén ${n}`);
            let pending = 0;
            let timer: ReturnType<typeof setTimeout> | null = null;
            const armar = () => {
              if (timer) clearTimeout(timer);
              timer = setTimeout(() => { if (pending === 0) tx.oncomplete?.(); }, 0);
            };
            const lanzar = <T>(fn: () => T) => {
              pending++;
              if (timer) { clearTimeout(timer); timer = null; }
              const reqObj = { result: undefined as T, error: null as DOMException | null, onsuccess: null as (() => void) | null, onerror: null as (() => void) | null };
              queueMicrotask(() => {
                try {
                  reqObj.result = fn();
                  reqObj.onsuccess?.();
                } catch (e) {
                  reqObj.error = e as DOMException;
                  reqObj.onerror?.();
                } finally {
                  pending--;
                  if (pending === 0) armar();
                }
              });
              return reqObj as unknown as IDBRequest<T>;
            };
            armar();
            const tx = {
              error: null as DOMException | null,
              oncomplete: null as (() => void) | null,
              onerror: null as (() => void) | null,
              onabort: null as (() => void) | null,
              abort() { if (timer) clearTimeout(timer); queueMicrotask(() => tx.onabort?.()); },
              objectStore(n: string) {
                const def = stMap.get(n)!;
                return {
                  put: (v: Record<string, unknown>) => lanzar(() => { const c = structuredClone(v); def.rows.set(claveDe(def, c), c); return undefined; }),
                  get: (k: unknown) => lanzar(() => structuredClone(def.rows.get(JSON.stringify(k)))),
                  getAll: () => lanzar(() => [...def.rows.values()].map((x) => structuredClone(x))),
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

async function prepararBase(
  idb: IDBFactory,
  {
    perfil = { id: "perf-1", name: "Sofía" },
    sesiones = [] as Record<string, unknown>[],
    claves = [] as { id: string; clave: string; explicacion: string | null }[],
  },
) {
  const db = await new Promise<IDBDatabase>((ok) => {
    const r = idb.open("resaltador", 1);
    r.onupgradeneeded = () => crearAlmacenes(r.result);
    r.onsuccess = () => ok(r.result);
  });
  await enTransaccion(db, ["meta", "sesiones", "claves"], "readwrite", async (tx) => {
    await req(tx.objectStore("meta").put({ k: "perfil", v: perfil }));
    for (const s of sesiones) await req(tx.objectStore("sesiones").put(s));
    for (const c of claves) await req(tx.objectStore("claves").put(c));
  });
  db.close();
}

test("no_corrige_simulacro_abierto: rechaza mientras está abierta y corrige al cerrarse", async () => {
  const idb = crearIDBMemoria();
  await prepararBase(idb, {
    sesiones: [{ id: "sim-1", perfil_id: "perf-1", modo: "simulacro", question_ids: ["q1"], estado: "abierta" }],
    claves: [{ id: "q1", clave: "B", explicacion: "Explicación revisada" }],
  });

  await assert.rejects(() => corregirPregunta("sim-1", "q1", "B", { idb }), /abierta|abierto/i);
  await assert.rejects(
    () =>
      enTransaccionCierreConClaves(idb, ["sesiones"], async (_tx, calificarEnCierre) =>
        calificarEnCierre("sim-1", [{ question_id: "q1", selected: "B", segundos: 5 }]),
      ),
    /abierta/i,
  );

  // Al marcar cerrada, ya permite corregir.
  await prepararBase(idb, {
    sesiones: [{ id: "sim-1", perfil_id: "perf-1", modo: "simulacro", question_ids: ["q1"], estado: "cerrada" }],
  });
  const res = await corregirPregunta("sim-1", "q1", "B", { idb });
  assert.deepEqual(res, { correcta: true, clave: "B", explicacion: "Explicación revisada" });
});

test("doble_clave_A_o_B_y_clave_retirada: acepta ambas opciones válidas y no inventa clave faltante", async () => {
  const idb = crearIDBMemoria();
  await prepararBase(idb, {
    sesiones: [{ id: "prac-1", perfil_id: "perf-1", modo: "libre", question_ids: ["q-doble", "q-retirada"], estado: "abierta" }],
    claves: [{ id: "q-doble", clave: "A, B", explicacion: null }],
  });

  assert.equal(formatearClave("A, B"), "A o B");
  assert.equal((await corregirPregunta("prac-1", "q-doble", "A", { idb }))?.correcta, true);
  assert.equal((await corregirPregunta("prac-1", "q-doble", "B", { idb }))?.correcta, true);
  assert.equal((await corregirPregunta("prac-1", "q-doble", "C", { idb }))?.correcta, false);
  assert.equal(await corregirPregunta("prac-1", "q-retirada", "A", { idb }), null);
});

test("ningun_otro_modulo_abre_claves: solo corrector.ts lee el almacén claves", () => {
  const webRoot = path.resolve(import.meta.dirname, "..");
  const carpetas = ["lib", "components", "app", "public"];
  const archivos: string[] = [];

  const caminar = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) caminar(full);
      else if (/\.(ts|tsx|js|mjs)$/.test(ent.name) && !ent.name.endsWith(".test.ts")) archivos.push(full);
    }
  };
  for (const c of carpetas) caminar(path.join(webRoot, c));

  const permitidos = new Set([
    path.join(webRoot, "lib", "bd.ts"),
    path.join(webRoot, "lib", "corrector.ts"),
  ]);

  for (const archivo of archivos) {
    const texto = fs.readFileSync(archivo, "utf-8");
    const tocaAlmacenClaves =
      /objectStore\(\s*["']claves["']\s*\)/.test(texto) ||
      /transaction\([^)]*["']claves["']/.test(texto) ||
      /["']claves["']/.test(texto) && /IndexedDB|enTransaccion|objectStore/.test(texto);

    if (tocaAlmacenClaves) {
      assert.equal(
        permitidos.has(archivo),
        true,
        `Módulo no autorizado toca el almacén "claves": ${path.relative(webRoot, archivo)}`,
      );
    }

    if (archivo.startsWith(path.join(webRoot, "components")) || archivo.startsWith(path.join(webRoot, "app"))) {
      assert.equal(
        /lib\/corrector|["']\.\/corrector/.test(texto),
        false,
        `La interfaz no debe importar corrector directamente: ${path.relative(webRoot, archivo)}`,
      );
    }
  }
});

// El banco de preguntas (data/staging) no se publica: se genera en local con los scripts a partir
// de los cuadernillos del ICFES. Sin él, esta prueba no tiene qué cruzar y se omite.
const stagingDir = path.resolve(import.meta.dirname, "../../data/staging");

test("cruza_las_381_claves_contra_servidor: coincide con esOpcionCorrecta en data/staging", { skip: !fs.existsSync(stagingDir) && "sin data/staging local" }, async () => {
  const files = fs.readdirSync(stagingDir).filter((f) => f.endsWith(".final.json")).sort();
  assert.ok(files.length > 0, "Faltan archivos .final.json en data/staging");

  type StagingQ = {
    source_id: string;
    source_ref: string;
    clave?: string;
    clave_status?: string;
    review_status?: string;
    sealed?: boolean;
  };
  const activas: { id: string; clave: string }[] = [];
  for (const f of files) {
    const parsed = JSON.parse(fs.readFileSync(path.join(stagingDir, f), "utf-8")) as { questions: StagingQ[] };
    for (const q of parsed.questions) {
      if ((q.clave_status === "oficial" || q.clave_status === "ia_consenso") && q.review_status === "revisada" && !q.sealed) {
        assert.ok(q.clave && q.clave.length > 0, `Falta clave en ${q.source_id} ${q.source_ref}`);
        activas.push({ id: `${q.source_id}:${q.source_ref}`, clave: q.clave });
      }
    }
  }
  assert.equal(activas.length, 381);

  const idb = crearIDBMemoria();
  await prepararBase(idb, {
    sesiones: [{ id: "prac-381", perfil_id: "perf-1", modo: "libre", question_ids: activas.map((x) => x.id), estado: "abierta" }],
    claves: activas.map((x) => ({ id: x.id, clave: x.clave, explicacion: null })),
  });

  for (const item of activas) {
    for (const opt of ["A", "B", "C", "D"]) {
      const res = await corregirPregunta("prac-381", item.id, opt, { idb });
      assert.ok(res, `Debe corregir ${item.id}`);
      assert.equal(res.clave, item.clave);
      assert.equal(res.correcta, esOpcionCorrecta(item.clave, opt), `Discrepancia en ${item.id} opción ${opt}`);
    }
  }
});
