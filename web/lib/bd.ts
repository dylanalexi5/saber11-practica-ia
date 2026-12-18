// Envoltorio mínimo de IndexedDB («resaltador») sin dependencias externas (CONTRATOS §1).

export const NOMBRE_BD = "resaltador";
export const VERSION_BD = 1;
export const CLAVE_PREFERENCIA_SIN_INTERNET = "icfes_sin_internet";

export type NombreAlmacen =
  | "meta"
  | "preguntas"
  | "claves"
  | "sesiones"
  | "respuestas"
  | "hechas"
  | "repaso"
  | "salida";

export type MetaPaquete = {
  version: string;
  generado_el: string;
  descargado_el: string;
  total_preguntas: number;
  total_figuras: number;
  figuras_listas: number;
};

export type ClaveAlmacenada = { id: string; clave: string; explicacion: string | null };

export function crearAlmacenes(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "k" });
  if (!db.objectStoreNames.contains("preguntas")) db.createObjectStore("preguntas", { keyPath: "id" });
  if (!db.objectStoreNames.contains("claves")) db.createObjectStore("claves", { keyPath: "id" });
  if (!db.objectStoreNames.contains("sesiones")) {
    const s = db.createObjectStore("sesiones", { keyPath: "id" });
    s.createIndex("por_estado", "estado", { unique: false });
  }
  if (!db.objectStoreNames.contains("respuestas")) {
    const r = db.createObjectStore("respuestas", { keyPath: ["sesion_id", "question_id"] });
    r.createIndex("por_pregunta", "question_id", { unique: false });
  }
  if (!db.objectStoreNames.contains("hechas")) db.createObjectStore("hechas", { keyPath: "question_id" });
  if (!db.objectStoreNames.contains("repaso")) db.createObjectStore("repaso", { keyPath: "question_id" });
  if (!db.objectStoreNames.contains("salida")) db.createObjectStore("salida", { keyPath: "n", autoIncrement: true });
}

export function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((ok, err) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => err(r.error ?? new Error("Error de IndexedDB"));
  });
}

export function abrirBD(idb?: IDBFactory, version = VERSION_BD): Promise<IDBDatabase | null> {
  const factory = idb ?? (typeof indexedDB !== "undefined" ? indexedDB : undefined);
  if (!factory) return Promise.resolve(null);
  return new Promise((ok) => {
    try {
      const r = factory.open(NOMBRE_BD, version);
      r.onupgradeneeded = () => crearAlmacenes(r.result);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ok(null);
      r.onblocked = () => ok(null);
    } catch {
      ok(null);
    }
  });
}

/** Abre la base local o lanza un error claro si no está disponible; nunca finge guardado. */
export async function exigirBD(idb?: IDBFactory, version = VERSION_BD): Promise<IDBDatabase> {
  const db = await abrirBD(idb, version);
  if (!db) throw new Error("La base local no está disponible en este dispositivo.");
  return db;
}

export async function enTransaccion<T>(
  db: IDBDatabase,
  almacenes: NombreAlmacen[],
  modo: IDBTransactionMode,
  fn: (tx: IDBTransaction) => Promise<T>,
): Promise<T> {
  const tx = db.transaction(almacenes, modo);
  const done = new Promise<void>((ok, err) => {
    tx.oncomplete = () => ok();
    tx.onerror = () => err(tx.error ?? new Error("Transacción fallida"));
    tx.onabort = () => err(tx.error ?? new Error("Transacción abortada"));
  });
  let res: T;
  try {
    res = await fn(tx);
  } catch (e) {
    try {
      tx.abort();
    } catch {}
    await done.catch(() => {});
    throw e;
  }
  await done;
  return res;
}

