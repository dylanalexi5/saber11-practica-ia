// Descarga atómica del paquete sin internet y precarga reanudable de figuras (6 en 6).
// Lógica desacoplada de React y con dependencias inyectables para probarla en Node sin red.

import {
  borrarBancoLocal,
  CLAVE_PREFERENCIA_SIN_INTERNET,
  contarAlmacen,
  cumpleUmbralInicial,
  guardarMeta,
  guardarPaqueteLocal,
  leerMeta,
  type ClaveAlmacenada,
  type MetaPaquete,
} from "./bd.ts";
import { olvidarDatos } from "./datos.ts";
import { aplicarEstado, type EstadoServidor } from "./motor.ts";

export const CACHE_FIGURAS_PAQ = "figuras-paq";
const CONCURRENCIA_FIGURAS = 6;
const CLAVE_CONSENTIMIENTO_DATOS = "icfes_paquete_datos_ok";
const VENTANA_ESTADO_MS = 5_000;
const AVISO_LISTO_MS = 4_000;

export type PreferenciaSinInternet = "si" | "no" | null;

export type ProgresoDescarga = {
  etapa: "preguntas" | "figuras";
  listas: number;
  total: number;
};

export type PaqueteServidor = {
  v: 1;
  version: string;
  generado_el: string;
  preguntas: ({ id: string; sealed?: boolean; clave?: unknown } & Record<string, unknown>)[];
  claves: Record<string, { clave: string; explicacion: string | null }>;
  ejes: Record<string, string>;
  figuras: string[];
  originales: string[];
};

export type EstadoPaqueteUI = {
  fase: "vacio" | "pendiente_datos" | "descargando" | "pausado" | "listo" | "error";
  meta: MetaPaquete | null;
  faltanFiguras: number;
  persistente: boolean | null;
  motor: "local" | "servidor" | null;
  preferencia: PreferenciaSinInternet;
  progreso: ProgresoDescarga | null;
  avisoListo: boolean;
};

export type EntornoPaquete = {
  fetchFn?: typeof fetch;
  idb?: IDBFactory;
  caches?: CacheStorage;
  storage?: StorageManager;
  storageLocal?: Pick<Storage, "getItem" | "setItem">;
  connection?: { type?: string; saveData?: boolean };
  ahora?: () => Date;
  duracionAvisoMs?: number;
};

export const ESTADO_INICIAL_PAQUETE: EstadoPaqueteUI = {
  fase: "vacio",
  meta: null,
  faltanFiguras: 0,
  persistente: null,
  motor: null,
  preferencia: null,
  progreso: null,
  avisoListo: false,
};

let estadoActual: EstadoPaqueteUI = ESTADO_INICIAL_PAQUETE;
const oyentes = new Set<() => void>();
let descargaActiva: Promise<EstadoPaqueteUI> | null = null;
let sincronizacionActiva: Promise<void> | null = null;
let epocaBanco = 0;
let temporizadorAvisoListo: ReturnType<typeof setTimeout> | null = null;

function limpiarTemporizadorAviso(): void {
  if (temporizadorAvisoListo !== null) {
    clearTimeout(temporizadorAvisoListo);
    temporizadorAvisoListo = null;
  }
}

function programarOcultarAvisoListo(ms: number): void {
  limpiarTemporizadorAviso();
  if (ms <= 0) return;
  temporizadorAvisoListo = setTimeout(() => {
    temporizadorAvisoListo = null;
    if (estadoActual.avisoListo) avisar({ ...estadoActual, avisoListo: false });
  }, ms);
  if (typeof temporizadorAvisoListo === "object" && temporizadorAvisoListo && "unref" in temporizadorAvisoListo) {
    (temporizadorAvisoListo as { unref?: () => void }).unref?.();
  }
}

export function ocultarAvisoSinInternetListo(): void {
  limpiarTemporizadorAviso();
  if (estadoActual.avisoListo) avisar({ ...estadoActual, avisoListo: false });
}

