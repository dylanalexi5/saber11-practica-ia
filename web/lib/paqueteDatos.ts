// Construcción pura del paquete sin internet y comprobación de ETag.
// Sin dependencias de Next ni Supabase para probarla directo con `node --test`.

import { createHash } from "node:crypto";

export type OpcionPaquete = { key: string; text_md: string; image: string | null };

export type PreguntaPaquete = {
  id: string;
  source_ref: string;
  page: number;
  prueba: string;
  type: string;
  group_id?: string | null;
  stem_md: string;
  figure_paths: string[];
  options: OpcionPaquete[];
  original_crop: string | null;
  attribution: string;
  taxonomy_ids?: string[];
  group_md: string | null;
  group_figure_urls: (string | null)[];
  figure_urls: (string | null)[];
  original_url: string | null;
};

export type FilaClavePaquete = {
  id: string;
  clave: string;
  explanation_md: string | null;
  explanation_status: string;
  sealed?: boolean;
};

export type ClavePaquete = {
  clave: string;
  explicacion: string | null;
};

export type Paquete = {
  v: 1;
  version: string;
  generado_el: string;
  preguntas: PreguntaPaquete[];
  claves: Record<string, ClavePaquete>;
  ejes: Record<string, string>;
  figuras: string[];
  originales: string[];
};

/**
 * Quita cualquier ítem marcado `sealed`, limpia campos privados de `preguntas` y calcula una
 * versión determinista (SHA-256 del contenido, sin `generado_el`) para ETag / 304.
 */
export function armarPaquete(
  preguntasBrutas: (PreguntaPaquete & { clave?: unknown; sealed?: boolean })[],
  filasClave: FilaClavePaquete[],
  taxonomia: { id: string; label: string }[],
  generadoEl = new Date().toISOString(),
): Paquete {
  const clavePorId = new Map<string, FilaClavePaquete>();
  for (const f of filasClave) {
    if (f.sealed === true || !f.clave) continue;
    clavePorId.set(f.id, f);
  }

  const preguntas: PreguntaPaquete[] = [];
  for (const p of [...preguntasBrutas].sort((a, b) => a.id.localeCompare(b.id))) {
    if (p.sealed === true || !clavePorId.has(p.id)) continue;
    const copia: PreguntaPaquete & { clave?: unknown; sealed?: unknown } = { ...p };
    delete copia.clave;
    delete copia.sealed;
    preguntas.push(copia);
  }

  const claves: Record<string, ClavePaquete> = {};
  for (const p of preguntas) {
    const f = clavePorId.get(p.id)!;
    claves[p.id] = {
      clave: f.clave,
      explicacion: f.explanation_status === "revisada" ? f.explanation_md : null,
    };
  }

  const ejes: Record<string, string> = {};
  for (const t of [...taxonomia].sort((a, b) => a.id.localeCompare(b.id))) {
    ejes[t.id] = t.label;
  }

  const setFiguras = new Set<string>();
  const setOriginales = new Set<string>();
  for (const p of preguntas) {
    for (const u of [...p.group_figure_urls, ...p.figure_urls, ...p.options.map((o) => o.image)]) {
      if (u) setFiguras.add(u);
    }
    if (p.original_url) setOriginales.add(p.original_url);
  }
  const figuras = [...setFiguras].sort();
  const originales = [...setOriginales].sort();

  const contenido = { v: 1 as const, preguntas, claves, ejes, figuras, originales };
  const version = createHash("sha256").update(JSON.stringify(contenido)).digest("hex");

  return {
    v: 1,
    version,
    generado_el: generadoEl,
    preguntas,
    claves,
    ejes,
    figuras,
    originales,
  };
}

/** Comprueba si el encabezado `If-None-Match` coincide con la versión actual del paquete. */
export function coincideEtag(ifNoneMatch: string | null, version: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch
    .split(",")
    .some((tag) => tag.trim().replace(/^W\//, "").replace(/^"|"$/g, "") === version);
}

/**
 * Memoriza un valor en el servidor por tramos fijos de `ttlSegundos`
 * (mismo tramo `Math.floor(ahora / (ttl * 1000))` que `rest(..., 300)`), coalescando llamadas concurrentes.
 */
export function cacheVersionPorTramo(
  cargar: () => Promise<string>,
  ttlSegundos = 300,
  ahora: () => number = () => Date.now(),
): (clave?: string) => Promise<string> {
  const entradas = new Map<string, { tramo: number; promesa: Promise<string> }>();
  return (clave = "default") => {
    const tramo = Math.floor(ahora() / (ttlSegundos * 1000));
    const actual = entradas.get(clave);
    if (actual && actual.tramo === tramo) return actual.promesa;
    const promesa = cargar().catch((err) => {
      const vigente = entradas.get(clave);
      if (vigente?.promesa === promesa) entradas.delete(clave);
      throw err;
    });
    entradas.set(clave, { tramo, promesa });
    return promesa;
  };
}
