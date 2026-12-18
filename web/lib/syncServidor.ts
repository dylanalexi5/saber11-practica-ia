import { SEGUNDOS_POR_ITEM } from "./calificacion.ts";
import { cerrarSesion, type CierreServidor, type DepsCierre } from "./cierre.ts";
import { esOpcionCorrecta } from "./clave.ts";
import { NUNCA } from "./srs.ts";

export const MAX_OPS_SYNC = 50;
export const MAX_BYTES_SYNC = 200 * 1024;

const UUID = /^[0-9a-f-]{36}$/;
const OPCION_VALIDA = /^[A-H]$/;
const PRUEBAS_VALIDAS = new Set(["matematicas", "lectura_critica", "sociales", "ciencias_naturales", "ingles"]);
const MODOS_FILTRO = new Set(["libre", "pendientes", "fallos", "simulacro"]);
const NOVENTA_DIAS_MS = 90 * 86_400_000;

export type MotivoRechazoSync = "invalida" | "ajena" | "retirada" | "cerrada" | "desconocida";

export type ResultadoOpSync = {
  op_id: string;
  estado: "ok" | "rechazada" | "reintentar";
  motivo?: MotivoRechazoSync;
};

export type CorreccionSync = {
  sesion_id: string;
  question_id: string;
  selected: string;
  correcta: boolean;
  clave: string;
};

export type RespuestaSync = {
  v: 1;
  resultados: ResultadoOpSync[];
  cierres: Record<string, CierreServidor>;
  correcciones?: Record<string, CorreccionSync>;
};

export type DepsSync = DepsCierre & {
  ahora?: () => Date;
};

type OpCruda = {
  op_id?: unknown;
  tipo?: unknown;
  datos?: unknown;
};

export type PeticionSyncCruda = {
  v?: unknown;
  dispositivo?: unknown;
  enviada_el?: unknown;
  ops?: unknown;
};

function esObjeto(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function esUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v);
}

/** Corrige una marca temporal del teléfono con el desfase y la acota a [ahora - 90d, ahora]. */
export function acotarFechaSync(iso: unknown, desfaseMs: number, ahoraMs: number): string | null {
  if (typeof iso !== "string") return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const corregida = t + desfaseMs;
  const acotada = Math.min(Math.max(corregida, ahoraMs - NOVENTA_DIAS_MS), ahoraMs);
  return new Date(acotada).toISOString();
}

function sanearFiltros(raw: unknown): Record<string, unknown> {
  if (!esObjeto(raw)) return {};
  const prueba = typeof raw.prueba === "string" && PRUEBAS_VALIDAS.has(raw.prueba) ? raw.prueba : null;
  const eje = typeof raw.eje === "string" && /^[a-z]{2,3}\.[a-z]\d{1,2}$/.test(raw.eje) ? raw.eje : null;
  const modo = typeof raw.modo === "string" && MODOS_FILTRO.has(raw.modo) ? raw.modo : "libre";
  return { prueba, eje, modo };
}

/** Valida la estructura general de una petición `/api/sync`. Devuelve motivo de error o la petición saneada. */
export function validarCuerpoSync(
  raw: unknown,
): { ok: true; enviadaEl: string; ops: OpCruda[] } | { ok: false; status: 400 | 413; error: string } {
  if (!esObjeto(raw)) return { ok: false, status: 400, error: "petición inválida" };
  if (raw.v !== 1) return { ok: false, status: 400, error: "versión inválida" };
  if (raw.dispositivo !== undefined && typeof raw.dispositivo !== "string") {
    return { ok: false, status: 400, error: "dispositivo inválido" };
  }
  if (!Array.isArray(raw.ops)) return { ok: false, status: 400, error: "ops inválidas" };
  if (raw.ops.length > MAX_OPS_SYNC) return { ok: false, status: 413, error: "demasiadas operaciones" };
  if (typeof raw.enviada_el !== "string" || !Number.isFinite(Date.parse(raw.enviada_el))) {
    return { ok: false, status: 400, error: "enviada_el inválida" };
  }
  return { ok: true, enviadaEl: raw.enviada_el, ops: raw.ops as OpCruda[] };
}

/**
 * Procesa en orden un lote de operaciones del teléfono para el perfil autenticado.
 * Todo valor enviado por el teléfono se valida y la corrección siempre la calcula el servidor.
 */
