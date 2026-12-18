// Agregación pura de progreso y estado por perfil (compartida entre /api/progreso y /api/estado).

import { DESDE_NUNCA, porcentaje } from "./srs.ts";

export type FilaSesionProgreso = {
  id: string;
  started_at: string;
  finished_at: string | null;
  answers: {
    is_correct: boolean;
    question_id: string;
    answered_at?: string;
    questions: { prueba: string } | null;
  }[];
};

export type FilaRepasoEstado = {
  question_id: string;
  box: number;
  due_at: string;
};

export type ResumenProgreso = {
  perfil: { id: string; name: string; role?: string };
  total: number;
  aciertos: number;
  pct: number;
  para_repasar: number;
  quitadas: number;
  por_prueba: { id: string; total: number; aciertos: number; pct: number }[];
  sesiones: { id: string; fecha: string; terminada: boolean; total: number; aciertos: number }[];
};

/** Lee la bandera MOTOR_LOCAL. Permanece en "servidor" salvo que valga exactamente "1". */
export function modoMotor(valor = process.env.MOTOR_LOCAL): "local" | "servidor" {
  return valor === "1" ? "local" : "servidor";
}

/** Construye progreso y mapa de últimas respuestas desde las filas de sesiones y repaso. */
export function construirResumenEstado(
  perfil: { id: string; name: string; role?: string },
  sesiones: FilaSesionProgreso[],
  repaso: FilaRepasoEstado[],
  ahora = new Date(),
): { progreso: ResumenProgreso; hechas: Record<string, string> } {
  const ahoraMs = ahora.getTime();
  const nuncaMs = Date.parse(DESDE_NUNCA);
  let paraRepasar = 0;
  let quitadas = 0;
  for (const r of repaso) {
    const t = Date.parse(r.due_at);
    if (t >= nuncaMs) quitadas++;
    else if (t <= ahoraMs) paraRepasar++;
  }

  let total = 0;
  let aciertos = 0;
  const porPrueba = new Map<string, { total: number; aciertos: number }>();
  const hechas: Record<string, string> = {};

  for (const s of sesiones) {
    for (const a of s.answers) {
      total++;
      if (a.is_correct) aciertos++;
      const p = a.questions?.prueba;
      if (p) {
        const v = porPrueba.get(p) ?? { total: 0, aciertos: 0 };
        v.total++;
        if (a.is_correct) v.aciertos++;
        porPrueba.set(p, v);
      }
      const fechaResp = a.answered_at ?? s.started_at;
      const previa = hechas[a.question_id];
      if (!previa || Date.parse(fechaResp) > Date.parse(previa)) {
        hechas[a.question_id] = fechaResp;
      }
    }
  }

  const sesionesRecientes = sesiones
    .slice(0, 20)
    .map((s) => ({
      id: s.id,
      fecha: s.started_at,
      terminada: !!s.finished_at,
      total: s.answers.length,
      aciertos: s.answers.filter((a) => a.is_correct).length,
    }))
    .filter((s) => s.total > 0);

  return {
    hechas,
    progreso: {
      perfil,
      total,
      aciertos,
      pct: porcentaje(aciertos, total),
      para_repasar: paraRepasar,
      quitadas,
      por_prueba: [...porPrueba.entries()]
        .map(([id, v]) => ({ id, ...v, pct: porcentaje(v.aciertos, v.total) }))
        .sort((a, b) => b.total - a.total),
      sesiones: sesionesRecientes,
    },
  };
}
