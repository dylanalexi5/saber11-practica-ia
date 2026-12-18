import { NextResponse } from "next/server";
import { modoMotor } from "@/lib/estadoDatos";
import { cargarEstadoPerfil } from "@/lib/estadoServidor";
import { versionPaqueteCacheada } from "@/lib/paqueteServidor";
import { perfilActual } from "@/lib/perfil";

/**
 * Estado propio del perfil y versión vigente del paquete sin internet.
 * `MOTOR_LOCAL` permanece apagada ("servidor") hasta activar la Fase 3.
 */
export async function GET() {
  const perfil = await perfilActual();
  if (!perfil) return NextResponse.json({ error: "sin perfil" }, { status: 401 });

  const motor = modoMotor();
  const [paqueteVersion, estado] = await Promise.all([
    motor === "local" ? versionPaqueteCacheada() : Promise.resolve(null),
    cargarEstadoPerfil(perfil),
  ]);

  return NextResponse.json(
    {
      v: 1,
      perfil: { id: perfil.id, name: perfil.name },
      motor,
      paquete_version: paqueteVersion,
      hora: new Date().toISOString(),
      hechas: estado.hechas,
      repaso: estado.repaso,
      progreso: estado.progreso,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
