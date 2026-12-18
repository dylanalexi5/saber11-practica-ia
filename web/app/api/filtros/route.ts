import { connection, NextResponse } from "next/server";
import { rest } from "@/lib/supabase";

// Opciones reales para armar un repaso: cuántas preguntas hay por prueba y qué ejes tienen.
// Se calcula sobre `questions_live`, así que nunca ofrece un filtro que no devuelva nada.
type Row = { prueba: string; taxonomy_ids: string[] | null };
type Tax = { id: string; label: string; prueba: string; level: string };

export async function GET() {
  // No lee cookies ni query, así que `cacheComponents` de Next 16 la prerenderizaría en el build,
  // donde no hay variables de entorno (y publicaría el contenido del banco sin passcode).
  await connection();
  const [qs, tax] = await Promise.all([
    rest<Row[]>("questions_live?select=prueba,taxonomy_ids", 300),
    rest<Tax[]>("taxonomy?select=id,label,prueba,level&level=in.(afirmacion,competencia)", 300),
  ]);
  const label = new Map(tax.map((t) => [t.id, t.label]));

  const porPrueba = new Map<string, { total: number; ejes: Map<string, number> }>();
  for (const q of qs) {
    const p = porPrueba.get(q.prueba) ?? { total: 0, ejes: new Map() };
    p.total++;
    for (const id of q.taxonomy_ids ?? []) p.ejes.set(id, (p.ejes.get(id) ?? 0) + 1);
    porPrueba.set(q.prueba, p);
  }

  return NextResponse.json({
    total: qs.length,
    pruebas: [...porPrueba.entries()].map(([id, v]) => ({
      id,
      total: v.total,
      ejes: [...v.ejes.entries()]
        .map(([eje, n]) => ({ id: eje, n, label: label.get(eje) ?? eje }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    })),
  });
}
