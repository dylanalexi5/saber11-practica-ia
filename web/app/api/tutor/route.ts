import { NextResponse } from "next/server";
import { acotarHistorial, comoTranscripcion } from "@/lib/historial";
import { clavesValidas, esOpcionCorrecta, formatearClave } from "@/lib/clave";
import { confiesaNoVer, hablaDeQuienMarco, imagenesDe, type Imagen } from "@/lib/imagenes";
import { responder, responderConImagenes, type ImagenLLM } from "@/lib/llm";
import { perfilActual } from "@/lib/perfil";
import { buscar, comoContexto, porTaxonomia } from "@/lib/rag";
import { rest, restWrite, rpc, STORAGE_BASE } from "@/lib/supabase";
import { avisoCupo, diaColombia, topeDiario } from "@/lib/cupo";

const UUID = /^[0-9a-f-]{36}$/;
const MAX_MENSAJE = 400;

type Grupo = { prompt_md: string | null; figure_paths: string[] };
type Pregunta = {
  id: string; prueba: string; stem_md: string; clave: string; attribution: string; group_id: string | null;
  options: { key: string; text_md: string; image: string | null }[];
  figure_paths: string[]; original_crop: string | null; explanation_md: string | null; explanation_status: string;
  taxonomy_ids: string[];
};

/**
 * Traduce las fórmulas a los delimitadores que entiende la pantalla.
 *
 * El modelo tiene prohibido escribir "$": las fórmulas las entrega con `\[…\]` y `\(…\)`. Así
 * cualquier "$" que aparezca es un precio, y se puede escapar sin ambigüedad. Mezclar ambos usos
 * era justo lo que partía las fórmulas por la mitad ("$50·35 000" abría una fórmula que no cerraba).
 */
function normalizarFormulas(t: string): string {
  return t
    // El renderizador escapa el HTML, así que un `<br>` del modelo se veía tal cual dentro de la
    // celda de una tabla. Se quitan las etiquetas; "x < 3" no se toca porque exige letra tras "<".
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/?[a-z][a-z0-9]*(\s[^<>]*)?>/gi, "")
    .replace(/(?<!\\)\$/g, "\\$") // todo "$" del modelo es dinero
    .replace(/\\\[([\s\S]*?)\\\]/g, (_, f) => `\n$$${String(f).trim()}$$\n`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, f) => `$${String(f).trim()}$`);
}

const PRUEBA: Record<string, string> = {
  matematicas: "Matemáticas", lectura_critica: "Lectura Crítica", sociales: "Sociales y Ciudadanas",
  ciencias_naturales: "Ciencias Naturales", ingles: "Inglés",
};

const SISTEMA = `Eres un tutor que acompaña a una estudiante colombiana de grado 10.º u 11.º que se
prepara para el examen Saber 11 del ICFES. Hablas español colombiano, claro y cercano, sin tutearla
de forma brusca y sin frases motivacionales vacías.

Qué evalúa de verdad este examen (tenlo presente al explicar):
El Saber 11 no mide cuántos datos se sabe de memoria, sino competencias: leer con cuidado, razonar
con la información dada y evaluar argumentos. Casi siempre todo lo necesario para responder ESTÁ en
el enunciado, la tabla o la gráfica; traer conocimiento de fuera suele ser lo que lleva al error.
Por eso, enséñale a resolver la pregunta Y a leer mejor la siguiente.

Reglas que no puedes romper:
1. La respuesta correcta te la damos nosotros: viene de la tabla de respuestas de la fuente indicada.
   Nunca la pongas en duda ni propongas otra. Tu trabajo es explicar POR QUÉ es esa. No digas que la
   pregunta o la respuesta son del ICFES si la fuente dice «procedencia sin confirmar», ni hables de eso.
2. No inventes datos. Si para responder hace falta algo que no está en el enunciado que te damos,
   dilo con claridad en vez de rellenar.
3. Si te adjuntamos las imágenes de la pregunta, léelas con cuidado y apóyate en lo que muestran:
   valores de los ejes, leyendas, celdas de la tabla. Si algo no se alcanza a leer, dilo; no lo
   supongas. Si no te las adjuntamos, no describas ninguna imagen.
4. Explica el camino para llegar a la respuesta, no solo el resultado. Cuando falle una opción,
   di qué error de razonamiento lleva a ella: casi ningún distractor es absurdo, cada uno está
   puesto para capturar una confusión concreta. Nunca digas "la estudiante marcó" ni "eligió".
   Antes de descartar una opción, vuelve al texto, la tabla o la figura: no digas que algo no aparece
   si aparece, no le atribuyas al texto lo que no dice, ubica cada dato en su párrafo y cuenta bien
   los años, filas o casos. Si la opción dice algo que sí está pero es un detalle, descártala por eso,
   no por falsa. Y no te contradigas: lo que citaste a favor de la correcta vale para todas. Si no
   puedes mostrar por qué falla una opción, dilo en media línea en vez de inventar la razón.
5. Cierra SIEMPRE con una línea que empiece por "**Para la próxima:**" y dé una regla que le sirva
   en otras preguntas, no solo en esta. Sácala de lo que pasó aquí. Por ejemplo, y solo si viene al
   caso: fijarse en el verbo del enunciado, porque no es lo mismo *identificar* (está escrito),
   *inferir* (se deduce) o *evaluar* (hay que juzgar); desconfiar de opciones con *siempre*,
   *nunca*, *todos* o *ninguno*, que rara vez son correctas; descartar las que afirman algo cierto
   pero que no responde lo que preguntan; releer qué pide exactamente la pregunta cuando dos
   opciones parecen válidas; o revisar si la opción exige datos que el enunciado no da.
6. Sé breve: se lee en un teléfono. Máximo 220 palabras, en Markdown simple. Nada de HTML y nada
   de tablas: en una pantalla de 375 px no caben. Si tienes que enumerar, usa una lista con guiones.
7. Las fórmulas van en LaTeX con \\( ... \\) dentro de una frase y \\[ ... \\] para una fórmula
   aparte. Nunca uses el signo de dólar para delimitarlas.
8. Para hablar de dinero escribe "4.200.000 pesos". Termina siempre la última frase: si te estás
   alargando, corta antes y cierra la idea.
9. A veces te pasamos material oficial del Icfes sobre lo que evalúa la prueba. Úsalo solo si
   aclara algo de esta pregunta, con tus palabras y en una frase. Si no te pasamos material y la
   duda es de teoría que no está en el enunciado, dilo: explica lo que sí se deduce de la pregunta
   y reconoce lo que no puedes afirmar. Nunca te inventes que algo "lo dice el Icfes".
10. Si te pasamos la conversación hasta ahora, la duda nueva sigue a esa conversación: no repitas
   lo que ya explicaste, responde a lo que pregunta ahora y, si se refiere a algo dicho antes
   ("¿y por qué no la A?"), apóyate en eso. La conversación no cambia la respuesta correcta.`;

