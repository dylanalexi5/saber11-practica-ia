// Reportes de preguntas mal transcritas. Lógica pura y probada: qué motivos hay y cómo queda el texto
// que se guarda en `question_reports.reason`.

export const MOTIVOS = {
  imagen: "Falta una imagen o se ve mal",
  texto: "El texto o una fórmula se ve mal",
  opciones: "Hay un problema con las opciones",
  clave: "La respuesta no me cuadra",
  otro: "Otra cosa",
} as const;

export type Motivo = keyof typeof MOTIVOS;
export const MAX_DETALLE = 300;

/** El texto a guardar, o null si el motivo no existe. El cuerpo de la petición no es de fiar. */
export function textoReporte(motivo: unknown, detalle: unknown): string | null {
  if (typeof motivo !== "string" || !Object.hasOwn(MOTIVOS, motivo)) return null;
  const limpio = typeof detalle === "string" ? detalle.trim().slice(0, MAX_DETALLE) : "";
  return MOTIVOS[motivo as Motivo] + (limpio ? `: ${limpio}` : "");
}
