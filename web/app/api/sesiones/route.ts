import { NextResponse } from "next/server";
import { cerrarSesionServidor } from "@/lib/cierreServidor";
import { perfilActual } from "@/lib/perfil";
import { restWrite } from "@/lib/supabase";
import { SEGUNDOS_POR_ITEM } from "@/lib/calificacion";

const UUID = /^[0-9a-f-]{36}$/;
type Sesion = { id: string };

/**
 * Abre una sesión, para poder reanudarla y guardar el progreso.
 * En `simulacro` se fija además un tiempo límite y la clave no se revela hasta cerrarla.
 */
export async function POST(req: Request) {
  const perfil = await perfilActual();
  if (!perfil) return NextResponse.json({ error: "sin perfil" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as {
    question_ids?: string[]; filters?: unknown; mode?: string;
  };
  const ids = (body.question_ids ?? []).filter((x) => typeof x === "string" && UUID.test(x));
  if (!ids.length) return NextResponse.json({ error: "sin preguntas" }, { status: 400 });
  const mode = body.mode === "simulacro" ? "simulacro" : "practica";

  const [sesion] = await restWrite<Sesion[]>("sessions", [{
    profile_id: perfil.id,
    mode,
    filters: body.filters ?? {},
    question_ids: ids,
    time_limit_s: mode === "simulacro" ? ids.length * SEGUNDOS_POR_ITEM : null,
  }]);
  return NextResponse.json({
    session_id: sesion.id,
    time_limit_s: mode === "simulacro" ? ids.length * SEGUNDOS_POR_ITEM : null,
  });
}

/** Cierra la sesión: guarda el puntaje y programa el repaso espaciado de cada pregunta. Idempotente (docs/09 §H-6). */
export async function PATCH(req: Request) {
  const perfil = await perfilActual();
  if (!perfil) return NextResponse.json({ error: "sin perfil" }, { status: 401 });
  const { session_id } = (await req.json().catch(() => ({}))) as { session_id?: string };
  if (!session_id || !UUID.test(session_id)) return NextResponse.json({ error: "sesión inválida" }, { status: 400 });

  const resultado = await cerrarSesionServidor(perfil.id, session_id);
  if (resultado.estado !== "ok") {
    return NextResponse.json({ error: "sesión no encontrada" }, { status: 404 });
  }
  return NextResponse.json(resultado.cierre);
}
