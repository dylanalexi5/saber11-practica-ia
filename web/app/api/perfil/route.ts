import { NextResponse } from "next/server";
import { crearOBuscarPerfil, perfilActual, recordarPerfil } from "@/lib/perfil";

export async function GET() {
  return NextResponse.json({ perfil: await perfilActual() });
}

export async function POST(req: Request) {
  const { nombre } = (await req.json().catch(() => ({}))) as { nombre?: string };
  if (!nombre || !nombre.trim()) return NextResponse.json({ error: "Falta el nombre" }, { status: 400 });
  const perfil = await crearOBuscarPerfil(nombre);
  await recordarPerfil(perfil.id);
  return NextResponse.json({ perfil });
}
