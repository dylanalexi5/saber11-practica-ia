// Sincronización local -> servidor (`POST /api/sync`): lotes de 50, en orden, uno a la vez,
// espera exponencial y vaciado previo de la cola vieja de localStorage (CONTRATOS §5).

import { abrirBD, enTransaccion, req } from "./bd.ts";
import {
  colaViejaDetenida,
  limpiarSesionLocal,
  obtenerColaLocal,
  obtenerSesionLocal,
  sincronizarColaLocal,
} from "./colaOffline.ts";
import { refrescar } from "./datos.ts";
import type { EntradaSalida, RespuestaLocal, SesionLocalV2 } from "./motor.ts";
import {
  borrarDescargaSinInternet,
  invalidarBancoPorNoAutorizado,
  sincronizarPaqueteSiConviene,
} from "./paquete.ts";
import type { RespuestaSync } from "./syncServidor.ts";

export const TAMANO_LOTE_SYNC = 50;
export const MAX_BYTES_LOTE_SYNC = 180 * 1024;
export const ESPERA_INICIAL_MS = 2_000;
export const ESPERA_MAX_MS = 300_000;

export type EstadoSincroniaUI = {
  pendientes: number;
  sincronizando: boolean;
  esperaMs: number;
  fallos: number;
  online: boolean;
  requiereAcceso: "codigo" | "perfil" | null;
  avisoRetirada: boolean;
};

export type EntornoSincronia = {
  fetchFn?: typeof fetch;
  idb?: IDBFactory;
  caches?: CacheStorage;
  storageLocal?: Pick<Storage, "getItem" | "setItem">;
  ahora?: () => Date;
  uuid?: () => string;
  online?: () => boolean;
  visible?: () => boolean;
  ignorarMotor?: boolean;
  programarReintento?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  cancelarReintento?: (t: ReturnType<typeof setTimeout>) => void;
  alConfirmar?: () => Promise<void> | void;
};

export type ResultadoSincronia = {
  enviadas: number;
  rechazadas: number;
  pendientes: number;
  detenida: boolean;
};

const ESTADO_INICIAL_SINCRONIA: EstadoSincroniaUI = {
  pendientes: 0,
  sincronizando: false,
  esperaMs: 0,
  fallos: 0,
  online: true,
  requiereAcceso: null,
  avisoRetirada: false,
};

let estadoActual: EstadoSincroniaUI = ESTADO_INICIAL_SINCRONIA;
const oyentes = new Set<() => void>();
let activa: Promise<ResultadoSincronia> | null = null;
let proxima: Promise<ResultadoSincronia> | null = null;
let temporizadorReintento: ReturnType<typeof setTimeout> | null = null;
let transicionEnCurso: Promise<{ lista: boolean; sincronizoAlgo: boolean }> | null = null;

function avisar(parcial: Partial<EstadoSincroniaUI>): EstadoSincroniaUI {
  estadoActual = { ...estadoActual, ...parcial };
  oyentes.forEach((f) => f());
  return estadoActual;
}

export function suscribirSincronia(f: () => void): () => void {
  oyentes.add(f);
  return () => {
    oyentes.delete(f);
  };
}

export function leerEstadoSincroniaLocal(): EstadoSincroniaUI {
  return estadoActual;
}

export function calcularEsperaMs(fallos: number): number {
  if (fallos <= 0) return 0;
  return Math.min(ESPERA_INICIAL_MS * 2 ** (fallos - 1), ESPERA_MAX_MS);
}

export function descartarAvisoRetirada(): void {
  if (estadoActual.avisoRetirada) avisar({ avisoRetirada: false });
}

export function reiniciarAccesoSincronia(): void {
  if (estadoActual.requiereAcceso !== null) avisar({ requiereAcceso: null, fallos: 0, esperaMs: 0 });
}