function avisar(nuevo: EstadoPaqueteUI): EstadoPaqueteUI {
  estadoActual = nuevo;
  oyentes.forEach((f) => f());
  return nuevo;
}

export function suscribirPaquete(f: () => void): () => void {
  oyentes.add(f);
  return () => {
    oyentes.delete(f);
  };
}

export function leerEstadoPaqueteLocal(): EstadoPaqueteUI {
  return estadoActual;
}

function resolverEntorno(entorno: EntornoPaquete = {}) {
  const win = typeof window !== "undefined" ? window : undefined;
  const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { connection?: { type?: string; saveData?: boolean } }) : undefined;
  const baseFetch = entorno.fetchFn ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  return {
    fetchFn: baseFetch,
    idb: entorno.idb,
    caches: entorno.caches ?? (typeof caches !== "undefined" ? caches : undefined),
    storage: entorno.storage ?? nav?.storage,
    storageLocal: entorno.storageLocal ?? (win ? win.localStorage : undefined),
    connection: entorno.connection ?? nav?.connection,
    ahora: entorno.ahora ?? (() => new Date()),
    duracionAvisoMs: entorno.duracionAvisoMs ?? AVISO_LISTO_MS,
  };
}

export function leerPreferenciaSinInternet(entorno: EntornoPaquete = {}): PreferenciaSinInternet {
  const { storageLocal } = resolverEntorno(entorno);
  try {
    const raw = storageLocal?.getItem(CLAVE_PREFERENCIA_SIN_INTERNET);
    return raw === "si" || raw === "no" ? raw : null;
  } catch {
    return null;
  }
}

export function guardarPreferenciaSinInternet(
  valor: "si" | "no",
  entorno: EntornoPaquete = {},
): PreferenciaSinInternet {
  const { storageLocal } = resolverEntorno(entorno);
  try {
    storageLocal?.setItem(CLAVE_PREFERENCIA_SIN_INTERNET, valor);
    if (valor === "si") storageLocal?.setItem(CLAVE_CONSENTIMIENTO_DATOS, "1");
  } catch {}
  avisar({ ...estadoActual, preferencia: valor });
  return valor;
}

/** En datos móviles (o ahorro de datos) pide consentimiento una vez antes de descargar. */
export function requiereConfirmarDatos(entorno: EntornoPaquete = {}): boolean {
  const { connection, storageLocal } = resolverEntorno(entorno);
  if (!connection) return false;
  const enDatos = connection.type === "cellular" || connection.saveData === true;
  if (!enDatos) return false;
  try {
    return storageLocal?.getItem(CLAVE_CONSENTIMIENTO_DATOS) !== "1";
  } catch {
    return true;
  }
}

function recordarConsentimientoDatos(storageLocal?: Pick<Storage, "getItem" | "setItem">): void {
  try {
    storageLocal?.setItem(CLAVE_CONSENTIMIENTO_DATOS, "1");
  } catch {}
}

async function esNoAutorizado401(res: Response): Promise<boolean> {
  if (res.redirected && res.url) {
    try {
      if (new URL(res.url, "http://localhost").pathname === "/login") return true;
    } catch {}
  }
  if (res.status !== 401) return false;
  const cuerpo = (await res.clone().json().catch(() => null)) as { error?: unknown } | null;
  return cuerpo?.error !== "sin perfil";
}

async function limpiarBancoDesautorizado(env: ReturnType<typeof resolverEntorno>): Promise<void> {
  epocaBanco++;
  await borrarBancoLocal(env.idb);
  if (env.caches?.delete) await env.caches.delete(CACHE_FIGURAS_PAQ).catch(() => {});
  olvidarDatos();
}

/** Limpia banco y lecturas locales ante código vencido (401) sin tocar salida, sesiones ni respuestas. */
export async function invalidarBancoPorNoAutorizado(entorno: EntornoPaquete = {}): Promise<void> {
  const env = resolverEntorno(entorno);
  await limpiarBancoDesautorizado(env);
  await refrescarEstadoPaquete(entorno);
}

