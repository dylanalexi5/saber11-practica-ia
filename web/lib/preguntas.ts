import "server-only";
import { DESDE_NUNCA } from "@/lib/srs";
import { rest, STORAGE_BASE } from "@/lib/supabase";

// Cómo se leen las preguntas para la estudiante. Siempre de `questions_live` y NUNCA con la clave.

type Row = {
  id: string; source_ref: string; page: number; prueba: string; group_id: string | null; stem_md: string;
  figure_paths: string[]; options: { key: string; text_md: string; image: string | null }[];
  original_crop: string | null; attribution: string; taxonomy_ids: string[]; type: string;
};
type Group = { id: string; prompt_md: string | null; figure_paths: string[] };

const PRUEBAS = ["matematicas", "lectura_critica", "sociales", "ciencias_naturales", "ingles"];
const COLS = "id,source_ref,page,prueba,type,group_id,stem_md,figure_paths,options,original_crop,attribution,taxonomy_ids";

/** Ids que cumplen el filtro: livianos e iguales para todos, por eso van en caché. */
export function idsVivas(prueba: string | null, eje: string | null): Promise<{ id: string }[]> {
  const filtros: string[] = [];
  if (prueba && PRUEBAS.includes(prueba)) filtros.push(`&prueba=eq.${prueba}`);
  if (eje && /^[a-z]{2,3}\.[a-z]\d{1,2}$/.test(eje)) filtros.push(`&taxonomy_ids=cs.{${eje}}`);
  return rest<{ id: string }[]>(`questions_live?select=id&sealed=eq.false${filtros.join("")}`, 300);
}

/** Contenido de esas preguntas, en ese orden; sin caché por defecto (`cacheSegundos = 0`). */
export async function armarPreguntas(ids: string[], cacheSegundos = 0) {
  if (!ids.length) return [];
  const LOTE = 80;
  const lotesIds: string[][] = [];
  for (let i = 0; i < ids.length; i += LOTE) lotesIds.push(ids.slice(i, i + LOTE));
  const rows = (
    await Promise.all(
      lotesIds.map((l) => rest<Row[]>(`questions_live?select=${COLS}&sealed=eq.false&id=in.(${l.join(",")})`, cacheSegundos)),
    )
  ).flat();
  const gids = [...new Set(rows.map((q) => q.group_id).filter((x): x is string => Boolean(x)))];
  const lotesGids: string[][] = [];
  for (let i = 0; i < gids.length; i += LOTE) lotesGids.push(gids.slice(i, i + LOTE));
  const groups = gids.length
    ? (
      await Promise.all(
        lotesGids.map((l) => rest<Group[]>(`question_groups?select=id,prompt_md,figure_paths&id=in.(${l.join(",")})`, cacheSegundos)),
      )
    ).flat()
    : [];
  const gmap = new Map(groups.map((g) => [g.id, g]));
  const porId = new Map(rows.map((r) => [r.id, r]));
  const url = (p: string | null) => (p ? STORAGE_BASE + p : null);
  return ids.flatMap((id) => {
    const q = porId.get(id);
    if (!q) return [];
    const g = q.group_id ? gmap.get(q.group_id) : undefined;
    return [{
      ...q,
      group_md: g?.prompt_md ?? null,
      group_figure_urls: (g?.figure_paths ?? []).map((p) => url(p)),
      figure_urls: q.figure_paths.map((p) => url(p)),
      original_url: url(q.original_crop),
      options: q.options.map((o) => ({ ...o, image: url(o.image) })),
    }];
  });
}

/** Lo que este perfil ya hizo: cuándo respondió cada pregunta por última vez y cuáles pidió no ver más. */
export async function yaHechas(perfilId: string): Promise<{ respondidas: Map<string, number>; quitadas: Set<string> }> {
  const [previas, fuera] = await Promise.all([
    // ponytail: las últimas 1000 (tope de PostgREST); las más viejas vuelven a contar como no vistas
    rest<{ question_id: string; answered_at: string }[]>(
      `answers?select=question_id,answered_at,sessions!inner(profile_id)&sessions.profile_id=eq.${perfilId}&order=answered_at.desc&limit=1000`,
    ),
    rest<{ question_id: string }[]>(`review_queue?select=question_id&profile_id=eq.${perfilId}&due_at=gte.${DESDE_NUNCA}`),
  ]);
  const respondidas = new Map<string, number>();
  for (const a of previas) if (!respondidas.has(a.question_id)) respondidas.set(a.question_id, Date.parse(a.answered_at));
  return { respondidas, quitadas: new Set(fuera.map((f) => f.question_id)) };
}

/** Pone en cada pregunta cuándo la hizo, para avisarle. */
export function conFecha<T extends { id: string }>(qs: T[], respondidas: Map<string, number>) {
  return qs.map((q) => {
    const t = respondidas.get(q.id);
    return { ...q, hecha_el: t ? new Date(t).toISOString() : null };
  });
}
