// Motor local sin internet: sesiones, respuestas, cambios, repaso y progreso (CONTRATOS §4).
// Estado y `salida` viajan siempre en la misma transacción de IndexedDB (sin esperar red ni promesas externas).

import { CLAVE_PREFERENCIA_SIN_INTERNET, contarAlmacen, cumpleUmbralInicial, enTransaccion, exigirBD, req, type MetaPaquete } from "./bd.ts";
import { calificar, SEGUNDOS_POR_ITEM } from "./calificacion.ts";
import { obtenerColaLocal, obtenerSesionLocal } from "./colaOffline.ts";
import { corregirPregunta, enTransaccionCierreConClaves } from "./corrector.ts";
import type { ResumenProgreso } from "./estadoDatos.ts";
import { elegir } from "./frescura.ts";
import type { PreguntaPaquete } from "./paqueteDatos.ts";
import { DESDE_NUNCA, NUNCA, porcentaje, siguienteRepaso } from "./srs.ts";

const MAX_PREGUNTAS = 50;
const PRUEBAS_VALIDAS = new Set(["matematicas", "lectura_critica", "sociales", "ciencias_naturales", "ingles"]);
const OPCION_VALIDA = /^[A-H]$/;

export type ModoSesion = "libre" | "pendientes" | "fallos" | "simulacro";

export type SesionLocalV2 = {
  id: string;
  perfil_id: string;
  modo: ModoSesion;
  filtros: { prueba: string | null; eje: string | null };
  question_ids: string[];
  indice: number;
  creada_el: string;
  terminada_el: string | null;
  limite_s: number | null;
  restante: number | null;
  termina_en: number | null;
  estado: "abierta" | "cerrada";
  confirmada: boolean;
  score?: number | null;
};

export type RespuestaLocal = {
  sesion_id: string;
  question_id: string;
  selected: string;
  segundos: number | null;
  respondida_el: string;
  correcta: boolean | null;
};

export type RegistroHecha = { question_id: string; ultima: string };
export type RegistroRepaso = { question_id: string; box: number; due_at: string };

export type EntradaSalida = {
  n?: number;
  op_id: string;
  perfil_id: string;
  tipo: "sesion" | "respuesta" | "cambio" | "marca" | "cierre";
  datos: Record<string, unknown>;
  creada_el: string;
  intentos: number;
  ajena?: boolean;
};

export type PreguntaLocal = PreguntaPaquete & { hecha_el?: string | null };

export type Veredicto =
  | { estado: "corregida"; correcta: boolean; clave: string; explicacion: string | null }
  | { estado: "guardada" };

export type DetalleCierre = {
  question_id: string;
  selected: string | null;
  correcta: string | null;
  acerto: boolean | null;
};

export type Cierre = {
  score: number;
  total: number;
  porcentaje: number;
  sin_responder: number;
  sin_corregir: number;
  detalle: DetalleCierre[];
};

export type EstadoServidor = {
  v: 1;
  perfil: { id: string; name: string };
  motor: "local" | "servidor";
  paquete_version: string | null;
  hora: string;
  hechas: Record<string, string>;
  repaso: RegistroRepaso[];
  progreso: ResumenProgreso;
};

export type EntornoMotor = {
  idb?: IDBFactory;
  ahora?: () => Date;
  uuid?: () => string;
  azar?: () => number;
  storageLocal?: Pick<Storage, "getItem">;
};

type PreguntaAlmacenada = PreguntaPaquete & { sealed?: boolean };
type PerfilLocal = { id: string; name: string };

const colasPorSesion = new Map<string, Promise<unknown>>();

function conColaSesion<T>(sesionId: string, fn: () => Promise<T>): Promise<T> {
  const previa = colasPorSesion.get(sesionId) ?? Promise.resolve();
  const tarea = previa.then(fn);
  const cola = tarea.catch(() => undefined).finally(() => {
    if (colasPorSesion.get(sesionId) === cola) colasPorSesion.delete(sesionId);
  });
  colasPorSesion.set(sesionId, cola);
  return tarea;
}

function nuevoUuid(entorno: EntornoMotor): string {
  if (entorno.uuid) return entorno.uuid();
  return crypto.randomUUID();
}

function ahoraActual(entorno: EntornoMotor): Date {
  return entorno.ahora ? entorno.ahora() : new Date();
}

async function leerMetaTx<T>(tx: IDBTransaction, k: string): Promise<T | null> {
  const fila = (await req(tx.objectStore("meta").get(k))) as { v?: unknown } | undefined;
  return fila && typeof fila === "object" && "v" in fila ? (fila.v as T) : null;
}

async function exigirPerfilTx(tx: IDBTransaction): Promise<PerfilLocal> {
  const perfil = await leerMetaTx<PerfilLocal>(tx, "perfil");
  if (!perfil || typeof perfil.id !== "string" || !perfil.id) {
    throw new Error("No hay perfil activo en el teléfono.");
  }
  return perfil;
}

