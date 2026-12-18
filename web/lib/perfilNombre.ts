/**
 * Saneamiento y coincidencia estricta de nombres de perfil (docs/09 §M-4).
 * Funciones puras para pruebas unitarias sin dependencias de Next/servidor.
 */

export function escaparIlike(s: string): string {
  // % y _ son comodines de SQL. PostgREST cambia todo * por %, aunque lleve \ delante: un * se busca
  // como «un carácter cualquiera» y `coincideExacto` descarta lo que sobre.
  return s.replace(/[\\%_]/g, "\\$&").replace(/\*/g, "_");
}

export function coincideExacto(nombreIngresado: string, nombreGuardado: string): boolean {
  return nombreIngresado.trim().toLowerCase() === nombreGuardado.trim().toLowerCase();
}

/** Nombre con el que queda guardado un perfil al empezar de cero. La hora (UTC) lo hace único. */
export function nombreArchivado(nombre: string, ahora: Date): string {
  return `${nombre} (hasta ${ahora.toISOString().slice(0, 19).replace("T", " ")})`;
}

/** Un perfil archivado ya no se usa: quien lo tenga abierto en otro celular vuelve a escribir su nombre. */
export function esArchivado(nombre: string): boolean {
  return / \(hasta \d{4}-\d\d-\d\d \d\d:\d\d:\d\d\)$/.test(nombre);
}
