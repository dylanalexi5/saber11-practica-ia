import { NextResponse } from "next/server";
import { modoMotor } from "@/lib/estadoDatos";
import { perfilActual } from "@/lib/perfil";
import { coincideEtag } from "@/lib/paqueteDatos";
import { cargarPaquete } from "@/lib/paqueteServidor";

/**
 * Entrega el paquete completo para practicar sin internet (preguntas y claves por separado).
 * Desactivada (404) mientras `MOTOR_LOCAL` no sea `1`. Lee solo ítems no sellados (`sealed=eq.false`).
 */
export async function GET(req: Request) {
  if (modoMotor() !== "local") {
    return NextResponse.json({ error: "desactivado" }, { status: 404 });
  }
  const perfil = await perfilActual();
  if (!perfil) return NextResponse.json({ error: "sin perfil" }, { status: 401 });

  const paquete = await cargarPaquete();
  const headers = {
    "Cache-Control": "private, no-cache",
    ETag: `"${paquete.version}"`,
  };

  if (coincideEtag(req.headers.get("if-none-match"), paquete.version)) {
    return new NextResponse(null, { status: 304, headers });
  }

  return NextResponse.json(paquete, { headers });
}
