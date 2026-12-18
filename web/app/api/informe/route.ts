import { NextResponse } from "next/server";
import { responder } from "@/lib/llm";
import { perfilActual } from "@/lib/perfil";
import { rest, restWrite } from "@/lib/supabase";
import { porcentaje } from "@/lib/srs";
import { calificar } from "@/lib/calificacion";

const UUID = /^[0-9a-f-]{36}$/;

type Resp = { question_id: string; selected: string | null; is_correct: boolean; seconds_taken: number | null };
type Preg = { id: string; prueba: string; source_ref: string; clave: string; taxonomy_ids: string[]; afirmacion_oficial: string | null };

const PRUEBA: Record<string, string> = {
  matematicas: "Matemáticas", lectura_critica: "Lectura Crítica", sociales: "Sociales y Ciudadanas",
  ciencias_naturales: "Ciencias Naturales", ingles: "Inglés",
};

const SISTEMA = `Eres un tutor que acompaña a una estudiante colombiana de 10.º u 11.º que se prepara
para el Saber 11. Acaba de terminar un simulacro y le vas a devolver un informe corto.

Reglas:
1. Los números te los damos calculados. No los recalcules ni los contradigas; úsalos tal cual.
2. Nada de frases motivacionales vacías ni de regaños. Habla de lo que hizo y de qué hacer ahora.
3. El Saber 11 mide competencias —leer con cuidado, razonar con lo dado, evaluar argumentos—, no
   memoria. Si falló por prisa o por lectura, dilo: se corrige distinto que un vacío de contenido.
   Si quedaron preguntas sin responder, habla del ritmo y de la gestión del tiempo: en este simulacro
   cuentan como no acertadas. No afirmes nada sobre cómo las puntúa el examen real.
   Ojo: las cinco pruebas son escritas y de selección múltiple. La de Inglés es de lectura y uso de
   la lengua: NO hay audio ni comprensión auditiva, así que nunca lo recomiendes.
4. Estructura exacta, en Markdown, máximo 200 palabras:
   **Cómo te fue** (2 líneas con las cifras), **Dónde se te fue el puntaje** (las pruebas o
   habilidades más flojas, con sus números), **Qué hacer esta semana** (2 o 3 acciones concretas y
   pequeñas, no "estudiar más").
5. Si el tiempo por pregunta en las falladas fue bastante mayor que en las acertadas, señálalo:
   suele indicar que dudó, no que no supiera.
6. No uses el signo de dólar.`;

/** Informe del simulacro: los números salen de la base, el modelo solo los redacta (docs/04). */
export async function POST(req: Request) {
  const perfil = await perfilActual();
  if (!perfil) return NextResponse.json({ error: "sin perfil" }, { status: 401 });
  const { session_id } = (await req.json().catch(() => ({}))) as { session_id?: string };
  if (!session_id || !UUID.test(session_id)) return NextResponse.json({ error: "sesión inválida" }, { status: 400 });

  const [sesion] = await rest<{ id: string; report_md: string | null; mode: string; question_ids: string[] }[]>(
    `sessions?select=id,report_md,mode,question_ids&id=eq.${session_id}&profile_id=eq.${perfil.id}`,
  );
  if (!sesion) return NextResponse.json({ error: "sesión no encontrada" }, { status: 404 });
  if (sesion.report_md) return NextResponse.json({ texto: sesion.report_md, cacheado: true });

  const respuestas = await rest<Resp[]>(
    `answers?select=question_id,selected,is_correct,seconds_taken&session_id=eq.${session_id}`,
  );
  if (!respuestas.length) {
    if (sesion.mode !== "simulacro") return NextResponse.json({ error: "sin respuestas" }, { status: 400 });
    return NextResponse.json({
      texto: "Se acabó el tiempo sin ninguna respuesta, así que no hay aciertos ni fallos que analizar. "
        + "Cuando quieras repetirlo, prueba con menos preguntas.",
    });
  }

  const ids = respuestas.map((r) => r.question_id);
  const preguntas = await rest<Preg[]>(
    `questions?select=id,prueba,source_ref,clave,taxonomy_ids,afirmacion_oficial&id=in.(${ids.join(",")})`,
  );
  const porId = new Map(preguntas.map((p) => [p.id, p]));

  // Los ejes se guardan por id (cn.a5); en el informe tienen que leerse como lo que evalúan.
  const idsEje = [...new Set(preguntas.flatMap((p) => p.taxonomy_ids ?? []))];
  const tax = idsEje.length
    ? await rest<{ id: string; label: string }[]>(`taxonomy?select=id,label&id=in.(${idsEje.join(",")})`)
    : [];
  const etiqueta = new Map(tax.map((t) => [t.id, t.label]));

  // Agregados por prueba y por habilidad: el LLM solo redacta lo que sale de aquí.
  const porPrueba = new Map<string, { total: number; aciertos: number }>();
  const porEje = new Map<string, { total: number; aciertos: number }>();
  let tOk = 0, nOk = 0, tMal = 0, nMal = 0;
  for (const r of respuestas) {
    const p = porId.get(r.question_id);
    if (!p) continue;
    const v = porPrueba.get(p.prueba) ?? { total: 0, aciertos: 0 };
    v.total++; if (r.is_correct) v.aciertos++;
    porPrueba.set(p.prueba, v);
    const eje = p.afirmacion_oficial ?? p.taxonomy_ids[0];
    if (eje) {
      const e = porEje.get(eje) ?? { total: 0, aciertos: 0 };
      e.total++; if (r.is_correct) e.aciertos++;
      porEje.set(eje, e);
    }
    if (r.seconds_taken != null) {
      if (r.is_correct) { tOk += r.seconds_taken; nOk++; } else { tMal += r.seconds_taken; nMal++; }
    }
  }

  const resultado = calificar(sesion.question_ids ?? [], respuestas, sesion.mode);
  const tabla = (m: Map<string, { total: number; aciertos: number }>, nombre: (k: string) => string) =>
    [...m.entries()]
      .sort((a, b) => porcentaje(a[1].aciertos, a[1].total) - porcentaje(b[1].aciertos, b[1].total))
      .map(([k, v]) => `- ${nombre(k)}: ${v.aciertos}/${v.total} (${porcentaje(v.aciertos, v.total)} %)`)
      .join("\n");

  const tiempos = nOk && nMal
    ? `Tiempo medio: ${Math.round(tOk / nOk)} s en las acertadas y ${Math.round(tMal / nMal)} s en las falladas.`
    : "Sin datos de tiempo suficientes.";

  const sinResp = resultado.sinResponder > 0 ? `\nSin responder: ${resultado.sinResponder}.` : "";
  const datos = `Resultado: ${resultado.score} de ${resultado.total} (${resultado.porcentaje} %).${sinResp}
${tiempos}

Por prueba (de peor a mejor):
${tabla(porPrueba, (k) => PRUEBA[k] ?? k) || "- (sin datos)"}

Por habilidad evaluada (de peor a mejor):
${tabla(porEje, (k) => etiqueta.get(k) ?? k) || "- (estas preguntas no tienen habilidad etiquetada)"}`;

  const texto = await responder(SISTEMA, datos);
  if (!texto) {
    return NextResponse.json({ error: "No se pudo generar el informe. Tus resultados sí quedaron guardados." }, { status: 503 });
  }
  try {
    await restWrite("sessions", [{ report_md: texto }], { metodo: "PATCH", filtro: `id=eq.${session_id}` });
  } catch (e) {
    console.error("no se pudo guardar el informe", e);
  }
  return NextResponse.json({ texto, cacheado: false });
}
