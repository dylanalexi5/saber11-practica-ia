// No repetir preguntas recientes. Lógica pura y probada: qué preguntas se eligen sabiendo cuándo
// respondió cada una. Las fechas salen de `answers.answered_at` (migración 007).

/** Ventana en la que una pregunta ya respondida no vuelve a salir, salvo que no alcance. */
export const HORAS_SIN_REPETIR = 48;

/**
 * Elige `n` preguntas: primero, al azar, las que nunca respondió; luego las respondidas hace más tiempo; y
 * solo si no alcanzan, las de la ventana, empezando por la más antigua. `repetidas` cuenta esas últimas.
 */
export function elegir<T extends { id: string }>(
  filas: T[], respondidas: Map<string, number>, n: number, azar: () => number = Math.random, ahora: number = Date.now(),
): { elegidas: T[]; repetidas: number } {
  const barajar = (xs: T[]) => xs.map((x) => ({ x, r: azar() })).sort((a, b) => a.r - b.r).map((o) => o.x);
  const limite = ahora - HORAS_SIN_REPETIR * 3600_000;
  const nuevas = barajar(filas.filter((f) => !respondidas.has(f.id))).slice(0, n);
  const vistas = filas
    .filter((f) => respondidas.has(f.id))
    .sort((a, b) => respondidas.get(a.id)! - respondidas.get(b.id)!)
    .slice(0, n - nuevas.length);
  const repetidas = vistas.filter((f) => respondidas.get(f.id)! > limite).length;
  return { elegidas: [...nuevas, ...barajar(vistas)], repetidas };
}