function resolverEntorno(entorno: EntornoSincronia = {}) {
  const baseFetch = entorno.fetchFn ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  return {
    fetchFn: baseFetch,
    idb: entorno.idb,
    caches: entorno.caches ?? (typeof caches !== "undefined" ? caches : undefined),
    storageLocal: entorno.storageLocal ?? (typeof window !== "undefined" ? window.localStorage : undefined),
    ahora: entorno.ahora ?? (() => new Date()),
    uuid: entorno.uuid ?? (() => crypto.randomUUID()),
    online: entorno.online ?? (() => (typeof navigator === "undefined" ? true : navigator.onLine !== false)),
    visible:
      entorno.visible ??
      (() => (typeof document === "undefined" ? true : document.visibilityState !== "hidden")),
    ignorarMotor: entorno.ignorarMotor ?? false,
    programarReintento: entorno.programarReintento ?? ((fn: () => void, ms: number) => setTimeout(fn, ms)),
    cancelarReintento: entorno.cancelarReintento ?? ((t: ReturnType<typeof setTimeout>) => clearTimeout(t)),
    alConfirmar: entorno.alConfirmar,
  };
}

function limpiarTimer(env: ReturnType<typeof resolverEntorno>) {
  if (temporizadorReintento !== null) {
    env.cancelarReintento(temporizadorReintento);
    temporizadorReintento = null;
  }
}

function filtrarPendientes(salidas: EntradaSalida[], perfilId: string | null): EntradaSalida[] {
  return salidas
    .filter((op) => !op.ajena && (!perfilId || op.perfil_id === perfilId))
    .sort((a, b) => (a.n ?? 0) - (b.n ?? 0));
}

/** Cuenta las operaciones pendientes en `salida` (para el perfil actual). */
export async function contarPendientesSalida(idb?: IDBFactory): Promise<number> {
  const db = await abrirBD(idb);
  if (!db) return 0;
  try {
    return await enTransaccion(db, ["meta", "salida"], "readonly", async (tx) => {
      const filaPerfil = (await req(tx.objectStore("meta").get("perfil"))) as { v?: { id?: unknown } } | undefined;
      const perfilId = typeof filaPerfil?.v?.id === "string" ? filaPerfil.v.id : null;
      const salidas = (await req(tx.objectStore("salida").getAll())) as EntradaSalida[];
      return filtrarPendientes(salidas, perfilId).length;
    });
  } catch {
    return 0;
  } finally {
    db.close();
  }
}

/** Cuenta todo cambio local sin confirmar (tanto `salida` nueva como la cola vieja de `localStorage`). */
export async function contarPendientesTotales(idb?: IDBFactory): Promise<number> {
  const [enSalida, enVieja] = await Promise.all([
    contarPendientesSalida(idb),
    Promise.resolve(typeof window !== "undefined" ? obtenerColaLocal().length : 0),
  ]);
  return enSalida + enVieja;
}

/** Actualiza el estado de sincronía desde IndexedDB sin hacer red. */
export async function refrescarEstadoSincronia(entorno: EntornoSincronia = {}): Promise<EstadoSincroniaUI> {
  const env = resolverEntorno(entorno);
  const pendientes = await contarPendientesSalida(env.idb);
  return avisar({ pendientes, online: env.online() });
}

function armarLote(pendientes: EntradaSalida[], dispositivo: string, enviadaEl: string) {
  const lote: EntradaSalida[] = [];
  for (const op of pendientes.slice(0, TAMANO_LOTE_SYNC)) {
    const candidato = [...lote, op];
    const cuerpo = JSON.stringify({
      v: 1,
      dispositivo,
      enviada_el: enviadaEl,
      ops: candidato.map((x) => ({ op_id: x.op_id, tipo: x.tipo, datos: x.datos })),
    });
    if (lote.length > 0 && cuerpo.length > MAX_BYTES_LOTE_SYNC) break;
    lote.push(op);
  }
  return {
    lote,
    body: JSON.stringify({
      v: 1,
      dispositivo,
      enviada_el: enviadaEl,
      ops: lote.map((x) => ({ op_id: x.op_id, tipo: x.tipo, datos: x.datos })),
    }),
  };
}

/**
 * Vacía la cola vieja (`icfes_cola_respuestas`) y termina o envía la sesión vieja en `localStorage`
 * antes de activar el motor local.
 */
export function vaciarTransicionVieja(
  opciones: { cerrarAbierta?: boolean; fetchFn?: typeof fetch } = {},
): Promise<{ lista: boolean; sincronizoAlgo: boolean }> {
  if (typeof window === "undefined") return Promise.resolve({ lista: true, sincronizoAlgo: false });
  if (transicionEnCurso) return transicionEnCurso;
  transicionEnCurso = ejecutarTransicionVieja(opciones).finally(() => {
    transicionEnCurso = null;
  });
  return transicionEnCurso;
}