export function validarPaquete(raw: unknown): PaqueteServidor | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Partial<PaqueteServidor>;
  if (p.v !== 1 || typeof p.version !== "string" || !p.version) return null;
  if (typeof p.generado_el !== "string" || !Array.isArray(p.preguntas) || p.preguntas.length === 0) {
    return null;
  }
  if (!p.claves || typeof p.claves !== "object" || Array.isArray(p.claves)) return null;
  if (!Array.isArray(p.figuras)) return null;
  for (const item of p.preguntas) {
    if (!item || typeof item !== "object") return null;
    const id = (item as { id?: unknown }).id;
    if (typeof id !== "string" || !id) return null;
    const clave = p.claves[id];
    if (!clave || typeof clave !== "object" || typeof clave.clave !== "string" || !clave.clave) {
      return null;
    }
  }
  return p as PaqueteServidor;
}

async function bajarFigurasEnLotes(
  urls: string[],
  cacheStorage: CacheStorage | undefined,
  fetchFn: typeof fetch,
  alAvanzar?: (listas: number, total: number, persistir: boolean) => Promise<void> | void,
): Promise<{ listas: number; noAutorizado: boolean; iniciales: number }> {
  if (!cacheStorage || !urls.length) return { listas: 0, noAutorizado: false, iniciales: 0 };
  const cache = await cacheStorage.open(CACHE_FIGURAS_PAQ);
  const faltantes: string[] = [];
  for (const u of urls) {
    if (!(await cache.match(u))) faltantes.push(u);
  }
  const iniciales = urls.length - faltantes.length;
  let listasActual = iniciales;
  await alAvanzar?.(listasActual, urls.length, false);

  let noAutorizado = false;
  for (let i = 0; i < faltantes.length; i += CONCURRENCIA_FIGURAS) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) break;
    const lote = faltantes.slice(i, i + CONCURRENCIA_FIGURAS);
    let erroresRed = 0;
    await Promise.all(
      lote.map(async (u) => {
        try {
          const r = await fetchFn(u, { mode: "cors", credentials: "omit", cache: "no-cache" });
          if (await esNoAutorizado401(r)) {
            noAutorizado = true;
            return;
          }
          if (r.ok) {
            await cache.put(u, r);
            listasActual++;
            await alAvanzar?.(listasActual, urls.length, false);
          }
        } catch {
          erroresRed++;
        }
      }),
    );
    if (noAutorizado) return { listas: 0, noAutorizado: true, iniciales };
    await alAvanzar?.(listasActual, urls.length, true);
    if (erroresRed === lote.length && typeof navigator !== "undefined" && navigator.onLine === false) break;
  }
  let listas = 0;
  for (const u of urls) if (await cache.match(u)) listas++;
  if (listas === urls.length) {
    const vigentes = new Set(urls);
    const previas = await cache.keys();
    await Promise.all(previas.filter((req) => !vigentes.has(req.url)).map((req) => cache.delete(req)));
  }
  return { listas, noAutorizado: false, iniciales };
}

/** Lee de IndexedDB el estado actual del paquete sin hacer red (no pisa una descarga en curso). */
export async function refrescarEstadoPaquete(entorno: EntornoPaquete = {}): Promise<EstadoPaqueteUI> {
  if (descargaActiva) return estadoActual;
  const env = resolverEntorno(entorno);
  const preferencia = leerPreferenciaSinInternet(entorno);
  const [meta, persistente, motor, activado] = await Promise.all([
    leerMeta<MetaPaquete>("paquete", env.idb),
    leerMeta<boolean>("persistente", env.idb),
    leerMeta<"local" | "servidor">("motor", env.idb),
    leerMeta<boolean>("motor_activado", env.idb),
  ]);
  if (!meta) {
    const fase = requiereConfirmarDatos(entorno) ? "pendiente_datos" : "vacio";
    return avisar({
      fase,
      meta: null,
      faltanFiguras: 0,
      persistente,
      motor,
      preferencia,
      progreso: null,
      avisoListo: estadoActual.avisoListo,
    });
  }
  const faltan = Math.max(0, meta.total_figuras - meta.figuras_listas);
  const listo = activado === true || cumpleUmbralInicial(meta);
  const fase = listo ? "listo" : "pausado";
  return avisar({
    fase,
    meta,
    faltanFiguras: faltan,
    persistente,
    motor,
    preferencia,
    progreso: !listo && faltan > 0 ? { etapa: "figuras", listas: meta.figuras_listas, total: meta.total_figuras } : null,
    avisoListo: listo ? estadoActual.avisoListo : false,
  });
}

