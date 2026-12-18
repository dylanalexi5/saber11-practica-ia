import { calificar } from "./calificacion.ts";
import { siguienteRepaso } from "./srs.ts";

export type RestFn = <T>(path: string, cacheSegundos?: number) => Promise<T>;
export type RestWriteFn = <T>(
  tabla: string,
  filas: unknown[],
  opciones?: {
    onConflict?: string;
    resolucion?: "merge-duplicates" | "ignore-duplicates";
    metodo?: "POST" | "PATCH";
    filtro?: string;
  },
) => Promise<T>;

export type DepsCierre = {
  rest: RestFn;
  restWrite: RestWriteFn;
};

export type DetalleCierreServidor = {
  question_id: string;
  selected: string | null;
  correcta: string | null;
  acerto: boolean;
};

export type CierreServidor = {
  score: number;
  total: number;
  porcentaje: number;
  sin_responder: number;
  detalle: DetalleCierreServidor[];
};

export type ResultadoCerrarSesion =
  | { estado: "ok"; cierre: CierreServidor }
  | { estado: "no_encontrada" }
  | { estado: "ajena" };

type FilaSesion = {
  id: string;
  profile_id: string;
  finished_at: string | null;
  score: number | null;
  mode: string;
  question_ids: string[];
};

type FilaRespuesta = {
  question_id: string;
  is_correct: boolean;
  selected: string | null;
};

type FilaSesionCerrada = {
  id: string;
  finished_at: string | null;
  answers: { question_id: string; is_correct: boolean }[];
};

/**
 * Cierra una sesión en el servidor: califica, programa el repaso espaciado y revela claves.
 * Es idempotente si `finished_at` ya existe y recalcula el repaso por orden de `terminada_el`
 * cuando otro teléfono cerró una sesión más reciente sobre las mismas preguntas.
 */
export async function cerrarSesion(
  deps: DepsCierre,
  perfilId: string,
  sessionId: string,
  opciones: { terminadaEl?: string; recalcularPorOrden?: boolean } = {},
): Promise<ResultadoCerrarSesion> {
  const [sesion] = await deps.rest<FilaSesion[]>(
    `sessions?select=id,profile_id,finished_at,score,mode,question_ids&id=eq.${sessionId}`,
  );
  if (!sesion) return { estado: "no_encontrada" };
  if (sesion.profile_id !== perfilId) return { estado: "ajena" };

  const respuestas = await deps.rest<FilaRespuesta[]>(
    `answers?select=question_id,is_correct,selected&session_id=eq.${sessionId}`,
  );
  const calificacion = calificar(sesion.question_ids ?? [], respuestas, sesion.mode);

  if (!sesion.finished_at) {
    const ahora = opciones.terminadaEl ? new Date(opciones.terminadaEl) : new Date();
    const finishedAt = ahora.toISOString();

    if (respuestas.length) {
      const ids = respuestas.map((r) => r.question_id);
      const idsSet = new Set(ids);
      let filasRepaso: { profile_id: string; question_id: string; box: number; due_at: string }[] | null = null;

      if (opciones.recalcularPorOrden) {
        const cerradas = await deps.rest<FilaSesionCerrada[]>(
          `sessions?select=id,finished_at,answers(question_id,is_correct)&profile_id=eq.${perfilId}&finished_at=not.is.null&order=finished_at.asc`,
        );
        const fechaActualMs = ahora.getTime();
        const posteriores = cerradas.filter(
          (s) =>
            s.id !== sessionId &&
            s.finished_at &&
            Date.parse(s.finished_at) > fechaActualMs &&
            (s.answers ?? []).some((a) => idsSet.has(a.question_id)),
        );
        if (posteriores.length > 0) {
          const todas = [
            ...cerradas.filter((s) => s.id !== sessionId && s.finished_at),
            {
              id: sessionId,
              finished_at: finishedAt,
              answers: respuestas.map((r) => ({ question_id: r.question_id, is_correct: r.is_correct })),
            },
          ].sort((a, b) => Date.parse(a.finished_at!) - Date.parse(b.finished_at!) || a.id.localeCompare(b.id));

          const estadoPorQ = new Map<string, { box: number; due_at: string }>();
          for (const s of todas) {
            const fechaS = new Date(s.finished_at!);
            for (const a of s.answers ?? []) {
              if (!idsSet.has(a.question_id)) continue;
              const prev = estadoPorQ.get(a.question_id);
              estadoPorQ.set(a.question_id, siguienteRepaso(prev?.box ?? null, a.is_correct, fechaS));
            }
          }
          filasRepaso = ids.flatMap((qid) => {
            const rep = estadoPorQ.get(qid);
            return rep ? [{ profile_id: perfilId, question_id: qid, ...rep }] : [];
          });
        }
      }

      if (!filasRepaso) {
        const previas = await deps.rest<{ question_id: string; box: number }[]>(
          `review_queue?select=question_id,box&profile_id=eq.${perfilId}&question_id=in.(${ids.join(",")})`,
        );
        const caja = new Map(previas.map((p) => [p.question_id, p.box]));
        filasRepaso = respuestas.map((r) => ({
          profile_id: perfilId,
          question_id: r.question_id,
          ...siguienteRepaso(caja.get(r.question_id) ?? null, r.is_correct, ahora),
        }));
      }

      if (filasRepaso.length > 0) {
        await deps.restWrite("review_queue", filasRepaso, { onConflict: "profile_id,question_id" });
      }
    }

    await deps.restWrite(
      "sessions",
      [{ finished_at: finishedAt, score: calificacion.score }],
      { metodo: "PATCH", filtro: `id=eq.${sessionId}&profile_id=eq.${perfilId}` },
    );
  }

  const todosIds = sesion.mode === "simulacro" ? (sesion.question_ids ?? []) : respuestas.map((r) => r.question_id);
  const claves = todosIds.length
    ? await deps.rest<{ id: string; clave: string }[]>(`questions_live?select=id,clave&id=in.(${todosIds.join(",")})`)
    : [];
  const porId = new Map(claves.map((c) => [c.id, c.clave]));

  return {
    estado: "ok",
    cierre: {
      score: sesion.score ?? calificacion.score,
      total: calificacion.total,
      porcentaje: calificacion.porcentaje,
      sin_responder: calificacion.sinResponder,
      detalle: calificacion.detalle.map((d) => ({
        question_id: d.question_id,
        selected: d.selected,
        correcta: porId.get(d.question_id) ?? null,
        acerto: d.acerto,
      })),
    },
  };
}