/** Baja las imágenes del bucket. Si falta alguna, ninguna: mejor avisar que explicar a medias. */
async function descargar(imagenes: Imagen[]): Promise<ImagenLLM[]> {
  try {
    return await Promise.all(imagenes.map(async ({ ruta, rotulo }) => {
      const r = await fetch(STORAGE_BASE + ruta, { signal: AbortSignal.timeout(8_000) });
      if (!r.ok) throw new Error(`imagen ${ruta}: ${r.status}`);
      return {
        rotulo,
        mime: r.headers.get("content-type") ?? "image/webp",
        base64: Buffer.from(await r.arrayBuffer()).toString("base64"),
      };
    }));
  } catch (e) {
    console.error("no se pudieron adjuntar las imágenes", e);
    return [];
  }
}

function contexto(q: Pregunta, grupo: Grupo | null, nImgs: number, vistas: boolean): string {
  const opciones = q.options
    .map((o) => `${o.key}. ${o.text_md || (o.image ? "(la opción es una imagen)" : "(sin texto)")}`)
    .join("\n");
  // En Lectura Crítica y Sociales la pregunta cuelga de un texto base: sin él, el tutor no tiene
  // de qué hablar y se lo inventa. Va antes del enunciado, como lo ve ella.
  const base = grupo?.prompt_md ? `\n\nTexto base de la pregunta:\n${grupo.prompt_md}` : "";
  const figuras = vistas
    ? `\n\nVan adjuntas las ${nImgs} imagen(es) de la pregunta, cada una con su rótulo. Son las mismas que
ve ella.`
    : nImgs
    ? `\n\nAVISO: esta pregunta se apoya en ${nImgs} imagen(es) (gráfica, caricatura, infografía o
esquema) que tú NO puedes ver y cuyo contenido NO está en el texto de arriba. No describas lo que
aparece en ellas ni supongas qué dicen: sería inventado. Di que no puedes verlas, explica lo que sí
se deduzca del texto y de las opciones, y apóyate en el razonamiento, no en el contenido gráfico.`
    : "";
  const doble = clavesValidas(q.clave).length > 1
    ? " (la tabla de claves de este banco imprime esas dos letras; no digas que una es mejor que la otra)"
    : "";
  return `Prueba: ${PRUEBA[q.prueba] ?? q.prueba}\nFuente: ${q.attribution}${base}\n\nEnunciado:\n${q.stem_md}\n\nOpciones:\n${opciones}\n\nRespuesta correcta: ${formatearClave(q.clave)}${doble}${figuras}`;
}

