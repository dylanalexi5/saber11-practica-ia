// Evaluación y normalización de claves oficiales (soporta clave única y clave múltiple A/B).
// Lógica pura y probada sin dependencias externas (regla 4 de web/CLAUDE.md).

/** Extrae las letras válidas de la clave oficial (ej: "A", "A, B", "A,C", "B - C"). */
export function clavesValidas(clave: string | null | undefined): string[] {
  if (!clave || typeof clave !== "string") return [];
  return clave
    .toUpperCase()
    .split(/[^A-H]+/)
    .filter((k) => /^[A-H]$/.test(k));
}

/** Comprueba si la opción seleccionada por la estudiante está entre las claves válidas. */
export function esOpcionCorrecta(clave: string | null | undefined, selected: string): boolean {
  if (!selected) return false;
  const sel = selected.trim().toUpperCase();
  const validas = clavesValidas(clave);
  return validas.includes(sel);
}

/** Formatea la clave para mostrarla amablemente en pantalla ("A" o "A o B"). */
export function formatearClave(clave: string | null | undefined): string {
  const validas = clavesValidas(clave);
  if (!validas.length) return "—";
  if (validas.length === 1) return validas[0];
  if (validas.length === 2) return `${validas[0]} o ${validas[1]}`;
  return `${validas.slice(0, -1).join(", ")} o ${validas[validas.length - 1]}`;
}

/** El banco de Matemáticas no dice de quién es: de su clave no se puede afirmar que sea la oficial (docs/10, Q-D1). */
export function claveDelIcfes(attribution: string): boolean {
  return !/banco de preguntas/i.test(attribution);
}