async function ejecutarTransicionVieja(
  opciones: { cerrarAbierta?: boolean; fetchFn?: typeof fetch },
): Promise<{ lista: boolean; sincronizoAlgo: boolean }> {
  const fetchFn = opciones.fetchFn ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  let sincronizoAlgo = false;

  if (obtenerColaLocal().length > 0) {
    const resCola = await sincronizarColaLocal().catch(() => ({ enviadas: 0, pendientes: obtenerColaLocal().length }));
    if (resCola.enviadas > 0) sincronizoAlgo = true;
    if (colaViejaDetenida()) {
      return { lista: false, sincronizoAlgo };
    }
    // Si aún quedan elementos pero no se detuvo por red/auth, solo son 403 ajenos.
    if (resCola.pendientes > 0 && !opciones.cerrarAbierta) {
      return { lista: false, sincronizoAlgo };
    }
  }

  const sesVieja = obtenerSesionLocal();
  if (!sesVieja) return { lista: true, sincronizoAlgo };

  if (!sesVieja.sessionId) {
    limpiarSesionLocal();
    return { lista: true, sincronizoAlgo };
  }

  const yaTerminada =
    sesVieja.indice >= sesVieja.questions.length ||
    (sesVieja.modo === "simulacro" && !!sesVieja.termina_en && sesVieja.termina_en <= Date.now());

  if (!yaTerminada && !opciones.cerrarAbierta) {
    // Sigue en pausa en el camino viejo hasta que la termine, la descarte o empiece otra.
    return { lista: false, sincronizoAlgo };
  }

  const r = await fetchFn("/api/sesiones", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session_id: sesVieja.sessionId }),
  }).catch(() => null);

  if (!r) return { lista: false, sincronizoAlgo };
  if (r.status === 401) {
    const cuerpo = (await r.json().catch(() => null)) as { error?: unknown } | null;
    if (cuerpo?.error === "no autorizado") {
      await invalidarBancoPorNoAutorizado();
      avisar({ requiereAcceso: "codigo" });
    } else {
      avisar({ requiereAcceso: "perfil" });
    }
    return { lista: false, sincronizoAlgo };
  }
  if (!r.ok && r.status !== 404 && r.status !== 400) {
    return { lista: false, sincronizoAlgo };
  }

  limpiarSesionLocal();
  sincronizoAlgo = true;
  refrescar("/api/progreso");
  return { lista: true, sincronizoAlgo };
}

/** Envía `salida` al servidor en lotes ordenados de 50, uno a la vez, con espera exponencial. */
export function sincronizarSalida(entorno: EntornoSincronia = {}): Promise<ResultadoSincronia> {
  if (!activa) {
    activa = ejecutarSincronia(entorno).finally(() => {
      activa = null;
    });
    return activa;
  }
  proxima ??= activa
    .catch(() => ({ enviadas: 0, rechazadas: 0, pendientes: estadoActual.pendientes, detenida: true }))
    .then(() => {
      proxima = null;
      return sincronizarSalida(entorno);
    });
  return proxima;
}