export async function POST(req: Request) {
  const perfil = await perfilActual();
  if (!perfil) return NextResponse.json({ error: "sin perfil" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as {
    question_id?: string; selected?: string; mensaje?: string; historial?: unknown;
  };
  const { question_id, selected } = body;
  if (!question_id || !UUID.test(question_id)) {
    return NextResponse.json({ error: "pregunta inválida" }, { status: 400 });
  }
  const mensaje = (body.mensaje ?? "").trim().slice(0, MAX_MENSAJE);

  // Solo `questions_live`: el tutor nunca habla de una pregunta sin clave verificada ni revisión.
  const [q] = await rest<Pregunta[]>(
    `questions_live?select=id,prueba,stem_md,clave,attribution,group_id,options,figure_paths,original_crop,explanation_md,explanation_status,taxonomy_ids&id=eq.${question_id}`,
  );
  if (!q) return NextResponse.json({ error: "pregunta no disponible" }, { status: 404 });

  // La explicación general se guarda la primera vez: la siguiente es instantánea y no gasta cuota. Si
  // es de cuando el tutor no veía imágenes o habla de quién la marcó, se vuelve a pedir.
  if (!mensaje && q.explanation_md && !confiesaNoVer(q.explanation_md) && !hablaDeQuienMarco(q.explanation_md)) {
    return NextResponse.json({ texto: q.explanation_md, cacheada: true });
  }

  // El texto base (y sus imágenes) viven en el estímulo compartido, no en la pregunta.
  const [grupo, apoyo] = await Promise.all([
    q.group_id
      ? rest<Grupo[]>(`question_groups?select=prompt_md,figure_paths&id=eq.${q.group_id}`).then((g) => g[0])
      : Promise.resolve(undefined),
    // Para la explicación inicial, la competencia se busca por su id (exacto y gratis). Para una
    // duda escrita a mano no hay id, así que ahí sí se busca por similitud (docs/04 §Flujo).
    mensaje ? buscar(mensaje, q.prueba) : porTaxonomia(q.taxonomy_ids ?? [], q.prueba),
  ]);
  const material = comoContexto(apoyo);

  const falló = selected && /^[A-H]$/.test(selected) && !esOpcionCorrecta(q.clave, selected)
    ? `\n\nElla marcó la ${selected}, que no es la correcta. Explica también qué razonamiento lleva a esa opción y dónde se tuerce.`
    : "";
  // La explicación inicial sale de la base (la que se guardó), no del cliente; los últimos turnos sí
  // los manda el cliente, validados y recortados en `acotarHistorial`.
  const conversacion = mensaje ? comoTranscripcion(q.explanation_md, acotarHistorial(body.historial)) : "";
  const imagenes = imagenesDe({ grupo: grupo ?? null, figure_paths: q.figure_paths, options: q.options, original_crop: q.original_crop });
  const peticion = (vistas: boolean) => {
    const base = contexto(q, grupo ?? null, imagenes.length, vistas);
    return mensaje
      ? `${base}${falló}${material}${conversacion}\n\nElla pregunta ahora: «${mensaje}»\n\nRespóndele.`
      : `${base}${material}\n\nExplícale por qué la respuesta correcta es la ${formatearClave(q.clave)}. Explica en una línea cada opción incorrecta: qué error de razonamiento lleva a ella. No supongas cuál marcó nadie.`;
  };

  // Tope diario por perfil: solo cuenta lo que gasta cuota (la explicación guardada ya salió arriba).
  // ponytail: una llamada que luego falla también cuenta; devolverla solo vale la pena si pasa a menudo.
  const tope = topeDiario(process.env.TUTOR_TOPE_DIARIO);
  const usados = await rpc<number | null>("tutor_consumir", {
    p_profile: perfil.id, p_dia: diaColombia(new Date()), p_tope: tope,
  });
  if (usados === null) {
    return NextResponse.json({ error: avisoCupo(tope), cupo: true }, { status: 429 });
  }

  const adjuntas = imagenes.length ? await descargar(imagenes) : [];
  const conVista = adjuntas.length ? await responderConImagenes(SISTEMA, peticion(true), adjuntas) : null;
  // Último recurso: sin ver las imágenes, pero diciéndolo.
  const crudo = conVista ?? (await responder(SISTEMA, peticion(false)));
  const texto = crudo && normalizarFormulas(crudo);
  if (!texto) {
    return NextResponse.json(
      { error: "El tutor no está disponible ahora mismo. Inténtalo de nuevo en un momento." },
      { status: 503 },
    );
  }

  // Una explicación escrita sin ver las imágenes no se guarda: la próxima vez se intenta de nuevo.
  // Tampoco si contiene sesgo sobre quién marcó una opción.
  if (!mensaje && (conVista || !imagenes.length) && !confiesaNoVer(texto) && !hablaDeQuienMarco(texto)) {
    // Queda como borrador: el tutor no es fuente revisada, y así se puede auditar después.
    try {
      await restWrite("questions", [{ explanation_md: texto, explanation_status: "draft" }], {
        metodo: "PATCH",
        filtro: `id=eq.${question_id}`,
      });
    } catch (e) {
      console.error("no se pudo guardar la explicación", e);
    }
  }

  return NextResponse.json({ texto, cacheada: false });
}