export async function procesarSync(
  deps: DepsSync,
  perfilId: string,
  cuerpo: { enviadaEl: string; ops: OpCruda[] },
): Promise<RespuestaSync> {
  const ahora = deps.ahora ? deps.ahora() : new Date();
  const ahoraMs = ahora.getTime();
  const desfaseMs = ahoraMs - Date.parse(cuerpo.enviadaEl);

  const resultados: ResultadoOpSync[] = [];
  const cierres: Record<string, CierreServidor> = {};
  const correcciones: Record<string, CorreccionSync> = {};
  const bloqueoPorSesion = new Map<string, { estado: "reintentar" } | { estado: "rechazada"; motivo: MotivoRechazoSync }>();

  const registrar = (res: ResultadoOpSync, sesionId?: string, propagarBloqueo = false) => {
    resultados.push(res);
    if (sesionId && propagarBloqueo) {
      if (res.estado === "reintentar") {
        bloqueoPorSesion.set(sesionId, { estado: "reintentar" });
      } else if (res.estado === "rechazada" && res.motivo && res.motivo !== "retirada") {
        bloqueoPorSesion.set(sesionId, { estado: "rechazada", motivo: res.motivo });
      }
    }
  };

  for (const op of cuerpo.ops) {
    const opId = typeof op?.op_id === "string" ? op.op_id : "";
    if (!esObjeto(op) || !esUuid(op.op_id) || typeof op.tipo !== "string" || !esObjeto(op.datos)) {
      registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" });
      continue;
    }
    const datos = op.datos;
    const sesionRef = op.tipo === "sesion" ? datos.id : op.tipo === "respuesta" || op.tipo === "cambio" || op.tipo === "cierre" ? datos.sesion_id : null;
    if (typeof sesionRef === "string") {
      const bloqueo = bloqueoPorSesion.get(sesionRef);
      if (bloqueo) {
        if (bloqueo.estado === "reintentar") {
          registrar({ op_id: opId, estado: "reintentar" });
        } else {
          registrar({ op_id: opId, estado: "rechazada", motivo: bloqueo.motivo });
        }
        continue;
      }
    }

    try {
      if (op.tipo === "sesion") {
        if (!esUuid(datos.id) || (datos.modo !== "practica" && datos.modo !== "simulacro") || !Array.isArray(datos.question_ids) || datos.question_ids.length === 0 || datos.question_ids.length > 200) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" }, typeof datos.id === "string" ? datos.id : undefined, true);
          continue;
        }
        const qids = datos.question_ids;
        if (!qids.every((x) => esUuid(x))) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" }, datos.id, true);
          continue;
        }
        const creadaEl = acotarFechaSync(datos.creada_el, desfaseMs, ahoraMs);
        if (!creadaEl) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" }, datos.id, true);
          continue;
        }

        const [existente] = await deps.rest<{ id: string; profile_id: string }[]>(
          `sessions?select=id,profile_id&id=eq.${datos.id}`,
        );
        if (existente) {
          if (existente.profile_id !== perfilId) {
            registrar({ op_id: opId, estado: "rechazada", motivo: "ajena" }, datos.id, true);
          } else {
            registrar({ op_id: opId, estado: "ok" });
          }
          continue;
        }

        const unicos = [...new Set(qids)];
        const vivas = await deps.rest<{ id: string }[]>(
          `questions_live?select=id&sealed=eq.false&id=in.(${unicos.join(",")})`,
        );
        if (vivas.length === 0) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "retirada" }, datos.id, true);
          continue;
        }

        const limiteS = datos.modo === "simulacro" ? qids.length * SEGUNDOS_POR_ITEM : null;
        await deps.restWrite(
          "sessions",
          [{
            id: datos.id,
            profile_id: perfilId,
            mode: datos.modo,
            filters: sanearFiltros(datos.filtros),
            question_ids: qids,
            time_limit_s: limiteS,
            started_at: creadaEl,
          }],
          { onConflict: "id", resolucion: "ignore-duplicates" },
        );

        const [verificada] = await deps.rest<{ id: string; profile_id: string }[]>(
          `sessions?select=id,profile_id&id=eq.${datos.id}`,
        );
        if (verificada && verificada.profile_id !== perfilId) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "ajena" }, datos.id, true);
        } else {
          registrar({ op_id: opId, estado: "ok" });
        }
        continue;
      }

      if (op.tipo === "respuesta") {
        if (
          !esUuid(datos.sesion_id) ||
          !esUuid(datos.question_id) ||
          typeof datos.selected !== "string" ||
          !OPCION_VALIDA.test(datos.selected)
        ) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" });
          continue;
        }
        if (datos.segundos !== null && datos.segundos !== undefined && typeof datos.segundos !== "number") {
          registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" });
          continue;
        }
        const respondidaEl = acotarFechaSync(datos.respondida_el, desfaseMs, ahoraMs);
        if (!respondidaEl) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" });
          continue;
        }
        const segundos =
          typeof datos.segundos === "number" && Number.isFinite(datos.segundos)
            ? Math.min(Math.max(Math.round(datos.segundos), 0), 3600)
            : null;

        const [sesion] = await deps.rest<{
          id: string;
          profile_id: string;
          mode: string;
          question_ids: string[];
          finished_at: string | null;
        }[]>(`sessions?select=id,profile_id,mode,question_ids,finished_at&id=eq.${datos.sesion_id}`);

        if (!sesion) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "desconocida" });
          continue;
        }
        if (sesion.profile_id !== perfilId) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "ajena" });
          continue;
        }
        if (!Array.isArray(sesion.question_ids) || !sesion.question_ids.includes(datos.question_id)) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" });
          continue;
        }
        if (sesion.finished_at !== null) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "cerrada" });
          continue;
        }

        const [pregunta] = await deps.rest<{ id: string; clave: string }[]>(
          `questions_live?select=id,clave&sealed=eq.false&id=eq.${datos.question_id}`,
        );
        if (!pregunta) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "retirada" });
          continue;
        }

        // Nunca se confía en `is_correct` del teléfono: el servidor siempre calcula con su clave.
        const isCorrect = esOpcionCorrecta(pregunta.clave, datos.selected);
        const esSimulacro = sesion.mode === "simulacro";

        const escritas = await deps.restWrite<{ selected: string; is_correct: boolean }[]>(
          "answers",
          [{
            session_id: datos.sesion_id,
            question_id: datos.question_id,
            selected: datos.selected,
            is_correct: isCorrect,
            seconds_taken: segundos,
            answered_at: respondidaEl,
          }],
          {
            onConflict: "session_id,question_id",
            resolucion: esSimulacro ? "merge-duplicates" : "ignore-duplicates",
          },
        );

        if (!esSimulacro) {
          let selFinal = datos.selected;
          let corrFinal = isCorrect;
          if (escritas.length > 0) {
            selFinal = escritas[0].selected;
            corrFinal = escritas[0].is_correct;
          } else {
            const [prev] = await deps.rest<{ selected: string; is_correct: boolean }[]>(
              `answers?select=selected,is_correct&session_id=eq.${datos.sesion_id}&question_id=eq.${datos.question_id}`,
            );
            if (prev) {
              selFinal = prev.selected;
              corrFinal = prev.is_correct;
            }
          }
          correcciones[opId] = {
            sesion_id: datos.sesion_id,
            question_id: datos.question_id,
            selected: selFinal,
            correcta: corrFinal,
            clave: pregunta.clave,
          };
        }

        registrar({ op_id: opId, estado: "ok" });
        continue;
      }

      if (op.tipo === "cambio") {
        if (
          !esUuid(datos.sesion_id) ||
          !Array.isArray(datos.question_ids) ||
          datos.question_ids.length > 200 ||
          !datos.question_ids.every((x) => esUuid(x))
        ) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" });
          continue;
        }
        const qids = datos.question_ids as string[];
        const [sesion] = await deps.rest<{
          id: string;
          profile_id: string;
          mode: string;
          question_ids: string[];
          finished_at: string | null;
        }[]>(`sessions?select=id,profile_id,mode,question_ids,finished_at&id=eq.${datos.sesion_id}`);

        if (!sesion) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "desconocida" });
          continue;
        }
        if (sesion.profile_id !== perfilId) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "ajena" });
          continue;
        }
        if (sesion.mode === "simulacro") {
          registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" });
          continue;
        }
        if (sesion.finished_at !== null) {
          const iguales =
            (sesion.question_ids ?? []).length === qids.length &&
            (sesion.question_ids ?? []).every((id, idx) => id === qids[idx]);
          registrar(iguales ? { op_id: opId, estado: "ok" } : { op_id: opId, estado: "rechazada", motivo: "cerrada" });
          continue;
        }

        const respondidas = await deps.rest<{ question_id: string }[]>(
          `answers?select=question_id&session_id=eq.${datos.sesion_id}`,
        );
        const conjunto = new Set(qids);
        if (respondidas.some((r) => !conjunto.has(r.question_id))) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" });
          continue;
        }

        const previasSet = new Set(sesion.question_ids ?? []);
        const nuevas = [...new Set(qids.filter((id) => !previasSet.has(id)))];
        if (nuevas.length > 0) {
          const vivas = await deps.rest<{ id: string }[]>(
            `questions_live?select=id&sealed=eq.false&id=in.(${nuevas.join(",")})`,
          );
          if (vivas.length !== nuevas.length) {
            registrar({ op_id: opId, estado: "rechazada", motivo: "retirada" });
            continue;
          }
        }

        await deps.restWrite(
          "sessions",
          [{ question_ids: qids }],
          { metodo: "PATCH", filtro: `id=eq.${datos.sesion_id}&profile_id=eq.${perfilId}` },
        );
        registrar({ op_id: opId, estado: "ok" });
        continue;
      }

      if (op.tipo === "marca") {
        const marca = datos.marca;
        if (marca !== "guardar" && marca !== "quitar" && marca !== "incluir") {
          registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" });
          continue;
        }
        const hechaEl = acotarFechaSync(datos.hecha_el, desfaseMs, ahoraMs);
        if (!hechaEl) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" });
          continue;
        }

        if (marca === "incluir") {
          if (datos.question_id !== null) {
            registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" });
            continue;
          }
          const en30 = new Date(Date.parse(hechaEl) + 30 * 86_400_000).toISOString();
          await deps.restWrite(
            "review_queue",
            [{ box: 5, due_at: en30 }],
            { metodo: "PATCH", filtro: `profile_id=eq.${perfilId}&due_at=eq.${NUNCA}` },
          );
          registrar({ op_id: opId, estado: "ok" });
          continue;
        }

        if (!esUuid(datos.question_id)) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" });
          continue;
        }
        const [pregunta] = await deps.rest<{ id: string }[]>(
          `questions_live?select=id&sealed=eq.false&id=eq.${datos.question_id}`,
        );
        if (!pregunta) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "retirada" });
          continue;
        }

        await deps.restWrite(
          "review_queue",
          [{
            profile_id: perfilId,
            question_id: datos.question_id,
            box: 1,
            due_at: marca === "quitar" ? NUNCA : hechaEl,
          }],
          { onConflict: "profile_id,question_id" },
        );
        registrar({ op_id: opId, estado: "ok" });
        continue;
      }

      if (op.tipo === "cierre") {
        if (!esUuid(datos.sesion_id)) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" });
          continue;
        }
        const terminadaEl = acotarFechaSync(datos.terminada_el, desfaseMs, ahoraMs);
        if (!terminadaEl) {
          registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" });
          continue;
        }

        const res = await cerrarSesion(deps, perfilId, datos.sesion_id, {
          terminadaEl,
          recalcularPorOrden: true,
        });
        if (res.estado === "no_encontrada") {
          registrar({ op_id: opId, estado: "rechazada", motivo: "desconocida" });
        } else if (res.estado === "ajena") {
          registrar({ op_id: opId, estado: "rechazada", motivo: "ajena" });
        } else {
          cierres[datos.sesion_id] = res.cierre;
          registrar({ op_id: opId, estado: "ok" });
        }
        continue;
      }

      registrar({ op_id: opId, estado: "rechazada", motivo: "invalida" });
    } catch {
      const propagar = op.tipo === "sesion" || op.tipo === "respuesta" || op.tipo === "cambio";
      registrar(
        { op_id: opId, estado: "reintentar" },
        typeof sesionRef === "string" ? sesionRef : undefined,
        propagar,
      );
    }
  }

  return {
    v: 1,
    resultados,
    cierres,
    ...(Object.keys(correcciones).length > 0 ? { correcciones } : {}),
  };
}
