// Lo que ella marca en la pregunta: texto resaltado y opciones tachadas. Se queda en su celular.
// Los tramos son posiciones en el texto visible del bloque; `largo` detecta si el texto cambió.

export type Tramo = [number, number];
export type Marcas = { tramos: Tramo[]; largo: number; tachadas: string[]; hora: number };

const CLAVE = "icfes_marcas:v1";
const MAX = 80; // preguntas recordadas
const VACIA: Marcas = { tramos: [], largo: 0, tachadas: [], hora: 0 };

/** Estira una selección hasta completar las palabras. Nulo si solo hay espacios. */
export function aPalabras(texto: string, a: number, b: number): Tramo | null {
  let i = Math.max(0, Math.min(a, b));
  let f = Math.min(texto.length, Math.max(a, b));
  const espacio = (k: number) => /\s/.test(texto[k]);
  if (i === f) {
    if (f < texto.length && !espacio(f)) f++;
    else if (i > 0 && !espacio(i - 1)) i--;
    else return null;
  }
  while (i < f && espacio(i)) i++;
  while (f > i && espacio(f - 1)) f--;
  if (i === f) return null;
  while (i > 0 && !espacio(i - 1)) i--;
  while (f < texto.length && !espacio(f)) f++;
  return [i, f];
}

/** Añade un tramo y junta los que se tocan (o los separa solo un espacio). */
export function agregar(tramos: Tramo[], nuevo: Tramo): Tramo[] {
  const orden = [...tramos, nuevo].sort((x, y) => x[0] - y[0]);
  const r: Tramo[] = [];
  for (const [a, b] of orden) {
    const u = r[r.length - 1];
    if (u && a <= u[1] + 1) u[1] = Math.max(u[1], b);
    else r.push([a, b]);
  }
  return r;
}

export function quitarEn(tramos: Tramo[], pos: number): Tramo[] {
  return tramos.filter(([a, b]) => pos < a || pos >= b);
}

function todas(): Record<string, Marcas> {
  try {
    const o = JSON.parse(localStorage.getItem(CLAVE) ?? "{}") as unknown;
    return o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, Marcas>) : {};
  } catch {
    return {};
  }
}

export function leerMarcas(clave: string): Marcas {
  if (typeof localStorage === "undefined") return VACIA;
  const m = todas()[clave];
  return m && Array.isArray(m.tramos) && Array.isArray(m.tachadas) ? m : VACIA;
}

export function guardarMarcas(clave: string, cambio: Partial<Marcas>, ahora = Date.now()): void {
  try {
    const o = todas();
    const m = { ...VACIA, ...o[clave], ...cambio, hora: ahora };
    if (m.tramos.length || m.tachadas.length) o[clave] = m;
    else delete o[clave];
    const recientes = Object.entries(o).sort((x, y) => (y[1]?.hora ?? 0) - (x[1]?.hora ?? 0)).slice(0, MAX);
    localStorage.setItem(CLAVE, JSON.stringify(Object.fromEntries(recientes)));
  } catch {} // sin espacio o bloqueado: se ve ahora, pero no se recuerda
}

export function olvidarMarcas(): void {
  try {
    localStorage.removeItem(CLAVE);
  } catch {}
}