async function ejecutarSincronia(entorno: EntornoSincronia): Promise<ResultadoSincronia> {
  const env = resolverEntorno(entorno);
  limpiarTimer(env);

  const db = await abrirBD(env.idb);
  if (!db) return { enviadas: 0, rechazadas: 0, pendientes: 0, detenida: false };

  let enviadas = 0;
  let rechazadas = 0;
  let detenida = false;
  let avisoRetirada = estadoActual.avisoRetirada;

  try {
    const inicio = await enTransaccion(db, ["meta", "salida"], "readwrite", async (tx) => {
      const stMeta = tx.objectStore("meta");
      const motorRow = (await req(stMeta.get("motor"))) as { v?: unknown } | undefined;
      const perfilRow = (await req(stMeta.get("perfil"))) as { v?: { id?: unknown } } | undefined;
      const dispRow = (await req(stMeta.get("dispositivo"))) as { v?: unknown } | undefined;
      let dispositivo = typeof dispRow?.v === "string" && dispRow.v ? dispRow.v : "";
      if (!dispositivo) {
        dispositivo = env.uuid();
        await req(stMeta.put({ k: "dispositivo", v: dispositivo }));
      }
      const perfilId = typeof perfilRow?.v?.id === "string" ? perfilRow.v.id : null;
      const salidas = (await req(tx.objectStore("salida").getAll())) as EntradaSalida[];
      return {
        motor: motorRow?.v,
        perfilId,
        dispositivo,
        pendientes: filtrarPendientes(salidas, perfilId),
      };
    });

    if (!env.ignorarMotor && inicio.motor !== "local") {
      avisar({ pendientes: inicio.pendientes.length, sincronizando: false, online: env.online() });
      return { enviadas: 0, rechazadas: 0, pendientes: inicio.pendientes.length, detenida: false };
    }

    if (inicio.pendientes.length === 0) {
      avisar({
        pendientes: 0,
        sincronizando: false,
        fallos: 0,
        esperaMs: 0,
        online: env.online(),
        requiereAcceso: null,
      });
      return { enviadas: 0, rechazadas: 0, pendientes: 0, detenida: false };
    }

    if (!env.online()) {
      avisar({ pendientes: inicio.pendientes.length, sincronizando: false, online: false });
      return { enviadas: 0, rechazadas: 0, pendientes: inicio.pendientes.length, detenida: true };
    }

    avisar({ pendientes: inicio.pendientes.length, sincronizando: true, online: true });

    let pendientes = inicio.pendientes;
    while (pendientes.length > 0) {
      const { lote, body } = armarLote(pendientes, inicio.dispositivo, env.ahora().toISOString());
      let res: Response;
      try {
        res = await env.fetchFn("/api/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        });
      } catch {
        detenida = true;
        break;
      }

      if (res.status === 401) {
        const cuerpo = (await res.clone().json().catch(() => null)) as { error?: unknown } | null;
        if (cuerpo?.error === "sin perfil") {
          avisar({ requiereAcceso: "perfil", sincronizando: false, pendientes: pendientes.length, online: env.online() });
        } else {
          await invalidarBancoPorNoAutorizado({
            fetchFn: env.fetchFn,
            idb: env.idb,
            caches: env.caches,
            storageLocal: env.storageLocal,
            ahora: env.ahora,
          });
          avisar({ requiereAcceso: "codigo", sincronizando: false, pendientes: pendientes.length, online: env.online() });
        }
        return { enviadas, rechazadas, pendientes: pendientes.length, detenida: true };
      }

      if (!res.ok) {
        detenida = true;
        break;
      }

      const data = (await res.json().catch(() => null)) as Partial<RespuestaSync> | null;
      if (!data || data.v !== 1 || !Array.isArray(data.resultados)) {
        detenida = true;
        break;
      }

      const porOpId = new Map(data.resultados.map((r) => [r.op_id, r]));
      let hayReintentar = false;

      await enTransaccion(db, ["salida", "sesiones", "respuestas", "preguntas", "meta"], "readwrite", async (tx) => {
        const stSalida = tx.objectStore("salida");
        const stSes = tx.objectStore("sesiones");
        const stResp = tx.objectStore("respuestas");
        const stPreg = tx.objectStore("preguntas");

        for (let idx = 0; idx < lote.length; idx++) {
          const op = lote[idx];
          const r = porOpId.get(op.op_id) ?? data.resultados![idx];
          if (!r || r.estado === "reintentar") {
            hayReintentar = true;
            if (op.n !== undefined) {
              await req(stSalida.put({ ...op, intentos: (op.intentos ?? 0) + 1 }));
            }
            continue;
          }

          if (r.estado === "ok") {
            if (op.n !== undefined) await req(stSalida.delete(op.n));
            enviadas++;

            if (op.tipo === "respuesta") {
              const corr = data.correcciones?.[op.op_id];
              if (corr) {
                const actual = (await req(stResp.get([corr.sesion_id, corr.question_id]))) as RespuestaLocal | undefined;
                if (actual) {
                  await req(stResp.put({ ...actual, selected: corr.selected, correcta: corr.correcta }));
                }
              }
            } else if (op.tipo === "cierre" && typeof op.datos.sesion_id === "string") {
              const sid = op.datos.sesion_id;
              const cierreSrv = data.cierres?.[sid];
              const ses = (await req(stSes.get(sid))) as SesionLocalV2 | undefined;
              if (ses) {
                await req(
                  stSes.put({
                    ...ses,
                    estado: "cerrada",
                    confirmada: true,
                    score: cierreSrv?.score ?? ses.score,
                  }),
                );
              }
              for (const det of cierreSrv?.detalle ?? []) {
                const actual = (await req(stResp.get([sid, det.question_id]))) as RespuestaLocal | undefined;
                if (actual) {
                  await req(stResp.put({ ...actual, correcta: det.acerto }));
                }
              }
            }
            continue;
          }

          if (r.estado === "rechazada") {
            if (op.n !== undefined) await req(stSalida.delete(op.n));
            rechazadas++;
            if (r.motivo === "retirada" && typeof op.datos.question_id === "string") {
              await req(stPreg.delete(op.datos.question_id));
              avisoRetirada = true;
            }
          }
        }
      });

      const restantes = await enTransaccion(db, ["salida"], "readonly", async (tx) => {
        const todas = (await req(tx.objectStore("salida").getAll())) as EntradaSalida[];
        return filtrarPendientes(todas, inicio.perfilId);
      });
      pendientes = restantes;

      if (hayReintentar) {
        detenida = true;
        break;
      }
    }

    const restantesFinal = await enTransaccion(db, ["salida"], "readonly", async (tx) => {
      const todas = (await req(tx.objectStore("salida").getAll())) as EntradaSalida[];
      return filtrarPendientes(todas, inicio.perfilId);
    });

    if ((enviadas > 0 || rechazadas > 0) && !detenida) {
      await enTransaccion(db, ["meta"], "readwrite", (tx) =>
        req(tx.objectStore("meta").put({ k: "ultima_sync", v: env.ahora().toISOString() })),
      );
      if (env.alConfirmar) {
        await env.alConfirmar();
      } else {
        await sincronizarPaqueteSiConviene(
          {
            fetchFn: env.fetchFn,
            idb: env.idb,
            caches: env.caches,
            storageLocal: env.storageLocal,
            ahora: env.ahora,
          },
          { forzar: true },
        ).catch(() => {});
      }
    }

    if (detenida) {
      const fallos = estadoActual.fallos + 1;
      const esperaMs = calcularEsperaMs(fallos);
      avisar({
        pendientes: restantesFinal.length,
        sincronizando: false,
        fallos,
        esperaMs,
        online: env.online(),
        requiereAcceso: null,
        avisoRetirada,
      });
      if (env.visible() && env.online()) {
        temporizadorReintento = env.programarReintento(() => {
          temporizadorReintento = null;
          sincronizarSalida(entorno).catch(() => {});
        }, esperaMs);
      }
    } else {
      avisar({
        pendientes: restantesFinal.length,
        sincronizando: false,
        fallos: 0,
        esperaMs: 0,
        online: env.online(),
        requiereAcceso: null,
        avisoRetirada,
      });
    }

    return { enviadas, rechazadas, pendientes: restantesFinal.length, detenida };
  } finally {
    db.close();
  }
}

/**
 * Desactiva el modo sin internet y borra la descarga local solo tras confirmar
 * que no quedan respuestas o acciones pendientes por enviar al servidor.
 */
export async function desactivarSinInternetConSeguridad(
  entorno: EntornoSincronia = {},
): Promise<{ ok: boolean; pendientes: number }> {
  const env = resolverEntorno(entorno);
  if (typeof window !== "undefined") {
    await sincronizarColaLocal().catch(() => null);
  }
  await sincronizarSalida({ ...entorno, ignorarMotor: true }).catch(() => null);
  const pendientes = await contarPendientesTotales(env.idb);
  if (pendientes > 0) {
    await refrescarEstadoSincronia(entorno).catch(() => {});
    return { ok: false, pendientes };
  }
  await borrarDescargaSinInternet({
    idb: env.idb,
    caches: env.caches,
    storageLocal: env.storageLocal,
    ahora: env.ahora,
  });
  refrescar("/api/progreso");
  return { ok: true, pendientes: 0 };
}
