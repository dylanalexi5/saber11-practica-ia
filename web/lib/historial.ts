// Historial corto del tutor (docs/04 «historial corto»). Lógica pura y probada: decide qué parte de
// la conversación viaja al modelo. Sin él, «¿y por qué no la A?» llegaba sin lo que el tutor acababa
// de decir y la respuesta no tenía de qué hablar.

export type Turno = { quien: "ella" | "tutor"; texto: string };

/** Turnos recientes que se reenvían (además de la explicación inicial, que va aparte). */
export const MAX_TURNOS = 4;
/** Tope por turno: el de ella ya viene limitado a 400; una respuesta del tutor ronda las 180 palabras. */
export const MAX_CHARS = { ella: 400, tutor: 1200 } as const;

/**
 * Valida lo que manda el cliente y lo acota: solo turnos bien formados, los últimos `MAX_TURNOS`,
 * cada uno recortado. El cuerpo de la petición no es de fiar, así que nada se usa sin pasar por aquí.
 */
export function acotarHistorial(raw: unknown): Turno[] {
  if (!Array.isArray(raw)) return [];
  const validos = raw.flatMap((t): Turno[] => {
    if (!t || typeof t !== "object") return [];
    const { quien, texto } = t as Record<string, unknown>;
    if ((quien !== "ella" && quien !== "tutor") || typeof texto !== "string") return [];
    const limpio = texto.trim().slice(0, MAX_CHARS[quien]);
    return limpio ? [{ quien, texto: limpio }] : [];
  });
  return validos.slice(-MAX_TURNOS);
}

/**
 * La conversación como texto para el modelo. La explicación inicial va primero y entera (recortada al
 * mismo tope): es la que fija de qué se está hablando aunque ya no esté entre los últimos turnos.
 */
export function comoTranscripcion(inicial: string | null, turnos: Turno[]): string {
  const recientes = inicial ? turnos.filter((t) => t.texto !== inicial.slice(0, MAX_CHARS.tutor)) : turnos;
  const lineas = [
    ...(inicial ? [`Tutor (explicación inicial): ${inicial.slice(0, MAX_CHARS.tutor)}`] : []),
    ...recientes.map((t) => `${t.quien === "ella" ? "Ella" : "Tutor"}: ${t.texto}`),
  ];
  return lineas.length ? `\n\nConversación hasta ahora:\n${lineas.join("\n\n")}` : "";
}
