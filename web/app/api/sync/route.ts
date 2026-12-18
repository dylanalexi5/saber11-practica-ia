import { NextResponse } from "next/server";
import { perfilActual } from "@/lib/perfil";
import { MAX_BYTES_SYNC, procesarSync, validarCuerpoSync } from "@/lib/syncServidor";
import { rest, restWrite } from "@/lib/supabase";

/**
 * Sincroniza un lote idempotente (máx. 50 operaciones y 200 KB) enviado desde el teléfono.
 * Aplica las reglas estrictas del motor y recalcula siempre la corrección en el servidor.
 */
export async function POST(req: Request) {
  const perfil = await perfilActual();
  if (!perfil) return NextResponse.json({ error: "sin perfil" }, { status: 401 });

  const cl = Number(req.headers.get("content-length"));
  if (Number.isFinite(cl) && cl > MAX_BYTES_SYNC) {
    return NextResponse.json({ error: "lote demasiado grande" }, { status: 413 });
  }

  const raw = await req.text().catch(() => null);
  if (raw === null) return NextResponse.json({ error: "petición inválida" }, { status: 400 });
  if (Buffer.byteLength(raw, "utf8") > MAX_BYTES_SYNC) {
    return NextResponse.json({ error: "lote demasiado grande" }, { status: 413 });
  }

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "json inválido" }, { status: 400 });
  }

  const validado = validarCuerpoSync(json);
  if (!validado.ok) {
    return NextResponse.json({ error: validado.error }, { status: validado.status });
  }

  const respuesta = await procesarSync({ rest, restWrite }, perfil.id, validado);
  return NextResponse.json(respuesta);
}
