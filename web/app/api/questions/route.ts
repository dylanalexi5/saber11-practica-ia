import { NextResponse } from "next/server";
import { elegir } from "@/lib/frescura";
import { perfilActual } from "@/lib/perfil";
import { armarPreguntas, conFecha, idsVivas, yaHechas } from "@/lib/preguntas";

const MAX = 50;

// Solo lee `questions_live` (clave verificada + revisión) y NUNCA devuelve la clave.
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const n = Math.min(Math.max(Number(sp.get("n")) || 10, 1), MAX);

  const deElla = async () => {
    const perfil = await perfilActual();
    return perfil ? yaHechas(perfil.id) : { respondidas: new Map<string, number>(), quitadas: new Set<string>() };
  };
  const [todas, { respondidas, quitadas }] = await Promise.all([idsVivas(sp.get("prueba"), sp.get("eje")), deElla()]);

  // Primero lo que nunca ha visto; luego lo más viejo; lo de las últimas 48 horas, solo si no alcanza.
  // ponytail: se elige en memoria; son cientos de filas, no millones. Selección ponderada en Fase 3.
  const ids = todas.filter((q) => !quitadas.has(q.id));
  const { elegidas, repetidas } = elegir(ids, respondidas, n);
  return NextResponse.json({
    disponibles: ids.length,
    repetidas,
    questions: conFecha(await armarPreguntas(elegidas.map((e) => e.id)), respondidas),
  });
}
