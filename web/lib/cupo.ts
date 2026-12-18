// Tope diario de mensajes al tutor (migración 006). Lógica pura y probada: qué día cuenta y cuál es
// el tope. El conteo atómico lo hace Postgres (`tutor_consumir`).

/** Mensajes al tutor por perfil y día, si `TUTOR_TOPE_DIARIO` no dice otra cosa. */
export const TOPE_POR_DEFECTO = 30;

/** El día se cuenta en hora de Colombia (UTC-5, sin horario de verano): el cupo se renueva a medianoche allá. */
export function diaColombia(ahora: Date): string {
  return new Date(ahora.getTime() - 5 * 3600_000).toISOString().slice(0, 10);
}

/** Lee el tope de la variable de entorno; un valor raro cae al de por defecto en vez de dejar sin tope. */
export function topeDiario(valor: string | undefined): number {
  const n = Number(valor);
  return Number.isInteger(n) && n > 0 ? n : TOPE_POR_DEFECTO;
}

export function avisoCupo(tope: number): string {
  return `Por hoy ya hiciste ${tope} ${tope === 1 ? "pregunta" : "preguntas"} al tutor. Mañana se recarga. Mientras tanto, puedes mirar el original del cuadernillo o seguir practicando.`;
}
