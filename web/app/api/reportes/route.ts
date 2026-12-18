import { NextResponse } from "next/server";
import { perfilActual } from "@/lib/perfil";
import { textoReporte } from "@/lib/reporte";
import { rest, restWrite } from "@/lib/supabase";

const UUID = /^[0-9a-f-]{36}$/;

/** La estudiante avisa de una pregunta mal transcrita. Queda en `question_reports` para revisarla. */
export async function POST(req: Request) {
  const perfil = await perfilActual();
  if (!perfil) return NextResponse.json({ error: "sin perfil" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as
    { question_id?: unknown; motivo?: unknown; detalle?: unknown } | null;
  const id = body?.question_id;
  const reason = textoReporte(body?.motivo, body?.detalle);
  if (typeof id !== "string" || !UUID.test(id) || !reason) {
    return NextResponse.json({ error: "reporte inválido" }, { status: 400 });
  }

  const [q] = await rest<{ id: string }[]>(`questions_live?select=id&id=eq.${id}`);
  if (!q) return NextResponse.json({ error: "pregunta no disponible" }, { status: 404 });

  // Reintentar el mismo aviso (doble toque, red inestable) no lo duplica.
  const previos = await rest<{ reason: string }[]>(
    `question_reports?select=reason&question_id=eq.${id}&profile_id=eq.${perfil.id}`,
  );
  if (!previos.some((p) => p.reason === reason)) {
    await restWrite("question_reports", [{ question_id: id, profile_id: perfil.id, reason }]);
  }
  return NextResponse.json({ ok: true });
}
