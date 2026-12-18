import { porcentaje } from "./srs.ts";

/** Tiempo del simulacro: ritmo del examen real (docs/07 §4); orientativo, no castiga. */
export const SEGUNDOS_POR_ITEM = 120;

export type RespuestaCalificada = {
  question_id: string;
  selected: string | null;
  is_correct?: boolean;
  seconds_taken?: number | null;
};

export type DetalleCalificacion = {
  question_id: string;
  selected: string | null;
  acerto: boolean;
};

export type ResultadoCalificacion = {
  score: number;
  total: number;
  porcentaje: number;
  sinResponder: number;
  detalle: DetalleCalificacion[];
};

/**
 * Califica una sesión según su modo (docs/09 §J-2).
 * En simulacro: total = ids.length, las no respondidas van en detalle con selected: null y acerto: false.
 * En práctica: total = respuestas.length.
 * Probada con 40 preguntas, 5 bien, 35 en blanco -> 5/40 = 13 % (12,5 redondeado).
 */
export function calificar(
  ids: string[],
  respuestas: RespuestaCalificada[],
  modo: string,
): ResultadoCalificacion {
  const mapRespuestas = new Map(respuestas.map((r) => [r.question_id, r]));

  if (modo === "simulacro") {
    const total = ids.length;
    let score = 0;
    let sinResponder = 0;
    const detalle: DetalleCalificacion[] = ids.map((id) => {
      const r = mapRespuestas.get(id);
      if (!r || r.selected === null || r.selected === undefined) {
        sinResponder++;
        return {
          question_id: id,
          selected: null,
          acerto: false,
        };
      }
      const acerto = Boolean(r.is_correct);
      if (acerto) score++;
      return {
        question_id: id,
        selected: r.selected,
        acerto,
      };
    });

    return {
      score,
      total,
      porcentaje: porcentaje(score, total),
      sinResponder,
      detalle,
    };
  }

  // Práctica u otros modos: solo cuenta lo respondido
  let score = 0;
  const detalle: DetalleCalificacion[] = respuestas.map((r) => {
    const acerto = Boolean(r.is_correct);
    if (acerto) score++;
    return {
      question_id: r.question_id,
      selected: r.selected ?? null,
      acerto,
    };
  });
  const total = respuestas.length;
  return {
    score,
    total,
    porcentaje: porcentaje(score, total),
    sinResponder: 0,
    detalle,
  };
}
