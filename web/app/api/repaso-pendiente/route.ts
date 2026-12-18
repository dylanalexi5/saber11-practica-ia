import { NextResponse } from "next/server";
import { perfilActual } from "@/lib/perfil";
import { armarPreguntas } from "@/lib/preguntas";
import { rest } from "@/lib/supabase";

type Cola = { question_id: string; box: number };
/**
 * Las preguntas que ya tocan repasar según el espaciado (las que falló vuelven antes).
 * Como el resto de rutas de estudiante, lee de `questions_live` y no devuelve la clave.
 */
export async function GET(req: Request) {
  const perfil = await perfilActual();
  if (!perfil) return NextResponse.json({ error: "sin perfil" }, { status: 401 });
  const n = Math.min(Math.max(Number(new URL(req.url).searchParams.get("n")) || 10, 1), 50);

  // M-6: Pedir margen antes de filtrar contra questions_live (evita que preguntas retiradas acorten el lote)
  const margen = Math.min(n * 2, 100);
  const cola = await rest<Cola[]>(
    `review_queue?select=question_id,box&profile_id=eq.${perfil.id}&due_at=lte.${new Date().toISOString()}` +
      `&order=box.asc,due_at.asc&limit=${margen}`,
  );
  if (!cola.length) return NextResponse.json({ disponibles: 0, questions: [] });

  // M-6: en el orden de prioridad de la cola (caja menor y más vencida primero)
  const questions = (await armarPreguntas(cola.map((c) => c.question_id))).slice(0, n);
  return NextResponse.json({ disponibles: questions.length, questions });
}
