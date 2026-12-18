// Repaso espaciado (Leitner). Lógica pura, sin red ni fechas implícitas: la fecha entra como
// argumento para poder probarla. Decide cuándo vuelve a aparecer una pregunta que ya se practicó.

/** Días que esperan antes de repetir una pregunta, según la caja en que esté. */
export const DIAS_POR_CAJA = [1, 3, 7, 15, 30] as const;
export const CAJA_MIN = 1;
export const CAJA_MAX = 5;

/** Fecha de las que pidió no ver más: nunca tocan, y así no hace falta otra tabla. */
export const NUNCA = "9999-12-31T00:00:00Z";
export const DESDE_NUNCA = "9999-01-01T00:00:00Z";

export type EntradaRepaso = { box: number; due_at: string };

/**
 * Siguiente estado de una pregunta tras responderla.
 * Al fallar vuelve a la caja 1 (mañana otra vez). Al acertar sube una caja y se aleja en el tiempo.
 */
export function siguienteRepaso(cajaActual: number | null, acerto: boolean, ahora: Date): EntradaRepaso {
  const previa = Math.min(Math.max(cajaActual ?? CAJA_MIN, CAJA_MIN), CAJA_MAX);
  const box = acerto ? Math.min(previa + 1, CAJA_MAX) : CAJA_MIN;
  const dias = DIAS_POR_CAJA[box - 1];
  const due = new Date(ahora);
  due.setDate(due.getDate() + dias);
  return { box, due_at: due.toISOString() };
}

/** Una pregunta toca repasarla cuando su fecha ya llegó. */
export function toca(entrada: EntradaRepaso, ahora: Date): boolean {
  return new Date(entrada.due_at).getTime() <= ahora.getTime();
}

/** Porcentaje de aciertos, redondeado. 0 respuestas ⇒ 0. */
export function porcentaje(aciertos: number, total: number): number {
  return total > 0 ? Math.round((aciertos / total) * 100) : 0;
}
