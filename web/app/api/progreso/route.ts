import { NextResponse } from "next/server";
import { perfilActual } from "@/lib/perfil";
import { cargarEstadoPerfil } from "@/lib/estadoServidor";

/**
 * Resumen de lo practicado: sesiones recientes, aciertos por prueba y qué toca repasar hoy.
 * Reutiliza el mismo cálculo compartido con `/api/estado`.
 */
export async function GET() {
  const perfil = await perfilActual();
  if (!perfil) return NextResponse.json({ error: "sin perfil" }, { status: 401 });

  const { progreso } = await cargarEstadoPerfil(perfil);
  return NextResponse.json(progreso);
}
