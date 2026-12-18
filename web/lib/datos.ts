// Caché de lecturas en el teléfono: lo último conocido se pinta al instante y se actualiza por detrás.
// Sin React, para poder probarla; el gancho está en useDatos.ts. Aquí solo van respuestas de GET
// propias (perfil, filtros, progreso): nunca claves de respuestas, que el servidor da al contestar.

const PREFIJO = "icfes_datos:v1:";
const VIDA_PRECARGA = 10 * 60_000;

type Entrada = { v: unknown; t: number };
const memoria = new Map<string, Entrada>();
const enVuelo = new Map<string, Promise<unknown>>();
const precargas = new Map<string, { p: Promise<unknown>; t: number }>();
const oyentes = new Set<() => void>();
let generacion = 0; // sube al olvidar: lo que venga en camino ya no se guarda

const avisar = () => oyentes.forEach((f) => f());

function almacen(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null; // navegación privada con el almacenamiento bloqueado
  }
}

function entrada(ruta: string): Entrada | undefined {
  const m = memoria.get(ruta);
  if (m) return m;
  try {
    const e = JSON.parse(almacen()?.getItem(PREFIJO + ruta) ?? "null") as Entrada | null;
    if (!e || typeof e.t !== "number" || e.v === undefined) return undefined;
    memoria.set(ruta, e); // la misma referencia en cada lectura
    return e;
  } catch {
    return undefined;
  }
}

export function suscribir(f: () => void): () => void {
  oyentes.add(f);
  return () => { oyentes.delete(f); };
}

export function leer<T>(ruta: string): T | undefined {
  return entrada(ruta)?.v as T | undefined;
}

/** Milisegundos desde que se trajo; infinito si no hay nada. */
export function edad(ruta: string, ahora = Date.now()): number {
  const e = entrada(ruta);
  return e ? ahora - e.t : Infinity;
}

export function poner(ruta: string, v: unknown): void {
  const e = { v, t: Date.now() };
  memoria.set(ruta, e);
  try {
    almacen()?.setItem(PREFIJO + ruta, JSON.stringify(e));
  } catch {} // lleno: sigue en memoria
  avisar();
}

export function quitar(ruta: string): void {
  memoria.delete(ruta);
  enVuelo.delete(ruta);
  try {
    almacen()?.removeItem(PREFIJO + ruta);
  } catch {}
  avisar();
}

/** Otro perfil, empezar de cero o acceso vencido: no queda nada de lo anterior en este teléfono. */
export function olvidarDatos(): void {
  generacion++;
  memoria.clear();
  enVuelo.clear();
  precargas.clear();
  const s = almacen();
  if (s) for (const k of Object.keys(s)) if (k.startsWith(PREFIJO)) s.removeItem(k);
  avisar();
}

async function traer<T>(ruta: string): Promise<T> {
  const r = await fetch(ruta);
  if (r.ok) return r.json() as Promise<T>;
  const { error } = (await r.json().catch(() => ({}))) as { error?: string };
  if (r.status === 401 && error === "no autorizado") {
    // Venció el código de acceso: no se sigue mostrando lo guardado
    olvidarDatos();
    if (typeof location !== "undefined") location.replace("/login");
  }
  throw new Error(`${r.status}`);
}

/** Trae y guarda. Quien pida lo mismo mientras viaja comparte la misma petición. */
export function pedir<T>(ruta: string): Promise<T> {
  const ya = enVuelo.get(ruta);
  if (ya) return ya as Promise<T>;
  const g = generacion;
  const p: Promise<T> = traer<T>(ruta)
    .then((v) => {
      if (g === generacion && enVuelo.get(ruta) === p) poner(ruta, v);
      return v;
    })
    .finally(() => { if (enVuelo.get(ruta) === p) enVuelo.delete(ruta); });
  enVuelo.set(ruta, p);
  return p;
}

/** Como `pedir`, pero sin conformarse con una petición que salió antes del cambio. */
export function refrescar(ruta: string): void {
  enVuelo.delete(ruta);
  pedir(ruta).catch(() => {});
}

/** Ruta de un lote de preguntas. La misma al precargar y al practicar. */
export function rutaPreguntas(f: { prueba?: string | null; eje?: string | null; n?: string | number | null }): string {
  const p = new URLSearchParams();
  for (const k of ["prueba", "eje", "n"] as const) if (f[k]) p.set(k, String(f[k]));
  return `/api/questions?${p}`;
}

/** Adelanta un lote de preguntas. Solo en memoria y de un solo uso: cada práctica es distinta. */
export function precargar(ruta: string, ahora = Date.now()): void {
  const ya = precargas.get(ruta);
  if (ya && ahora - ya.t < VIDA_PRECARGA) return;
  const p = traer<unknown>(ruta);
  precargas.set(ruta, { p, t: ahora });
  p.catch(() => { if (precargas.get(ruta)?.p === p) precargas.delete(ruta); });
}

export function tomarPrecarga<T>(ruta: string, ahora = Date.now()): Promise<T> | null {
  const ya = precargas.get(ruta);
  precargas.delete(ruta);
  return ya && ahora - ya.t < VIDA_PRECARGA ? (ya.p as Promise<T>) : null;
}

/** Al responder cambia lo que ya vio: un lote adelantado podría repetir una pregunta reciente. */
export function descartarPrecargas(): void {
  precargas.clear();
}