async function leerDesfaseMsTx(tx: IDBTransaction): Promise<number> {
  const v = await leerMetaTx<number>(tx, "desfase_ms");
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function exigirSesionPropia(s: SesionLocalV2 | undefined, perfilId: string): SesionLocalV2 {
  if (!s) throw new Error("La sesión no existe.");
  if (s.perfil_id !== perfilId) throw new Error("La sesión pertenece a otro perfil.");
  return s;
}

function fechaMas30Dias(baseIso: string): string {
  const t = Date.parse(baseIso);
  const baseMs = Number.isFinite(t) ? t : Date.now();
  return new Date(baseMs + 30 * 86_400_000).toISOString();
}

async function leerRespondidasPerfilTx(
  tx: IDBTransaction,
  perfilId: string,
  desfaseMs = 0,
  sesionesPerfil?: SesionLocalV2[],
): Promise<Map<string, number>> {
  const [hechas, sesiones, respuestas] = await Promise.all([
    req(tx.objectStore("hechas").getAll()) as Promise<RegistroHecha[]>,
    sesionesPerfil
      ? Promise.resolve(sesionesPerfil)
      : (req(tx.objectStore("sesiones").getAll()) as Promise<SesionLocalV2[]>),
    req(tx.objectStore("respuestas").getAll()) as Promise<RespuestaLocal[]>,
  ]);
  const idsSesiones = new Set(sesiones.filter((s) => s.perfil_id === perfilId).map((s) => s.id));
  const map = new Map<string, number>();
  for (const h of hechas) {
    const t = Date.parse(h.ultima);
    if (Number.isFinite(t)) map.set(h.question_id, t);
  }
  for (const r of respuestas) {
    if (!idsSesiones.has(r.sesion_id)) continue;
    const rawT = Date.parse(r.respondida_el);
    if (!Number.isFinite(rawT)) continue;
    const t = rawT + desfaseMs;
    const previo = map.get(r.question_id);
    if (previo === undefined || t > previo) map.set(r.question_id, t);
  }
  return map;
}

function conFechaLocal(qs: PreguntaPaquete[], respondidas: Map<string, number>): PreguntaLocal[] {
  return qs.map((q) => {
    const t = respondidas.get(q.id);
    return { ...q, hecha_el: t !== undefined ? new Date(t).toISOString() : null };
  });
}

function preguntasFiltradas(
  todas: PreguntaAlmacenada[],
  prueba: string | null,
  eje: string | null,
): PreguntaPaquete[] {
  return todas.filter((q) => {
    if (q.sealed === true) return false;
    if (prueba && PRUEBAS_VALIDAS.has(prueba) && q.prueba !== prueba) return false;
    if (eje && !(q.taxonomy_ids ?? []).includes(eje)) return false;
    return true;
  });
}

function ordenRepasoPendiente(
  repasos: RegistroRepaso[],
  porId: Map<string, PreguntaAlmacenada>,
  ahoraMs: number,
  n: number,
): PreguntaPaquete[] {
  const nuncaMs = Date.parse(DESDE_NUNCA);
  const vencidas = repasos
    .filter((r) => {
      const dueMs = Date.parse(r.due_at);
      return Number.isFinite(dueMs) && dueMs <= ahoraMs && dueMs < nuncaMs;
    })
    .sort((a, b) => a.box - b.box || Date.parse(a.due_at) - Date.parse(b.due_at));

  const resultado: PreguntaPaquete[] = [];
  for (const r of vencidas) {
    const q = porId.get(r.question_id);
    if (!q || q.sealed === true) continue;
    resultado.push(q);
    if (resultado.length >= n) break;
  }
  return resultado;
}

/**
 * Guarda en el teléfono el estado recibido de `/api/estado` en una sola transacción.
 * Si cambia el perfil, reemplaza `hechas`, `repaso` y `progreso` y marca `salida` previa como `ajena`.
 * Las operaciones pendientes en `salida` del perfil actual ganan sobre lo recibido del servidor.
 */
export async function aplicarEstado(estado: EstadoServidor, entorno: EntornoMotor = {}): Promise<void> {
  if (!estado?.perfil?.id) throw new Error("El estado del servidor no tiene perfil válido.");
  const ahora = ahoraActual(entorno);
  const db = await exigirBD(entorno.idb);
  try {
    await enTransaccion(db, ["meta", "hechas", "repaso", "salida", "sesiones", "respuestas"], "readwrite", async (tx) => {
      const stMeta = tx.objectStore("meta");
      const stHechas = tx.objectStore("hechas");
      const stRepaso = tx.objectStore("repaso");
      const stSalida = tx.objectStore("salida");

      const perfilPrevio = await leerMetaTx<PerfilLocal>(tx, "perfil");
      const cambioPerfil = !!perfilPrevio && perfilPrevio.id !== estado.perfil.id;

      const [salidas, repasoPrevioLista, sesiones, respuestas] = await Promise.all([
        req(stSalida.getAll()) as Promise<EntradaSalida[]>,
        req(stRepaso.getAll()) as Promise<RegistroRepaso[]>,
        req(tx.objectStore("sesiones").getAll()) as Promise<SesionLocalV2[]>,
        req(tx.objectStore("respuestas").getAll()) as Promise<RespuestaLocal[]>,
      ]);

      const pendientes: EntradaSalida[] = [];
      for (const op of salidas) {
        if (!op.ajena && op.perfil_id !== estado.perfil.id && (cambioPerfil || !perfilPrevio)) {
          await req(stSalida.put({ ...op, ajena: true }));
        } else if (!op.ajena && op.perfil_id === estado.perfil.id && !cambioPerfil) {
          pendientes.push(op);
        }
      }
      pendientes.sort((a, b) => (a.n ?? 0) - (b.n ?? 0));

      const hechasMap = new Map<string, string>(Object.entries(estado.hechas ?? {}));
      const repasoMap = new Map<string, RegistroRepaso>();
      for (const r of estado.repaso ?? []) repasoMap.set(r.question_id, { ...r });

      const repasoPrevioMap = new Map(repasoPrevioLista.map((r) => [r.question_id, r]));
      const sesionesPropias = new Set(sesiones.filter((s) => s.perfil_id === estado.perfil.id).map((s) => s.id));
      const respuestasPorSesion = new Map<string, RespuestaLocal[]>();
      for (const r of respuestas) {
        if (!sesionesPropias.has(r.sesion_id)) continue;
        const lista = respuestasPorSesion.get(r.sesion_id) ?? [];
        lista.push(r);
        respuestasPorSesion.set(r.sesion_id, lista);
      }

      const serverMs = Date.parse(estado.hora);
      const desfaseMs = Number.isFinite(serverMs) ? serverMs - ahora.getTime() : 0;

      // Lo pendiente en `salida` del perfil actual gana sobre el estado del servidor, en orden cronológico.
      for (const op of pendientes) {
        if (op.tipo === "respuesta") {
          const qid = op.datos.question_id;
          const respEl = op.datos.respondida_el;
          if (typeof qid === "string" && typeof respEl === "string") {
            const t = Date.parse(respEl);
            hechasMap.set(qid, Number.isFinite(t) ? new Date(t + desfaseMs).toISOString() : respEl);
          }
        } else if (op.tipo === "cierre" && !cambioPerfil) {
          const sid = op.datos.sesion_id;
          if (typeof sid === "string") {
            for (const r of respuestasPorSesion.get(sid) ?? []) {
              const localRep = repasoPrevioMap.get(r.question_id);
              if (localRep) repasoMap.set(r.question_id, localRep);
            }
          }
        } else if (op.tipo === "marca") {
          const marca = op.datos.marca;
          const qid = op.datos.question_id;
          const hechaEl = typeof op.datos.hecha_el === "string" ? op.datos.hecha_el : ahora.toISOString();
          const tHecha = Date.parse(hechaEl);
          const hechaCorregida = Number.isFinite(tHecha) ? new Date(tHecha + desfaseMs).toISOString() : hechaEl;
          if (marca === "guardar" && typeof qid === "string") {
            repasoMap.set(qid, { question_id: qid, box: 1, due_at: hechaCorregida });
          } else if (marca === "quitar" && typeof qid === "string") {
            repasoMap.set(qid, { question_id: qid, box: 1, due_at: NUNCA });
          } else if (marca === "incluir") {
            const nuncaMs = Date.parse(DESDE_NUNCA);
            const en30 = fechaMas30Dias(hechaCorregida);
            for (const [k, r] of repasoMap) {
              if (Date.parse(r.due_at) >= nuncaMs) {
                repasoMap.set(k, { question_id: r.question_id, box: 5, due_at: en30 });
              }
            }
          }
        }
      }

      await req(stHechas.clear());
      for (const [question_id, ultima] of hechasMap) {
        await req(stHechas.put({ question_id, ultima }));
      }
      await req(stRepaso.clear());
      for (const r of repasoMap.values()) {
        await req(stRepaso.put(r));
      }

      await req(stMeta.put({ k: "perfil", v: estado.perfil }));
      await req(stMeta.put({ k: "progreso", v: estado.progreso }));
      await req(stMeta.put({ k: "motor", v: estado.motor }));
      await req(stMeta.put({ k: "estado_en", v: ahora.toISOString() }));
      await req(stMeta.put({ k: "desfase_ms", v: desfaseMs }));
    });
  } finally {
    db.close();
  }
}

export type FiltrosCrearSesion = {
  modo: ModoSesion;
  prueba?: string | null;
  eje?: string | null;
  n?: number;
  preguntasFallos?: string[];
  sesionOrigenId?: string;
};

/** Crea una sesión local y registra su operación en `salida` en la misma transacción. */
export async function crearSesion(
  f: FiltrosCrearSesion,
  entorno: EntornoMotor = {},
): Promise<SesionLocalV2> {
  const ahora = ahoraActual(entorno);
  const ahoraIso = ahora.toISOString();
  const db = await exigirBD(entorno.idb);
  try {
    return await enTransaccion(
      db,
      ["meta", "preguntas", "hechas", "repaso", "sesiones", "respuestas", "salida"],
      "readwrite",
      async (tx) => {
        const perfil = await exigirPerfilTx(tx);
        const desfaseMs = await leerDesfaseMsTx(tx);
        const ahoraCorregidaMs = ahora.getTime() + desfaseMs;

        const [preguntasRaw, repasos, sesiones, respuestas] = await Promise.all([
          req(tx.objectStore("preguntas").getAll()) as Promise<PreguntaAlmacenada[]>,
          req(tx.objectStore("repaso").getAll()) as Promise<RegistroRepaso[]>,
          req(tx.objectStore("sesiones").getAll()) as Promise<SesionLocalV2[]>,
          req(tx.objectStore("respuestas").getAll()) as Promise<RespuestaLocal[]>,
        ]);

        const porId = new Map(preguntasRaw.map((p) => [p.id, p]));
        const prueba = f.prueba ?? null;
        const eje = f.eje ?? null;
        const n = Math.min(Math.max(Math.round(Number(f.n) || 10), 1), MAX_PREGUNTAS);
        let questionIds: string[] = [];

        if (f.modo === "pendientes") {
          questionIds = ordenRepasoPendiente(repasos, porId, ahoraCorregidaMs, n).map((q) => q.id);
        } else if (f.modo === "fallos") {
          const sesionesCerradas = sesiones.filter((s) => s.perfil_id === perfil.id && s.estado === "cerrada");
          let idsSesionesValidas: Set<string>;
          if (f.sesionOrigenId) {
            const origen = sesiones.find((s) => s.id === f.sesionOrigenId);
            if (!origen) throw new Error("La sesión de origen no existe.");
            if (origen.perfil_id !== perfil.id) throw new Error("La sesión de origen pertenece a otro perfil.");
            if (origen.estado !== "cerrada") throw new Error("Solo se pueden repasar fallos de una sesión cerrada.");
            idsSesionesValidas = new Set([origen.id]);
          } else {
            idsSesionesValidas = new Set(sesionesCerradas.map((s) => s.id));
          }

          const falladas = new Set<string>();
          for (const r of respuestas) {
            if (idsSesionesValidas.has(r.sesion_id) && r.correcta === false) {
              falladas.add(r.question_id);
            }
          }
          const candidatas = f.preguntasFallos ?? [...falladas];
          const tope = f.n !== undefined ? n : MAX_PREGUNTAS;
          const vistas = new Set<string>();
          for (const id of candidatas) {
            if (typeof id !== "string" || vistas.has(id) || !falladas.has(id)) continue;
            const q = porId.get(id);
            if (!q || q.sealed === true) continue;
            vistas.add(id);
            questionIds.push(id);
            if (questionIds.length >= tope) break;
          }
        } else {
          const respondidas = await leerRespondidasPerfilTx(tx, perfil.id, desfaseMs, sesiones);
          const nuncaMs = Date.parse(DESDE_NUNCA);
          const quitadas = new Set(
            repasos.filter((r) => Date.parse(r.due_at) >= nuncaMs).map((r) => r.question_id),
          );
          const pool = preguntasFiltradas(preguntasRaw, prueba, eje).filter((q) => !quitadas.has(q.id));
          questionIds = elegir(pool, respondidas, n, entorno.azar, ahoraCorregidaMs).elegidas.map((q) => q.id);
        }

        if (!questionIds.length) {
          throw new Error("No hay preguntas disponibles para abrir la sesión.");
        }

        const esSimulacro = f.modo === "simulacro";
        const limiteS = esSimulacro ? questionIds.length * SEGUNDOS_POR_ITEM : null;
        const sesion: SesionLocalV2 = {
          id: nuevoUuid(entorno),
          perfil_id: perfil.id,
          modo: f.modo,
          filtros: { prueba, eje },
          question_ids: questionIds,
          indice: 0,
          creada_el: ahoraIso,
          terminada_el: null,
          limite_s: limiteS,
          restante: limiteS,
          termina_en: limiteS !== null ? ahora.getTime() + limiteS * 1000 : null,
          estado: "abierta",
          confirmada: false,
        };

        await req(tx.objectStore("sesiones").put(sesion));
        await req(tx.objectStore("meta").put({ k: "sesion_activa_id", v: sesion.id }));
        await req(
          tx.objectStore("salida").put({
            op_id: nuevoUuid(entorno),
            perfil_id: perfil.id,
            tipo: "sesion",
            datos: {
              id: sesion.id,
              modo: esSimulacro ? "simulacro" : "practica",
              filtros: { prueba, eje, modo: f.modo },
              question_ids: questionIds,
              creada_el: ahoraIso,
            },
            creada_el: ahoraIso,
            intentos: 0,
          } satisfies EntradaSalida),
        );
        return sesion;
      },
    );
  } finally {
    db.close();
  }
}

/** Devuelve las preguntas de una sesión del perfil actual en su orden exacto, sin clave. */
export async function preguntasDe(sesionId: string, entorno: EntornoMotor = {}): Promise<PreguntaLocal[]> {
  const db = await exigirBD(entorno.idb);
  try {
    return await enTransaccion(db, ["meta", "sesiones", "preguntas", "hechas", "respuestas"], "readonly", async (tx) => {
      const perfil = await exigirPerfilTx(tx);
      const desfaseMs = await leerDesfaseMsTx(tx);
      const s = exigirSesionPropia(
        (await req(tx.objectStore("sesiones").get(sesionId))) as SesionLocalV2 | undefined,
        perfil.id,
      );
      const [preguntasRaw, respondidas] = await Promise.all([
        req(tx.objectStore("preguntas").getAll()) as Promise<PreguntaAlmacenada[]>,
        leerRespondidasPerfilTx(tx, perfil.id, desfaseMs),
      ]);
      const porId = new Map(preguntasRaw.map((p) => [p.id, p]));
      const lista = s.question_ids.flatMap((id) => {
        const q = porId.get(id);
        return q && q.sealed !== true ? [q] : [];
      });
      return conFechaLocal(lista, respondidas);
    });
  } finally {
    db.close();
  }
}

/**
 * Guarda la respuesta y su operación en `salida` en la misma transacción.
 * En práctica gana la primera respuesta y luego corrige con `corrector.ts`; en simulacro nunca revela clave.
 */
export function responder(
  sesionId: string,
  questionId: string,
  selected: string,
  segundos: number | null | undefined,
  entorno: EntornoMotor = {},
): Promise<Veredicto> {
  return conColaSesion(sesionId, async () => {
    if (!OPCION_VALIDA.test(selected)) {
      throw new Error("Opción de respuesta inválida.");
    }
    const ahora = ahoraActual(entorno);
    const ahoraIso = ahora.toISOString();
    const segs =
      typeof segundos === "number" && Number.isFinite(segundos)
        ? Math.min(Math.max(Math.round(segundos), 0), 3600)
        : null;

    const db = await exigirBD(entorno.idb);
    let esSimulacro = false;
    let opcionFinal = selected;
    try {
      await enTransaccion(db, ["meta", "sesiones", "respuestas", "hechas", "salida"], "readwrite", async (tx) => {
        const perfil = await exigirPerfilTx(tx);
        const desfaseMs = await leerDesfaseMsTx(tx);
        const ahoraCorregidaIso = new Date(ahora.getTime() + desfaseMs).toISOString();
        const stSes = tx.objectStore("sesiones");
        const stResp = tx.objectStore("respuestas");
        const s = exigirSesionPropia((await req(stSes.get(sesionId))) as SesionLocalV2 | undefined, perfil.id);
        if (s.estado !== "abierta") throw new Error("La sesión ya está cerrada.");
        if (!s.question_ids.includes(questionId)) throw new Error("La pregunta no pertenece a esta sesión.");

        esSimulacro = s.modo === "simulacro";
        const prev = (await req(stResp.get([sesionId, questionId]))) as RespuestaLocal | undefined;

        if (!esSimulacro && prev) {
          opcionFinal = prev.selected;
          return;
        }

        await req(
          stResp.put({
            sesion_id: sesionId,
            question_id: questionId,
            selected,
            segundos: segs,
            respondida_el: ahoraIso,
            correcta: null,
          } satisfies RespuestaLocal),
        );
        await req(tx.objectStore("hechas").put({ question_id: questionId, ultima: ahoraCorregidaIso } satisfies RegistroHecha));
        const pos = s.question_ids.indexOf(questionId);
        if (pos >= 0 && pos + 1 > s.indice) {
          await req(stSes.put({ ...s, indice: pos + 1 }));
        }
        await req(
          tx.objectStore("salida").put({
            op_id: nuevoUuid(entorno),
            perfil_id: perfil.id,
            tipo: "respuesta",
            datos: {
              sesion_id: sesionId,
              question_id: questionId,
              selected,
              segundos: segs,
              respondida_el: ahoraIso,
            },
            creada_el: ahoraIso,
            intentos: 0,
          } satisfies EntradaSalida),
        );
      });
    } finally {
      db.close();
    }

    if (esSimulacro) return { estado: "guardada" };

    const veredicto = await corregirPregunta(sesionId, questionId, opcionFinal, entorno);
    if (!veredicto) return { estado: "guardada" };

    const dbAct = await exigirBD(entorno.idb);
    try {
      await enTransaccion(dbAct, ["respuestas"], "readwrite", async (tx) => {
        const stResp = tx.objectStore("respuestas");
        const actual = (await req(stResp.get([sesionId, questionId]))) as RespuestaLocal | undefined;
        if (actual && actual.correcta === null) {
          await req(stResp.put({ ...actual, correcta: veredicto.correcta }));
        }
      });
    } finally {
      dbAct.close();
    }

    return {
      estado: "corregida",
      correcta: veredicto.correcta,
      clave: veredicto.clave,
      explicacion: veredicto.explicacion,
    };
  });
}

/**
 * Cambia una pregunta sin responder por otra (en repaso pendiente la saca) y guarda marca y salida juntos.
 * Prohibido en simulacro o sesión cerrada.
 */
export function cambiar(
  sesionId: string,
  questionId: string,
  marca?: "guardar" | "quitar",
  entorno: EntornoMotor = {},
): Promise<PreguntaLocal | null> {
  return conColaSesion(sesionId, async () => {
    if (marca !== undefined && marca !== "guardar" && marca !== "quitar") {
      throw new Error("Marca inválida.");
    }
    const ahora = ahoraActual(entorno);
    const ahoraIso = ahora.toISOString();
    const db = await exigirBD(entorno.idb);
    try {
      return await enTransaccion(
        db,
        ["meta", "sesiones", "respuestas", "preguntas", "hechas", "repaso", "salida"],
        "readwrite",
        async (tx) => {
          const perfil = await exigirPerfilTx(tx);
          const desfaseMs = await leerDesfaseMsTx(tx);
          const ahoraCorregidaMs = ahora.getTime() + desfaseMs;

          const stSes = tx.objectStore("sesiones");
          const stSalida = tx.objectStore("salida");
          const s = exigirSesionPropia((await req(stSes.get(sesionId))) as SesionLocalV2 | undefined, perfil.id);
          if (!s.question_ids.includes(questionId)) throw new Error("La pregunta no es de esta sesión.");
          if (s.modo === "simulacro" || s.estado !== "abierta") {
            throw new Error("Esta pregunta ya no se puede cambiar.");
          }
          const respondida = await req(tx.objectStore("respuestas").get([sesionId, questionId]));
          if (respondida) throw new Error("Esta pregunta ya no se puede cambiar.");

          const [preguntasRaw, repasos, sesiones] = await Promise.all([
            req(tx.objectStore("preguntas").getAll()) as Promise<PreguntaAlmacenada[]>,
            req(tx.objectStore("repaso").getAll()) as Promise<RegistroRepaso[]>,
            req(stSes.getAll()) as Promise<SesionLocalV2[]>,
          ]);
          const porId = new Map(preguntasRaw.map((p) => [p.id, p]));
          const respondidas = await leerRespondidasPerfilTx(tx, perfil.id, desfaseMs, sesiones);

          let nueva: PreguntaPaquete | null = null;
          if (s.modo !== "pendientes") {
            const actual = porId.get(questionId);
            const pruebaFiltro = s.filtros.prueba ?? actual?.prueba ?? null;
            const ejeFiltro = s.filtros.eje ?? null;
            const enSesion = new Set(s.question_ids);
            const nuncaMs = Date.parse(DESDE_NUNCA);
            const quitadas = new Set(
              repasos.filter((r) => Date.parse(r.due_at) >= nuncaMs).map((r) => r.question_id),
            );
            const pool = preguntasFiltradas(preguntasRaw, pruebaFiltro, ejeFiltro).filter(
              (q) => !enSesion.has(q.id) && !quitadas.has(q.id),
            );
            nueva = elegir(pool, respondidas, 1, entorno.azar, ahoraCorregidaMs).elegidas[0] ?? null;
          }

          if (marca) {
            const ahoraCorregidaIso = new Date(ahoraCorregidaMs).toISOString();
            await req(
              tx.objectStore("repaso").put({
                question_id: questionId,
                box: 1,
                due_at: marca === "quitar" ? NUNCA : ahoraCorregidaIso,
              } satisfies RegistroRepaso),
            );
            await req(
              stSalida.put({
                op_id: nuevoUuid(entorno),
                perfil_id: perfil.id,
                tipo: "marca",
                datos: { question_id: questionId, marca, hecha_el: ahoraIso },
                creada_el: ahoraIso,
                intentos: 0,
              } satisfies EntradaSalida),
            );
          }

          const ids = s.question_ids.flatMap((id) => (id !== questionId ? [id] : nueva ? [nueva.id] : []));
          await req(stSes.put({ ...s, question_ids: ids }));
          await req(
            stSalida.put({
              op_id: nuevoUuid(entorno),
              perfil_id: perfil.id,
              tipo: "cambio",
              datos: { sesion_id: sesionId, question_ids: ids },
              creada_el: ahoraIso,
              intentos: 0,
            } satisfies EntradaSalida),
          );

          return nueva ? conFechaLocal([nueva], respondidas)[0] : null;
        },
      );
    } finally {
      db.close();
    }
  });
}

/** Deshace todas las preguntas quitadas del perfil actual (caja 5 para dentro de 30 días). */
export async function incluirQuitadas(entorno: EntornoMotor = {}): Promise<void> {
  const ahora = ahoraActual(entorno);
  const ahoraIso = ahora.toISOString();
  const db = await exigirBD(entorno.idb);
  try {
    await enTransaccion(db, ["meta", "repaso", "salida"], "readwrite", async (tx) => {
      const perfil = await exigirPerfilTx(tx);
      const desfaseMs = await leerDesfaseMsTx(tx);
      const ahoraCorregidaIso = new Date(ahora.getTime() + desfaseMs).toISOString();
      const en30 = fechaMas30Dias(ahoraCorregidaIso);
      const stRepaso = tx.objectStore("repaso");
      const repasos = (await req(stRepaso.getAll())) as RegistroRepaso[];
      const nuncaMs = Date.parse(DESDE_NUNCA);
      for (const r of repasos) {
        if (Date.parse(r.due_at) >= nuncaMs) {
          await req(stRepaso.put({ question_id: r.question_id, box: 5, due_at: en30 } satisfies RegistroRepaso));
        }
      }
      await req(
        tx.objectStore("salida").put({
          op_id: nuevoUuid(entorno),
          perfil_id: perfil.id,
          tipo: "marca",
          datos: { question_id: null, marca: "incluir", hecha_el: ahoraIso },
          creada_el: ahoraIso,
          intentos: 0,
        } satisfies EntradaSalida),
      );
    });
  } finally {
    db.close();
  }
}

/** Pausa la sesión; en simulacro congela el tiempo restante y limpia `termina_en`. */
export function pausar(sesionId: string, restante: number | null, entorno: EntornoMotor = {}): Promise<void> {
  return conColaSesion(sesionId, async () => {
    const db = await exigirBD(entorno.idb);
    try {
      await enTransaccion(db, ["meta", "sesiones"], "readwrite", async (tx) => {
        const perfil = await exigirPerfilTx(tx);
        const stSes = tx.objectStore("sesiones");
        const s = exigirSesionPropia((await req(stSes.get(sesionId))) as SesionLocalV2 | undefined, perfil.id);
        if (s.estado !== "abierta") throw new Error("La sesión ya está cerrada.");
        if (s.modo === "simulacro" && restante !== null) {
          await req(
            stSes.put({
              ...s,
              restante: Math.max(0, Math.round(restante)),
              termina_en: null,
            }),
          );
        }
      });
    } finally {
      db.close();
    }
  });
}

/**
 * Cierra la sesión de forma atómica e idempotente: califica, actualiza `repaso` (solo respondidas)
 * y encola el cierre en `salida`. Repetirlo devuelve el mismo resultado sin duplicar efectos.
 */
export function cerrar(sesionId: string, entorno: EntornoMotor = {}): Promise<Cierre> {
  return conColaSesion(sesionId, async () => {
    const ahora = ahoraActual(entorno);
    const ahoraIso = ahora.toISOString();

    return enTransaccionCierreConClaves(
      entorno.idb,
      ["meta", "sesiones", "respuestas", "repaso", "salida"],
      async (tx, calificarEnCierre) => {
        const perfil = await exigirPerfilTx(tx);
        const desfaseMs = await leerDesfaseMsTx(tx);
        const ahoraCorregida = new Date(ahora.getTime() + desfaseMs);
        const stSes = tx.objectStore("sesiones");
        const stResp = tx.objectStore("respuestas");
        const stRepaso = tx.objectStore("repaso");

        const s = exigirSesionPropia((await req(stSes.get(sesionId))) as SesionLocalV2 | undefined, perfil.id);
        const todasResp = (await req(stResp.getAll())) as RespuestaLocal[];
        const respSesion = todasResp.filter((r) => r.sesion_id === sesionId);

        const yaCerrada = s.estado === "cerrada";
        const terminadaEl = s.terminada_el ?? ahoraIso;
        if (!yaCerrada) {
          await req(stSes.put({ ...s, estado: "cerrada", terminada_el: terminadaEl }));
        }

        const { clavesPorId, calificadas, sinClaveIds } = await calificarEnCierre(
          sesionId,
          respSesion.map((r) => ({ question_id: r.question_id, selected: r.selected, segundos: r.segundos })),
        );
        const modoCalif = s.modo === "simulacro" ? "simulacro" : "practica";
        const resCalif = calificar(s.question_ids, calificadas, modoCalif);
        const respPorId = new Map(respSesion.map((r) => [r.question_id, r]));
        const sinCorregir = sinClaveIds.size;

        if (!yaCerrada) {
          await req(
            stSes.put({
              ...s,
              estado: "cerrada",
              terminada_el: terminadaEl,
              score: resCalif.score,
            }),
          );

          const aciertoPorId = new Map(calificadas.map((c) => [c.question_id, Boolean(c.is_correct)]));
          for (const r of respSesion) {
            const correcta = sinClaveIds.has(r.question_id) ? null : (aciertoPorId.get(r.question_id) ?? false);
            await req(stResp.put({ ...r, correcta }));
          }

          if (respSesion.length > 0) {
            const repasos = (await req(stRepaso.getAll())) as RegistroRepaso[];
            const caja = new Map(repasos.map((p) => [p.question_id, p.box]));
            for (const r of respSesion) {
              if (sinClaveIds.has(r.question_id)) continue;
              const acerto = aciertoPorId.get(r.question_id) ?? false;
              await req(
                stRepaso.put({
                  question_id: r.question_id,
                  ...siguienteRepaso(caja.get(r.question_id) ?? null, acerto, ahoraCorregida),
                } satisfies RegistroRepaso),
              );
            }
          }

          await req(
            tx.objectStore("salida").put({
              op_id: nuevoUuid(entorno),
              perfil_id: perfil.id,
              tipo: "cierre",
              datos: { sesion_id: sesionId, terminada_el: terminadaEl },
              creada_el: ahoraIso,
              intentos: 0,
            } satisfies EntradaSalida),
          );
          const activaId = await leerMetaTx<string>(tx, "sesion_activa_id");
          if (activaId === sesionId) {
            await req(tx.objectStore("meta").delete("sesion_activa_id"));
          }
        }

        const score = yaCerrada && typeof s.score === "number" ? s.score : resCalif.score;
        let detalle: DetalleCierre[];
        let sinResponder = resCalif.sinResponder;
        if (s.modo === "simulacro") {
          sinResponder = 0;
          const califPorId = new Map(resCalif.detalle.map((d) => [d.question_id, d]));
          detalle = s.question_ids.map((qid) => {
            const r = respPorId.get(qid);
            if (!r) {
              sinResponder++;
              return { question_id: qid, selected: null, correcta: clavesPorId.get(qid) ?? null, acerto: false };
            }
            if (sinClaveIds.has(qid)) {
              return { question_id: qid, selected: r.selected, correcta: null, acerto: null };
            }
            const d = califPorId.get(qid);
            return {
              question_id: qid,
              selected: r.selected,
              correcta: clavesPorId.get(qid) ?? null,
              acerto: d?.acerto ?? false,
            };
          });
        } else {
          const califPorId = new Map(resCalif.detalle.map((d) => [d.question_id, d]));
          detalle = respSesion.map((r) => {
            if (sinClaveIds.has(r.question_id)) {
              return { question_id: r.question_id, selected: r.selected, correcta: null, acerto: null };
            }
            const d = califPorId.get(r.question_id);
            return {
              question_id: r.question_id,
              selected: r.selected,
              correcta: clavesPorId.get(r.question_id) ?? null,
              acerto: d?.acerto ?? false,
            };
          });
        }
        return {
          score,
          total: resCalif.total,
          porcentaje: s.modo === "simulacro" ? porcentaje(score, Math.max(0, resCalif.total - sinCorregir)) : resCalif.porcentaje,
          sin_responder: sinResponder,
          sin_corregir: sinCorregir,
          detalle,
        };
      },
    );
  });
}

/** Devuelve hasta `n` preguntas vencidas del repaso espaciado (caja menor y más vencida primero). */
export async function repasoPendiente(n = 10, entorno: EntornoMotor = {}): Promise<PreguntaLocal[]> {
  const ahora = ahoraActual(entorno);
  const tope = Math.min(Math.max(Math.round(Number(n) || 10), 1), MAX_PREGUNTAS);
  const db = await exigirBD(entorno.idb);
  try {
    return await enTransaccion(
      db,
      ["meta", "repaso", "preguntas", "hechas", "sesiones", "respuestas"],
      "readonly",
      async (tx) => {
        const perfil = await exigirPerfilTx(tx);
        const desfaseMs = await leerDesfaseMsTx(tx);
        const ahoraCorregidaMs = ahora.getTime() + desfaseMs;
        const [repasos, preguntasRaw, respondidas] = await Promise.all([
          req(tx.objectStore("repaso").getAll()) as Promise<RegistroRepaso[]>,
          req(tx.objectStore("preguntas").getAll()) as Promise<PreguntaAlmacenada[]>,
          leerRespondidasPerfilTx(tx, perfil.id, desfaseMs),
        ]);
        const porId = new Map(preguntasRaw.map((p) => [p.id, p]));
        return conFechaLocal(ordenRepasoPendiente(repasos, porId, ahoraCorregidaMs, tope), respondidas);
      },
    );
  } finally {
    db.close();
  }
}

/** Combina el espejo del servidor (`meta.progreso`) con lo hecho localmente sin confirmar. */
export async function progresoLocal(entorno: EntornoMotor = {}): Promise<ResumenProgreso> {
  const ahora = ahoraActual(entorno);
  const db = await exigirBD(entorno.idb);
  try {
    return await enTransaccion(
      db,
      ["meta", "sesiones", "respuestas", "preguntas", "repaso", "salida"],
      "readonly",
      async (tx) => {
        const perfil = await exigirPerfilTx(tx);
        const desfaseMs = await leerDesfaseMsTx(tx);
        const ahoraMs = ahora.getTime() + desfaseMs;

        const [baseMeta, sesionesRaw, respuestasRaw, preguntasRaw, repasos, salidas] = await Promise.all([
          leerMetaTx<ResumenProgreso>(tx, "progreso"),
          req(tx.objectStore("sesiones").getAll()) as Promise<SesionLocalV2[]>,
          req(tx.objectStore("respuestas").getAll()) as Promise<RespuestaLocal[]>,
          req(tx.objectStore("preguntas").getAll()) as Promise<PreguntaAlmacenada[]>,
          req(tx.objectStore("repaso").getAll()) as Promise<RegistroRepaso[]>,
          req(tx.objectStore("salida").getAll()) as Promise<EntradaSalida[]>,
        ]);

        const base = baseMeta && baseMeta.perfil?.id === perfil.id ? baseMeta : null;
        let total = base?.total ?? 0;
        let aciertos = base?.aciertos ?? 0;
        const porPrueba = new Map<string, { total: number; aciertos: number }>();
        for (const p of base?.por_prueba ?? []) {
          porPrueba.set(p.id, { total: p.total, aciertos: p.aciertos });
        }

        const sesionesBase = new Map((base?.sesiones ?? []).map((s) => [s.id, { ...s }]));
        const respPendientes = new Set<string>();
        for (const op of salidas) {
          if (op.ajena || op.perfil_id !== perfil.id || op.tipo !== "respuesta") continue;
          const sid = op.datos.sesion_id;
          const qid = op.datos.question_id;
          if (typeof sid === "string" && typeof qid === "string") {
            respPendientes.add(`${sid}:${qid}`);
          }
        }

        const pruebaPorId = new Map(preguntasRaw.map((p) => [p.id, p.prueba]));
        const respPorSesion = new Map<string, RespuestaLocal[]>();
        const sesionesPropias = sesionesRaw.filter((s) => s.perfil_id === perfil.id);
        const idsPropios = new Set(sesionesPropias.map((s) => s.id));
        for (const r of respuestasRaw) {
          if (!idsPropios.has(r.sesion_id)) continue;
          const lista = respPorSesion.get(r.sesion_id) ?? [];
          lista.push(r);
          respPorSesion.set(r.sesion_id, lista);
        }

        for (const s of sesionesPropias) {
          if (s.confirmada) continue;
          const yaEnBase = sesionesBase.has(s.id);
          const respuestas = (respPorSesion.get(s.id) ?? []).filter(
            (r) => r.correcta !== null && (!yaEnBase || respPendientes.has(`${s.id}:${r.question_id}`)),
          );
          if (!respuestas.length) continue;

          let sTotal = 0;
          let sAciertos = 0;
          for (const r of respuestas) {
            total++;
            sTotal++;
            if (r.correcta === true) {
              aciertos++;
              sAciertos++;
            }
            const prueba = pruebaPorId.get(r.question_id);
            if (prueba) {
              const v = porPrueba.get(prueba) ?? { total: 0, aciertos: 0 };
              v.total++;
              if (r.correcta === true) v.aciertos++;
              porPrueba.set(prueba, v);
            }
          }

          const existente = sesionesBase.get(s.id);
          if (existente) {
            existente.total += sTotal;
            existente.aciertos += sAciertos;
            if (s.estado === "cerrada") existente.terminada = true;
          } else {
            sesionesBase.set(s.id, {
              id: s.id,
              fecha: s.creada_el,
              terminada: s.estado === "cerrada",
              total: sTotal,
              aciertos: sAciertos,
            });
          }
        }

        const nuncaMs = Date.parse(DESDE_NUNCA);
        let paraRepasar = 0;
        let quitadas = 0;
        for (const r of repasos) {
          const t = Date.parse(r.due_at);
          if (!Number.isFinite(t)) continue;
          if (t >= nuncaMs) quitadas++;
          else if (t <= ahoraMs) paraRepasar++;
        }

        const sesiones = [...sesionesBase.values()]
          .filter((s) => s.total > 0)
          .sort((a, b) => Date.parse(b.fecha) - Date.parse(a.fecha))
          .slice(0, 20);

        return {
          perfil,
          total,
          aciertos,
          pct: porcentaje(aciertos, total),
          para_repasar: paraRepasar,
          quitadas,
          por_prueba: [...porPrueba.entries()]
            .map(([id, v]) => ({ id, ...v, pct: porcentaje(v.aciertos, v.total) }))
            .sort((a, b) => b.total - a.total),
          sesiones,
        };
      },
    );
  } finally {
    db.close();
  }
}

/** Indica si hay cola o sesión vieja en localStorage pendiente de transición al motor local. */
export function hayTransicionViejaPendiente(): boolean {
  return typeof window !== "undefined" && (obtenerColaLocal().length > 0 || obtenerSesionLocal() !== null);
}

/** Indica si el motor local está activo y ya tiene perfil, preguntas y transición previa lista. */
export async function estadoMotorLocal(
  entorno: EntornoMotor = {},
): Promise<{ motor: "local" | "servidor" | null; listo: boolean }> {
  const db = await exigirBD(entorno.idb).catch(() => null);
  if (!db) return { motor: null, listo: false };
  try {
    const [motor, perfil, paquete, activado] = await enTransaccion(db, ["meta"], "readonly", async (tx) => [
      await leerMetaTx<"local" | "servidor">(tx, "motor"),
      await leerMetaTx<PerfilLocal>(tx, "perfil"),
      await leerMetaTx<MetaPaquete>(tx, "paquete"),
      await leerMetaTx<boolean>(tx, "motor_activado"),
    ] as const);
    if (motor !== "local" || !perfil?.id || hayTransicionViejaPendiente()) return { motor, listo: false };
    const storageLocal = entorno.storageLocal ?? (typeof window !== "undefined" ? window.localStorage : undefined);
    if (storageLocal && storageLocal.getItem(CLAVE_PREFERENCIA_SIN_INTERNET) !== "si") {
      return { motor, listo: false };
    }
    const nPreguntas = await contarAlmacen("preguntas", entorno.idb);
    if (nPreguntas <= 0) return { motor, listo: false };
    if (activado === true) return { motor, listo: true };
    if (paquete) return { motor, listo: cumpleUmbralInicial(paquete, nPreguntas) };
    return { motor, listo: !storageLocal };
  } catch {
    return { motor: null, listo: false };
  } finally {
    db.close();
  }
}

export type SesionReanudable = {
  sesion: SesionLocalV2;
  questions: PreguntaLocal[];
  hechas: { q: PreguntaLocal; elegida: string; correcta: boolean | null }[];
};

/** Lee la sesión abierta indicada (o la última activa) para reanudarla en pantalla. */
export async function sesionReanudable(
  sesionId?: string | null,
  entorno: EntornoMotor = {},
): Promise<SesionReanudable | null> {
  const db = await exigirBD(entorno.idb).catch(() => null);
  if (!db) return null;
  try {
    return await enTransaccion(
      db,
      ["meta", "sesiones", "preguntas", "hechas", "respuestas"],
      "readonly",
      async (tx) => {
        const perfil = await leerMetaTx<PerfilLocal>(tx, "perfil");
        if (!perfil?.id) return null;
        const targetId = sesionId ?? (await leerMetaTx<string>(tx, "sesion_activa_id"));
        if (!targetId) return null;
        const s = (await req(tx.objectStore("sesiones").get(targetId))) as SesionLocalV2 | undefined;
        if (!s || s.perfil_id !== perfil.id || s.estado !== "abierta") return null;

        const desfaseMs = await leerDesfaseMsTx(tx);
        const [preguntasRaw, respondidas, todasResp] = await Promise.all([
          req(tx.objectStore("preguntas").getAll()) as Promise<PreguntaAlmacenada[]>,
          leerRespondidasPerfilTx(tx, perfil.id, desfaseMs),
          req(tx.objectStore("respuestas").getAll()) as Promise<RespuestaLocal[]>,
        ]);
        const porId = new Map(preguntasRaw.map((p) => [p.id, p]));
        const questions = conFechaLocal(
          s.question_ids.flatMap((id) => {
            const q = porId.get(id);
            return q && q.sealed !== true ? [q] : [];
          }),
          respondidas,
        );
        if (!questions.length) return null;
        const qMap = new Map(questions.map((q) => [q.id, q]));
        const hechas = todasResp
          .filter((r) => r.sesion_id === s.id)
          .flatMap((r) => {
            const q = qMap.get(r.question_id);
            return q ? [{ q, elegida: r.selected, correcta: r.correcta }] : [];
          });
        return { sesion: s, questions, hechas };
      },
    );
  } catch {
    return null;
  } finally {
    db.close();
  }
}

/** Quita el puntero a la sesión activa local (al descartarla desde Inicio o vaciarla). */
export async function descartarSesionActiva(entorno: EntornoMotor = {}): Promise<void> {
  const db = await exigirBD(entorno.idb).catch(() => null);
  if (!db) return;
  try {
    await enTransaccion(db, ["meta"], "readwrite", async (tx) => {
      await req(tx.objectStore("meta").delete("sesion_activa_id"));
    });
  } finally {
    db.close();
  }
}

/** Reanuda el reloj de un simulacro que estaba en pausa fijando el nuevo `termina_en`. */
export function reanudarSimulacro(
  sesionId: string,
  terminaEn: number,
  entorno: EntornoMotor = {},
): Promise<void> {
  return conColaSesion(sesionId, async () => {
    const db = await exigirBD(entorno.idb);
    try {
      await enTransaccion(db, ["meta", "sesiones"], "readwrite", async (tx) => {
        const perfil = await exigirPerfilTx(tx);
        const stSes = tx.objectStore("sesiones");
        const s = exigirSesionPropia((await req(stSes.get(sesionId))) as SesionLocalV2 | undefined, perfil.id);
        if (s.estado === "abierta" && s.modo === "simulacro") {
          await req(stSes.put({ ...s, termina_en: terminaEn }));
        }
      });
    } finally {
      db.close();
    }
  });
}
