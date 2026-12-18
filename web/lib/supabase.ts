import "server-only";

// Acceso a Supabase solo desde el servidor, con la service key (nunca llega al cliente).
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_KEY;

export const STORAGE_BASE = `${url}/storage/v1/object/public/figures/`;

function cabeceras(extra?: Record<string, string>): Record<string, string> {
  if (!url || !key) throw new Error("Faltan SUPABASE_URL / SUPABASE_SERVICE_KEY");
  // las claves nuevas sb_secret_* no son JWT: van solo en `apikey`
  const h: Record<string, string> = { apikey: key, ...extra };
  if (key.startsWith("eyJ")) h.Authorization = `Bearer ${key}`;
  return h;
}

/** `cacheSegundos` solo para lo que es igual para todos y cambia al sembrar (lista de preguntas, taxonomía); nunca por perfil. */
export async function rest<T>(path: string, cacheSegundos = 0): Promise<T> {
  // Al vencer, Next entrega todavía la respuesta vieja y la renueva por detrás: tras sembrar, la primera visita
  // veía el conteo anterior y el teléfono lo guardaba. El tramo va en la clave de la caché: uno nuevo se pide de verdad.
  const tramo = cacheSegundos ? { "x-tramo": String(Math.floor(Date.now() / (cacheSegundos * 1000))) } : undefined;
  const r = await fetch(`${url}/rest/v1/${path}`, {
    headers: cabeceras(tramo),
    ...(cacheSegundos ? { cache: "force-cache" as const, next: { revalidate: cacheSegundos } } : { cache: "no-store" as const }),
  });
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json() as Promise<T>;
}

/** Llama a una función de Postgres (hoy `match_chunks`, la búsqueda por similitud del RAG). */
export async function rpc<T>(nombre: string, args: Record<string, unknown>): Promise<T> {
  const r = await fetch(`${url}/rest/v1/rpc/${nombre}`, {
    method: "POST",
    headers: cabeceras({ "Content-Type": "application/json" }),
    body: JSON.stringify(args),
    cache: "no-store",
  });
  if (!r.ok) throw new Error(`Supabase rpc ${nombre} ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json() as Promise<T>;
}

/**
 * Inserta o actualiza filas y devuelve el resultado.
 * `onConflict` convierte el insert en upsert, que es lo que hace idempotente guardar una respuesta
 * aunque el teléfono reintente el envío.
 */
export async function restWrite<T>(
  tabla: string,
  filas: unknown[],
  opciones: {
    onConflict?: string;
    resolucion?: "merge-duplicates" | "ignore-duplicates";
    metodo?: "POST" | "PATCH";
    filtro?: string;
  } = {},
): Promise<T> {
  const { onConflict, resolucion = "merge-duplicates", metodo = "POST", filtro = "" } = opciones;
  const q = onConflict ? `?on_conflict=${onConflict}` : filtro ? `?${filtro}` : "";
  const prefer = ["return=representation"];
  if (onConflict) prefer.push(`resolution=${resolucion}`);
  const r = await fetch(`${url}/rest/v1/${tabla}${q}`, {
    method: metodo,
    headers: cabeceras({ "Content-Type": "application/json", Prefer: prefer.join(",") }),
    body: JSON.stringify(metodo === "PATCH" ? filas[0] : filas),
    cache: "no-store",
  });
  if (!r.ok) throw new Error(`Supabase ${metodo} ${tabla} ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json() as Promise<T>;
}
