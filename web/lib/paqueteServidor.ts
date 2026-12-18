import "server-only";
import { armarPaquete, cacheVersionPorTramo, type FilaClavePaquete, type Paquete } from "@/lib/paqueteDatos";
import { armarPreguntas } from "@/lib/preguntas";
import { rest } from "@/lib/supabase";

const CACHE_ESTADO_SEGUNDOS = 300;

/** Carga el paquete completo desde `questions_live` filtrando explícitamente `sealed=eq.false`. */
export async function cargarPaquete(cacheSegundos = 0): Promise<Paquete> {
  const filas: FilaClavePaquete[] = [];
  const PASO = 1000;
  for (let offset = 0; ; offset += PASO) {
    const lote = await rest<FilaClavePaquete[]>(
      `questions_live?select=id,clave,explanation_md,explanation_status,sealed&sealed=eq.false&order=id.asc&limit=${PASO}&offset=${offset}`,
      cacheSegundos,
    );
    filas.push(...lote);
    if (lote.length < PASO) break;
  }

  const [preguntas, taxonomia] = await Promise.all([
    armarPreguntas(filas.map((f) => f.id), cacheSegundos),
    rest<{ id: string; label: string }[]>(
      "taxonomy?select=id,label&level=in.(afirmacion,competencia)&order=id.asc",
      cacheSegundos,
    ),
  ]);

  return armarPaquete(preguntas, filas, taxonomia);
}

const versionEnTramo = cacheVersionPorTramo(
  () => cargarPaquete(CACHE_ESTADO_SEGUNDOS).then((p) => p.version),
  CACHE_ESTADO_SEGUNDOS,
);

/** Versión del paquete para `/api/estado`: usa `rest(..., 300)` y memoriza 5 minutos sin rearmar el paquete en cada llamada. */
export function versionPaqueteCacheada(): Promise<string> {
  return versionEnTramo(process.env.SUPABASE_URL ?? "default");
}