/**
 * Descarga (o reanuda) el paquete completo y sus figuras.
 * Si el servidor responde `304`, conserva el banco local sin reescribir IndexedDB.
 */
export function descargarPaquete(
  opciones: { aceptarDatos?: boolean; forzarAviso?: boolean; silencioso?: boolean; entorno?: EntornoPaquete } = {},
): Promise<EstadoPaqueteUI> {
  if (descargaActiva) return descargaActiva;
  descargaActiva = ejecutarDescarga(opciones).finally(() => {
    descargaActiva = null;
  });
  return descargaActiva;
}

async function ejecutarDescarga(
  opciones: { aceptarDatos?: boolean; forzarAviso?: boolean; silencioso?: boolean; entorno?: EntornoPaquete },
): Promise<EstadoPaqueteUI> {
  const env = resolverEntorno(opciones.entorno);
  if (opciones.aceptarDatos) recordarConsentimientoDatos(env.storageLocal);
  const preferencia = leerPreferenciaSinInternet(opciones.entorno);
  if (requiereConfirmarDatos(opciones.entorno)) {
    return refrescarEstadoPaquete(opciones.entorno);
  }

  const [metaPrevia, persistentePrevio, motorPrevio, activadoPrevioRaw] = await Promise.all([
    leerMeta<MetaPaquete>("paquete", env.idb),
    leerMeta<boolean>("persistente", env.idb),
    leerMeta<"local" | "servidor">("motor", env.idb),
    leerMeta<boolean>("motor_activado", env.idb),
  ]);
  const activadoPrevio = activadoPrevioRaw === true;
  const silencioso = !!opciones.silencioso && activadoPrevio;
  if (!silencioso) limpiarTemporizadorAviso();
  const preguntasLocales = metaPrevia ? await contarAlmacen("preguntas", env.idb) : 0;

  if (!silencioso) {
    avisar({
      fase: "descargando",
      meta: metaPrevia,
      faltanFiguras: metaPrevia ? Math.max(0, metaPrevia.total_figuras - metaPrevia.figuras_listas) : 0,
      persistente: persistentePrevio,
      motor: motorPrevio,
      preferencia,
      progreso: { etapa: "preguntas", listas: 0, total: metaPrevia?.total_figuras ?? 0 },
      avisoListo: false,
    });
  }

  const miEpoca = epocaBanco;

  try {
    const headers: Record<string, string> = {};
    if (metaPrevia?.version && preguntasLocales > 0) {
      headers["If-None-Match"] = `"${metaPrevia.version}"`;
    }
    const res = await env.fetchFn("/api/paquete", { headers });
    if (await esNoAutorizado401(res) || miEpoca !== epocaBanco) {
      await limpiarBancoDesautorizado(env);
      return avisar({
        fase: "vacio",
        meta: null,
        faltanFiguras: 0,
        persistente: persistentePrevio,
        motor: motorPrevio,
        preferencia: leerPreferenciaSinInternet(opciones.entorno),
        progreso: null,
        avisoListo: false,
      });
    }

    let metaVigente = metaPrevia;
    let urlsFiguras = (await leerMeta<string[]>("figuras_urls", env.idb)) ?? [];
    let descargoNuevoBanco = false;

    if (res.status === 304 && metaPrevia) {
      metaVigente = metaPrevia;
    } else if (res.ok) {
      const bruto = await res.json().catch(() => null);
      const paq = validarPaquete(bruto);
      if (!paq) throw new Error("Paquete inválido");

      // Defensa adicional: jamás guardar ítems sealed ni propiedades clave dentro de `preguntas`.
      const preguntasLimpias = paq.preguntas
        .filter((q) => q && typeof q.id === "string" && q.sealed !== true)
        .map((q) => {
          const copia = { ...q };
          delete copia.clave;
          delete copia.sealed;
          return copia;
        });

      const clavesLista: ClaveAlmacenada[] = [];
      for (const q of preguntasLimpias) {
        const c = paq.claves[q.id];
        if (c && typeof c.clave === "string") {
          clavesLista.push({ id: q.id, clave: c.clave, explicacion: c.explicacion ?? null });
        }
      }

      urlsFiguras = paq.figuras.filter((u): u is string => typeof u === "string" && u.length > 0);
      const nuevaMeta: MetaPaquete = {
        version: paq.version,
        generado_el: paq.generado_el,
        descargado_el: env.ahora().toISOString(),
        total_preguntas: preguntasLimpias.length,
        total_figuras: urlsFiguras.length,
        figuras_listas: 0,
      };
      if (miEpoca !== epocaBanco) {
        await limpiarBancoDesautorizado(env);
        return avisar({
          fase: "vacio",
          meta: null,
          faltanFiguras: 0,
          persistente: persistentePrevio,
          motor: motorPrevio,
          preferencia: leerPreferenciaSinInternet(opciones.entorno),
          progreso: null,
          avisoListo: false,
        });
      }
      const extras: Record<string, unknown> = {
        figuras_urls: urlsFiguras,
        ejes: paq.ejes,
      };
      const activadoEnPaquete = cumpleUmbralInicial(nuevaMeta, preguntasLimpias.length);
      if (activadoEnPaquete) extras.motor_activado = true;
      const guardada = await guardarPaqueteLocal(preguntasLimpias, clavesLista, nuevaMeta, env.idb, extras);
      if (!guardada) throw new Error("No se pudo guardar en IndexedDB");
      metaVigente = nuevaMeta;
      descargoNuevoBanco = true;
    } else {
      throw new Error(`Error ${res.status}`);
    }

    let figurasGuardadas = metaVigente?.figuras_listas ?? 0;
    const resFiguras = await bajarFigurasEnLotes(urlsFiguras, env.caches, env.fetchFn, async (listas, total, persistir) => {
      if (miEpoca !== epocaBanco) return;
      if (persistir && metaVigente && listas > figurasGuardadas) {
        metaVigente = { ...metaVigente, figuras_listas: listas };
        figurasGuardadas = listas;
        await guardarMeta("paquete", metaVigente, env.idb);
      }
      if (!silencioso) {
        avisar({
          fase: "descargando",
          meta: metaVigente,
          faltanFiguras: Math.max(0, total - listas),
          persistente: persistentePrevio,
          motor: motorPrevio,
          preferencia,
          progreso: { etapa: "figuras", listas, total },
          avisoListo: false,
        });
      }
    });
    if (resFiguras.noAutorizado || miEpoca !== epocaBanco) {
      await limpiarBancoDesautorizado(env);
      return avisar({
        fase: "vacio",
        meta: null,
        faltanFiguras: 0,
        persistente: persistentePrevio,
        motor: motorPrevio,
        preferencia: leerPreferenciaSinInternet(opciones.entorno),
        progreso: null,
        avisoListo: false,
      });
    }
    if (metaVigente && resFiguras.listas !== metaVigente.figuras_listas) {
      metaVigente = { ...metaVigente, figuras_listas: resFiguras.listas };
      await guardarMeta("paquete", metaVigente, env.idb);
    }

    let persistente = persistentePrevio;
    if (persistente === null && env.storage?.persist) {
      try {
        persistente = await env.storage.persist();
        await guardarMeta("persistente", persistente, env.idb);
      } catch {}
    }

    const faltan = metaVigente ? Math.max(0, metaVigente.total_figuras - metaVigente.figuras_listas) : 0;
    const umbralOk = cumpleUmbralInicial(metaVigente, metaVigente?.total_preguntas);
    const yaMarcado = activadoPrevio || (descargoNuevoBanco && (metaVigente?.total_figuras ?? 0) === 0 && umbralOk);
    if (!yaMarcado && umbralOk) {
      await guardarMeta("motor_activado", true, env.idb);
    }
    const activadoAhora = activadoPrevio || umbralOk;
    if (!activadoAhora) {
      return avisar({
        fase: "pausado",
        meta: metaVigente,
        faltanFiguras: faltan,
        persistente,
        motor: motorPrevio,
        preferencia,
        progreso: metaVigente ? { etapa: "figuras", listas: metaVigente.figuras_listas, total: metaVigente.total_figuras } : null,
        avisoListo: false,
      });
    }
    const primeraVez = !activadoPrevio && umbralOk;
    const mostrarAviso = !silencioso && (primeraVez || !!opciones.forzarAviso || (descargoNuevoBanco && activadoAhora));
    if (mostrarAviso) programarOcultarAvisoListo(env.duracionAvisoMs);
    return avisar({
      fase: "listo",
      meta: metaVigente,
      faltanFiguras: faltan,
      persistente,
      motor: motorPrevio,
      preferencia,
      progreso: null,
      avisoListo: mostrarAviso,
    });
  } catch {
    if (miEpoca !== epocaBanco) {
      return avisar({
        fase: "vacio",
        meta: null,
        faltanFiguras: 0,
        persistente: persistentePrevio,
        motor: motorPrevio,
        preferencia: leerPreferenciaSinInternet(opciones.entorno),
        progreso: null,
        avisoListo: false,
      });
    }
    const faltan = metaPrevia ? Math.max(0, metaPrevia.total_figuras - metaPrevia.figuras_listas) : 0;
    const listo = activadoPrevio || cumpleUmbralInicial(metaPrevia);
    const faseError = !metaPrevia ? "error" : listo ? "listo" : "pausado";
    return avisar({
      fase: faseError,
      meta: metaPrevia,
      faltanFiguras: faltan,
      persistente: persistentePrevio,
      motor: motorPrevio,
      preferencia,
      progreso: !listo && faltan > 0 && metaPrevia
        ? { etapa: "figuras", listas: metaPrevia.figuras_listas, total: metaPrevia.total_figuras }
        : null,
      avisoListo: false,
    });
  }
}

