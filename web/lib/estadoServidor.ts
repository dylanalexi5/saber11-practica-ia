import "server-only";
import {
  construirResumenEstado,
  type FilaRepasoEstado,
  type FilaSesionProgreso,
} from "@/lib/estadoDatos";
import type { Perfil } from "@/lib/perfil";
import { rest } from "@/lib/supabase";

/** Carga sesiones con respuestas y la cola de repaso de un perfil para /api/progreso y /api/estado. */
export async function cargarEstadoPerfil(perfil: Perfil) {
  const [sesiones, repaso] = await Promise.all([
    rest<FilaSesionProgreso[]>(
      `sessions?select=id,started_at,finished_at,answers(is_correct,question_id,answered_at,questions(prueba))` +
        `&profile_id=eq.${perfil.id}&order=started_at.desc`,
    ),
    rest<FilaRepasoEstado[]>(
      `review_queue?select=question_id,box,due_at&profile_id=eq.${perfil.id}`,
    ),
  ]);
  const resumen = construirResumenEstado(perfil, sesiones, repaso);
  return { ...resumen, repaso };
}
