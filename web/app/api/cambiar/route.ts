import { NextResponse } from "next/server";
import { elegir } from "@/lib/frescura";
import { perfilActual } from "@/lib/perfil";
import { armarPreguntas, conFecha, idsVivas, yaHechas } from "@/lib/preguntas";
import { NUNCA } from "@/lib/srs";
import { rest, restWrite } from "@/lib/supabase";

const UUID = /^[0-9a-f-]{36}$/;
type Sesion = {
  mode: string; finished_at: string | null; question_ids: string[];
  filters: { prueba?: string | null; eje?: string | null; modo?: string } | null;
};

/**
 * Cambia una pregunta sin responder por otra de la misma prueba (o la saca, si no hay otra).
 * `marca`: «guardar» la deja lista en su repaso; «quitar» hace que no le vuelva a salir.
 * En simulacro no: ahí se responde lo que toca, como en el examen.
 */
export async function POST(req: Request) {
  const perfil = await perfilActual();
  if (!perfil) return NextResponse.json({ error: "sin perfil" }, { status: 401 });
  const b = (await req.json().catch(() => ({}))) as { session_id?: unknown; question_id?: unknown; marca?: unknown };
  const { session_id, question_id, marca } = b;
  if (typeof session_id !== "string" || typeof question_id !== "string" || !UUID.test(session_id) || !UUID.test(question_id)
    || !(marca === undefined || marca === "guardar" || marca === "quitar")) {
    return NextResponse.json({ error: "petición inválida" }, { status: 400 });
  }

  const [sesiones, hecha, [actual], mias] = await Promise.all([
    rest<Sesion[]>(`sessions?select=mode,finished_at,question_ids,filters&id=eq.${session_id}&profile_id=eq.${perfil.id}`),
    rest<{ id: string }[]>(`answers?select=id&session_id=eq.${session_id}&question_id=eq.${question_id}`),
    rest<{ prueba: string }[]>(`questions_live?select=prueba&id=eq.${question_id}`),
    yaHechas(perfil.id),
  ]);
  const s = sesiones[0];
  if (!s) return NextResponse.json({ error: "sesión inválida o ajena" }, { status: 403 });
  if (!s.question_ids.includes(question_id)) return NextResponse.json({ error: "la pregunta no es de esta sesión" }, { status: 400 });
  if (s.mode === "simulacro" || s.finished_at || hecha.length) {
    return NextResponse.json({ error: "esta pregunta ya no se puede cambiar" }, { status: 409 });
  }

  // El repaso es de las que le costaron: ahí se saca y ya, no se mete una cualquiera
  const repaso = s.filters?.modo === "pendientes";
  let nueva: string | null = null;
  if (!repaso) {
    const pool = (await idsVivas(s.filters?.prueba ?? actual?.prueba ?? null, s.filters?.eje ?? null))
      .filter((q) => !s.question_ids.includes(q.id) && !mias.quitadas.has(q.id));
    nueva = elegir(pool, mias.respondidas, 1).elegidas[0]?.id ?? null;
  }
  const [question] = nueva ? conFecha(await armarPreguntas([nueva]), mias.respondidas) : [];

  // La marca va primero: si falla, no cambia nada
  if (marca) {
    await restWrite("review_queue", [{
      profile_id: perfil.id, question_id, box: 1, due_at: marca === "quitar" ? NUNCA : new Date().toISOString(),
    }], { onConflict: "profile_id,question_id" });
  }
  // ponytail: dos cambios a la vez en la misma sesión se pisarían; la pantalla no deja hacerlos
  const ids = s.question_ids.flatMap((id) => (id !== question_id ? [id] : question ? [question.id] : []));
  await restWrite("sessions", [{ question_ids: ids }], { metodo: "PATCH", filtro: `id=eq.${session_id}&profile_id=eq.${perfil.id}` });
  return NextResponse.json({ question: question ?? null });
}

/** Deshace los «quitar»: vuelven a salir, como si tocaran dentro de un mes. */
export async function DELETE() {
  const perfil = await perfilActual();
  if (!perfil) return NextResponse.json({ error: "sin perfil" }, { status: 401 });
  const en30 = new Date(Date.now() + 30 * 86_400_000).toISOString();
  await restWrite("review_queue", [{ box: 5, due_at: en30 }], { metodo: "PATCH", filtro: `profile_id=eq.${perfil.id}&due_at=eq.${NUNCA}` });
  return NextResponse.json({ ok: true });
}
