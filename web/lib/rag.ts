import "server-only";
import { rest, rpc } from "@/lib/supabase";

/**
 * Corpus de apoyo del tutor (docs/04). Son textos oficiales del ICFES —competencias, afirmaciones
 * y el apartado "qué evalúa la prueba" de cada cuadernillo— cargados por `scripts/06_chunks.py`.
 *
 * Dos caminos, y cada uno existe por un motivo distinto:
 * - `porTaxonomia` cuando ya sabemos de qué pregunta se habla: la competencia se busca por su id,
 *   que es exacto, instantáneo y no gasta cuota.
 * - `buscar` cuando ella escribe una duda suelta ("explícame razón y proporción"), que no tiene id
 *   con el que buscar. Solo ahí se paga un embedding.
 *
 * Si algo falla, se devuelve vacío: el tutor sabe responder sin corpus, así que un fallo del RAG
 * nunca puede dejarla sin explicación.
 */
export type Chunk = { ref_id: string | null; content: string; similarity?: number };

const DIM = 768; // fijado por la migración 003
const TIMEOUT_MS = 6_000;
// Medido sobre este corpus con gemini-embedding-001 (768 dim, normalizado): "qué tipos de texto
// salen en lectura crítica" → 0.80; "¿qué significa argumentar en matemáticas?" → mat.c3 0.74;
// "cómo identifico la intención del autor" → 0.71; "qué nivel de inglés piden" → 0.70; "qué es el
// método científico" → 0.65; "¿cuál es la capital de Francia?" → 0.46.
// "¿qué es razón y proporción?" se queda en 0.58 y por tanto no devuelve nada, que es lo correcto:
// los documentos del Icfes dicen qué evalúa la prueba, no enseñan los temas. El 0.75 que trae la
// migración por defecto dejaba fuera hasta los aciertos buenos.
const UMBRAL = 0.6;
const K = 3;

/** Embedding de la consulta, normalizado L2 como los del corpus (por debajo de 3072 no lo viene). */
async function embeber(texto: string): Promise<number[]> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY no configurada");
  const modelo = process.env.EMBED_MODEL || "gemini-embedding-001";
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:embedContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        model: `models/${modelo}`,
        content: { parts: [{ text: texto }] },
        taskType: "RETRIEVAL_QUERY",
        outputDimensionality: DIM,
      }),
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error(`embedContent respondió ${r.status}`);
    const d = (await r.json()) as { embedding?: { values?: number[] } };
    const v = d.embedding?.values;
    if (!v?.length) throw new Error("embedContent no devolvió vector");
    const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
    return v.map((x) => x / n);
  } finally {
    clearTimeout(t);
  }
}

/** Chunks de la competencia o afirmación que evalúa la pregunta. Sin embeddings: búsqueda por id. */
export async function porTaxonomia(ids: string[], prueba: string): Promise<Chunk[]> {
  if (!ids.length) return [];
  // `ov` = los arrays se solapan: la pregunta trae la afirmación (cn.a5) y el chunk lista también
  // la competencia a la que pertenece.
  const lista = ids.filter((id) => /^[a-z]{2,3}\.[a-z]\d{1,2}$/.test(id)).join(",");
  if (!lista) return [];
  try {
    return await rest<Chunk[]>(
      `chunks?select=ref_id,content&kind=eq.taxonomia&prueba=eq.${prueba}&taxonomy_ids=ov.{${lista}}`,
    );
  } catch {
    return [];
  }
}

/** Búsqueda semántica para una duda escrita a mano. Vacío si el embedding o la consulta fallan. */
export async function buscar(consulta: string, prueba?: string): Promise<Chunk[]> {
  try {
    const embedding = await embeber(consulta);
    return await rpc<Chunk[]>("match_chunks", {
      query_embedding: embedding,
      match_count: K,
      match_threshold: UMBRAL,
      filter_prueba: prueba ?? null,
    });
  } catch {
    return [];
  }
}

/** Bloque para el prompt. Vacío si no hubo nada que citar, para no meter ruido. */
export function comoContexto(chunks: Chunk[]): string {
  if (!chunks.length) return "";
  const cuerpo = chunks.map((c) => c.content).join("\n\n---\n\n");
  return `\n\nMaterial oficial del Icfes sobre lo que evalúa esta prueba (úsalo si ayuda a explicar;
no lo copies entero ni lo cites como si fuera parte del enunciado):\n${cuerpo}`;
}