export async function leerMeta<T>(k: string, idb?: IDBFactory): Promise<T | null> {
  const db = await abrirBD(idb);
  if (!db) return null;
  try {
    return await enTransaccion(db, ["meta"], "readonly", async (tx) => {
      const fila = (await req(tx.objectStore("meta").get(k))) as { k?: unknown; v?: unknown } | undefined;
      return fila && typeof fila === "object" && "v" in fila ? (fila.v as T) : null;
    });
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function guardarMeta(k: string, v: unknown, idb?: IDBFactory): Promise<boolean> {
  const db = await abrirBD(idb);
  if (!db) return false;
  try {
    await enTransaccion(db, ["meta"], "readwrite", async (tx) => {
      await req(tx.objectStore("meta").put({ k, v }));
    });
    return true;
  } catch {
    return false;
  } finally {
    db.close();
  }
}

export async function contarAlmacen(almacen: NombreAlmacen, idb?: IDBFactory): Promise<number> {
  const db = await abrirBD(idb);
  if (!db) return 0;
  try {
    return await enTransaccion(db, [almacen], "readonly", (tx) => req(tx.objectStore(almacen).count()));
  } catch {
    return 0;
  } finally {
    db.close();
  }
}

/** Reemplaza el paquete completo de forma atómica; conserva preguntas de sesiones abiertas. */
export async function guardarPaqueteLocal(
  preguntas: { id: string }[],
  claves: ClaveAlmacenada[],
  meta: MetaPaquete,
  idb?: IDBFactory,
  extrasMeta: Record<string, unknown> = {},
): Promise<boolean> {
  const db = await abrirBD(idb);
  if (!db) return false;
  try {
    await enTransaccion(db, ["preguntas", "claves", "sesiones", "meta"], "readwrite", async (tx) => {
      const stPreg = tx.objectStore("preguntas");
      const stClav = tx.objectStore("claves");
      const stSes = tx.objectStore("sesiones");
      const stMeta = tx.objectStore("meta");
      const nuevas = new Set(preguntas.map((p) => p.id));

      const sesiones = (await req(stSes.getAll())) as { estado?: string; question_ids?: unknown }[];
      const idsAbiertas = new Set<string>();
      for (const s of sesiones) {
        if (s?.estado === "abierta" && Array.isArray(s.question_ids)) {
          for (const qid of s.question_ids) if (typeof qid === "string" && !nuevas.has(qid)) idsAbiertas.add(qid);
        }
      }

      const preservadasPreg: unknown[] = [];
      const preservadasClav: unknown[] = [];
      for (const qid of idsAbiertas) {
        const p = await req(stPreg.get(qid));
        const c = await req(stClav.get(qid));
        if (p) preservadasPreg.push(p);
        if (c) preservadasClav.push(c);
      }

      await req(stPreg.clear());
      await req(stClav.clear());
      for (const p of [...preservadasPreg, ...preguntas]) await req(stPreg.put(p));
      for (const c of [...preservadasClav, ...claves]) await req(stClav.put(c));
      await req(stMeta.put({ k: "paquete", v: meta }));
      for (const [k, v] of Object.entries(extrasMeta)) await req(stMeta.put({ k, v }));
    });
    return true;
  } catch {
    return false;
  } finally {
    db.close();
  }
}

const METAS_PAQUETE = ["paquete", "figuras_urls", "ejes", "estado_en", "progreso", "motor_activado"];

/** Primera activación: exige todas las preguntas y al menos 95 % de las imágenes. */
export function cumpleUmbralInicial(meta: MetaPaquete | null | undefined, nPreguntas?: number): boolean {
  if (!meta) return false;
  if (nPreguntas !== undefined && nPreguntas <= 0) return false;
  if (meta.total_preguntas <= 0) return false;
  if (meta.total_figuras <= 0) return true;
  return meta.figuras_listas * 100 >= meta.total_figuras * 95;
}

/** Borra banco y lecturas del servidor sin tocar salida, sesiones ni respuestas (uso ante 401 no autorizado). */
export async function borrarBancoLocal(idb?: IDBFactory): Promise<boolean> {
  const db = await abrirBD(idb);
  if (!db) return false;
  try {
    await enTransaccion(db, ["preguntas", "claves", "hechas", "repaso", "meta"], "readwrite", async (tx) => {
      await req(tx.objectStore("preguntas").clear());
      await req(tx.objectStore("claves").clear());
      await req(tx.objectStore("hechas").clear());
      await req(tx.objectStore("repaso").clear());
      const stMeta = tx.objectStore("meta");
      for (const k of METAS_PAQUETE) await req(stMeta.delete(k));
    });
    return true;
  } catch {
    return false;
  } finally {
    db.close();
  }
}

const METAS_PERFIL = ["perfil", "progreso", "estado_en", "sesion_activa_id", "desfase_ms"];

/** Limpia sesiones, respuestas y estado del perfil tras «Empezar de cero» confirmado en servidor. */
export async function limpiarEstadoPerfilLocal(idb?: IDBFactory): Promise<boolean> {
  const db = await abrirBD(idb);
  if (!db) return false;
  try {
    await enTransaccion(db, ["sesiones", "respuestas", "hechas", "repaso", "salida", "meta"], "readwrite", async (tx) => {
      await req(tx.objectStore("sesiones").clear());
      await req(tx.objectStore("respuestas").clear());
      await req(tx.objectStore("hechas").clear());
      await req(tx.objectStore("repaso").clear());
      await req(tx.objectStore("salida").clear());
      const stMeta = tx.objectStore("meta");
      for (const k of METAS_PERFIL) await req(stMeta.delete(k));
    });
    return true;
  } catch {
    return false;
  } finally {
    db.close();
  }
}