/** Comprueba `/api/estado` en segundo plano (coalescando llamadas concurrentes o recién hechas) y actualiza el paquete si la versión cambió y la estudiante activó el modo. */
export function sincronizarPaqueteSiConviene(
  entorno: EntornoPaquete = {},
  opciones: { forzar?: boolean; forzarAviso?: boolean } = {},
): Promise<void> {
  if (sincronizacionActiva) return sincronizacionActiva;
  sincronizacionActiva = ejecutarSincronizacion(entorno, opciones).finally(() => {
    sincronizacionActiva = null;
  });
  return sincronizacionActiva;
}

async function ejecutarSincronizacion(
  entorno: EntornoPaquete,
  opciones: { forzar?: boolean; forzarAviso?: boolean },
): Promise<void> {
  const env = resolverEntorno(entorno);
  const preferencia = leerPreferenciaSinInternet(entorno);
  if (!opciones.forzar) {
    const [motorPrevio, estadoEnIso, metaPrevia, preguntasLocales] = await Promise.all([
      leerMeta<"local" | "servidor">("motor", env.idb),
      leerMeta<string>("estado_en", env.idb),
      leerMeta<MetaPaquete>("paquete", env.idb),
      contarAlmacen("preguntas", env.idb),
    ]);
    const estadoEnMs = estadoEnIso ? Date.parse(estadoEnIso) : NaN;
    const difMs = env.ahora().getTime() - estadoEnMs;
    const faltan = metaPrevia ? metaPrevia.total_figuras - metaPrevia.figuras_listas : 0;
    const bancoListo =
      motorPrevio === "servidor" ||
      preferencia !== "si" ||
      (!!metaPrevia && preguntasLocales > 0 && faltan <= 0);
    if (motorPrevio !== null && bancoListo && Number.isFinite(difMs) && difMs >= 0 && difMs < VENTANA_ESTADO_MS) {
      if (estadoActual.fase !== "error") await refrescarEstadoPaquete(entorno);
      return;
    }
  }
  try {
    const r = await env.fetchFn("/api/estado");
    if (!r.ok) {
      if (await esNoAutorizado401(r)) {
        await limpiarBancoDesautorizado(env);
      }
      await refrescarEstadoPaquete(entorno);
      return;
    }
    const estado = (await r.json()) as Partial<EstadoServidor>;
    const motor = estado.motor === "local" ? "local" : "servidor";
    await guardarMeta("motor", motor, env.idb);
    await guardarMeta("estado_en", env.ahora().toISOString(), env.idb);

    if (motor !== "local") {
      await refrescarEstadoPaquete(entorno);
      return;
    }
    if (estado.perfil?.id && estado.progreso && estado.hora) {
      await aplicarEstado(estado as EstadoServidor, { idb: env.idb, ahora: env.ahora });
    }
    if (leerPreferenciaSinInternet(entorno) !== "si") {
      await refrescarEstadoPaquete(entorno);
      return;
    }

    const [meta, preguntasLocales, activado] = await Promise.all([
      leerMeta<MetaPaquete>("paquete", env.idb),
      contarAlmacen("preguntas", env.idb),
      leerMeta<boolean>("motor_activado", env.idb),
    ]);
    const faltan = meta ? meta.total_figuras - meta.figuras_listas : 0;
    if (!meta || preguntasLocales === 0 || meta.version !== estado.paquete_version || faltan > 0) {
      const silencioso = activado === true && !opciones.forzarAviso;
      await descargarPaquete({ aceptarDatos: true, forzarAviso: opciones.forzarAviso, silencioso, entorno });
      return;
    }
    if (opciones.forzarAviso) {
      programarOcultarAvisoListo(env.duracionAvisoMs);
      avisar({
        fase: "listo",
        meta,
        faltanFiguras: 0,
        persistente: await leerMeta<boolean>("persistente", env.idb),
        motor,
        preferencia: "si",
        progreso: null,
        avisoListo: true,
      });
      return;
    }
    await refrescarEstadoPaquete(entorno);
  } catch {
    await refrescarEstadoPaquete(entorno);
  }
}

/** Activa el modo sin internet en este celular y comienza la descarga en segundo plano. */
export async function activarSinInternet(entorno: EntornoPaquete = {}): Promise<void> {
  guardarPreferenciaSinInternet("si", entorno);
  await sincronizarPaqueteSiConviene(entorno, { forzar: true, forzarAviso: true });
}

/** Desactiva el modo sin internet en este celular y borra preguntas, claves e imágenes locales. */
export async function borrarDescargaSinInternet(entorno: EntornoPaquete = {}): Promise<void> {
  const env = resolverEntorno(entorno);
  limpiarTemporizadorAviso();
  guardarPreferenciaSinInternet("no", entorno);
  await limpiarBancoDesautorizado(env);
  await refrescarEstadoPaquete(entorno);
}

/** Formato discreto: «hoy», «ayer» o «hace N días». */
export function textoAntiguedad(iso: string, ahora = new Date()): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const dias = Math.max(0, Math.floor((ahora.getTime() - t) / 86_400_000));
  if (dias === 0) return "hoy";
  if (dias === 1) return "ayer";
  return `hace ${dias} días`;
}
