import { NextResponse } from "next/server";
import { perfilActual } from "@/lib/perfil";
import { rest, restWrite } from "@/lib/supabase";
import { esOpcionCorrecta } from "@/lib/clave";

const UUID = /^[0-9a-f-]{36}$/;

/**
 * Revela la clave solo al contestar (modo repaso) y deja constancia de la respuesta.
 * Ruta de estudiante ⇒ también lee de `questions_live`: nada sin clave verificada ni revisión.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    id?: string; selected?: string; session_id?: string; seconds?: number;
  };
  const { id, selected, session_id } = body;
  if (!id || !selected || !UUID.test(id) || !/^[A-H]$/.test(selected)) {
    return NextResponse.json({ error: "petición inválida" }, { status: 400 });
  }

  // H-2: session_id es obligatorio en el nuevo contrato
  if (!session_id || !UUID.test(session_id)) {
    return NextResponse.json({ error: "falta session_id" }, { status: 400 });
  }

  // Las tres lecturas viajan a la vez; se comprueban en orden antes de usar ninguna
  const [perfil, sesiones, preguntas] = await Promise.all([
    perfilActual(),
    rest<{ mode: string; question_ids: string[]; profile_id: string }[]>(
      `sessions?select=mode,question_ids,profile_id&id=eq.${session_id}`,
    ),
    rest<{
      clave: string;
      clave_status: string;
      explanation_md: string | null;
      explanation_status: string;
    }[]>(`questions_live?select=clave,clave_status,explanation_md,explanation_status&id=eq.${id}`),
  ]);

  // H-2: Sin perfil -> 401 para que la cola lo conserve y reintente tras login
  if (!perfil) {
    return NextResponse.json({ error: "no autenticado" }, { status: 401 });
  }

  // H-2 / H-6: Comprobar que la sesión existe y pertenece al perfil actual
  const s = sesiones.find((x) => x.profile_id === perfil.id);
  if (!s) {
    return NextResponse.json({ error: "sesión inválida o ajena" }, { status: 403 });
  }

  // Comprobar que la pregunta pertenezca a la sesión
  if (!Array.isArray(s.question_ids) || !s.question_ids.includes(id)) {
    return NextResponse.json({ error: "la pregunta no pertenece a esta sesión" }, { status: 400 });
  }

  const [q] = preguntas;
  if (!q) return NextResponse.json({ error: "pregunta no disponible" }, { status: 404 });
  const correct = esOpcionCorrecta(q.clave, selected);
  const simulacro = s.mode === "simulacro";

  const seconds = Number.isFinite(body.seconds) ? Math.min(Math.max(Math.round(body.seconds!), 0), 3600) : null;
  let persistida = false;
  try {
    await restWrite("answers", [{
      session_id, question_id: id, selected, is_correct: correct, seconds_taken: seconds,
    }], { onConflict: "session_id,question_id" });
    persistida = true;
  } catch (e) {
    console.error("no se pudo guardar la respuesta", e);
  }

  // En simulacro: si falla el guardado -> 503 sin revelar clave; si guarda -> 200 guardada y persistida
  if (simulacro) {
    if (!persistida) {
      return NextResponse.json({ error: "no se pudo guardar la respuesta del simulacro" }, { status: 503 });
    }
    return NextResponse.json({ guardada: true, persistida: true });
  }

  // En práctica: se responde con corrección y flag persistida (true/false).
  // I-1: explicación solo si está marcada como 'revisada'; si es 'draft', null para no mostrar texto sin aviso.
  const explanation = q.explanation_status === "revisada" ? q.explanation_md : null;

  return NextResponse.json({
    correct,
    clave: q.clave,
    clave_status: q.clave_status,
    explanation_md: explanation,
    persistida,
  });
}
