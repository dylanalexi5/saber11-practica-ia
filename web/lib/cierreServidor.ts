import "server-only";
import { cerrarSesion, type ResultadoCerrarSesion } from "@/lib/cierre";
import { rest, restWrite } from "@/lib/supabase";

export function cerrarSesionServidor(
  perfilId: string,
  sessionId: string,
  opciones: { terminadaEl?: string; recalcularPorOrden?: boolean } = {},
): Promise<ResultadoCerrarSesion> {
  return cerrarSesion({ rest, restWrite }, perfilId, sessionId, opciones);
}
