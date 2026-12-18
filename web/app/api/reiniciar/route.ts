import { NextResponse } from "next/server";
import { perfilActual, recordarPerfil, reiniciarPerfil } from "@/lib/perfil";

/**
 * Empezar de cero sin borrar nada: el perfil actual queda archivado con todo lo suyo y se abre otro
 * vacío con el mismo nombre. Deshacerlo es renombrar dos filas (docs/11 §4).
 */
export async function POST(req: Request) {
  const perfil = await perfilActual();
  if (!perfil) return NextResponse.json({ error: "sin perfil" }, { status: 401 });
  const { confirmar } = (await req.json().catch(() => ({}))) as { confirmar?: unknown };
  if (confirmar !== true) return NextResponse.json({ error: "falta confirmar" }, { status: 400 });
  try {
    const nuevo = await reiniciarPerfil(perfil);
    await recordarPerfil(nuevo.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("no se pudo reiniciar", e);
    return NextResponse.json({ error: "No se pudo reiniciar. Tu progreso sigue igual." }, { status: 503 });
  }
}
