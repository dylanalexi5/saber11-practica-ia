import "server-only";
import { MAX_RAPIDO } from "@/lib/imagenes";

/**
 * Acceso al LLM: Groq primero, Gemini de respaldo (patrón heredado del proyecto CNSC).
 *
 * Los nombres de modelo caducan, así que viven en variables de entorno y se verifican contra
 * `GET /openai/v1/models` (Groq) y `GET /v1beta/models` (Gemini) antes de darlos por vigentes.
 * Comprobado el 2026-11-21 llamando a cada uno: `gemini-flash-latest` da 404; `gemini-2.5-flash`
 * queda obsoleto el 2026-12-01; `gemini-4-hydrogen` y `gemini-3.8-flash` existen pero ese día
 * respondían "high demand" y agotaban el plazo. Por eso Gemini encadena dos modelos: el bueno
 * primero, con reintento, y el ligero (`gemini-3.5-flash-lite`, ~2 s, reemplazo oficial de
 * 2.5-flash) cuando el bueno no contesta.
 */
const TIMEOUT_MS = 20_000;
// Al primario de Gemini se le da menos margen: se le llama dos veces y luego hay un tercer modelo,
// así que con 20 s cada intento la estudiante esperaría más de un minuto por una explicación.
const TIMEOUT_REINTENTO_MS = 7_000;

async function conTiempoLimite<T>(fn: (signal: AbortSignal) => Promise<T>, ms = TIMEOUT_MS): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fn(ctrl.signal);
  } finally {
    clearTimeout(t);
  }
}

/** Imagen ya descargada, en base64, con el rótulo que la identifica ante el modelo. */
export type ImagenLLM = { rotulo: string; mime: string; base64: string };

/** Groq rechaza más de 3 imágenes por petición (comprobado el 2026-11-23). */
const MAX_IMAGENES_GROQ = MAX_RAPIDO;
const TIMEOUT_VISION_MS = 12_000; // son dos modelos de respaldo: con 20 s cada uno esperaba demasiado

async function groq(sistema: string, usuario: string, imagenes: ImagenLLM[] = []): Promise<string> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_API_KEY no configurada");
  return conTiempoLimite(async (signal) => {
    const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: imagenes.length
          ? process.env.LLM_VISION || "qwen/qwen3.8-27b"
          : process.env.LLM_PRIMARY || "openai/gpt-oss-120b",
        messages: [
          { role: "system", content: sistema },
          {
            role: "user",
            content: imagenes.length
              ? [
                  { type: "text", text: usuario },
                  ...imagenes.flatMap((i) => [
                    { type: "text", text: `${i.rotulo}:` },
                    { type: "image_url", image_url: { url: `data:${i.mime};base64,${i.base64}` } },
                  ]),
                ]
              : usuario,
          },
        ],
        temperature: 0.3, // explicar, no inventar
        max_tokens: 1200, // holgura para que no corte la explicación a media frase
      }),
      signal,
    });
    if (!r.ok) throw new Error(`Groq respondió ${r.status}`);
    const d = await r.json();
    const texto = d?.choices?.[0]?.message?.content;
    // Un modelo que razona puede dejar su borrador entre etiquetas; a la estudiante no le sirve.
    const limpio = String(texto ?? "").replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim();
    if (!limpio) throw new Error("Groq no devolvió contenido");
    return limpio;
  });
}

async function gemini(
  sistema: string, usuario: string, modelo: string, ms?: number, imagenes: ImagenLLM[] = [],
): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY no configurada");
  return conTiempoLimite(async (signal) => {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
      method: "POST",
      // La clave va en cabecera: en la URL acabaría impresa en cualquier log o mensaje de error.
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: sistema }] },
        contents: [{
          parts: [
            { text: usuario },
            ...imagenes.flatMap((i) => [
              { text: `${i.rotulo}:` },
              { inlineData: { mimeType: i.mime, data: i.base64 } },
            ]),
          ],
        }],
        // Con holgura: los modelos que razonan gastan de aquí, y con 1200 cortaban la respuesta visible.
        generationConfig: { temperature: 0.3, maxOutputTokens: 4000 },
      }),
      signal,
    });
    if (!r.ok) throw new Error(`Gemini respondió ${r.status}`);
    const d = await r.json();
    const c = d?.candidates?.[0];
    // Gemini puede partir la respuesta en varios trozos: leer solo el primero la dejaba en «En la».
    const partes = (c?.content?.parts ?? []) as { text?: string; thought?: boolean }[];
    const texto = partes.filter((x) => !x.thought).map((x) => x.text ?? "").join("").trim();
    if (!texto) throw new Error("Gemini no devolvió contenido");
    if (c?.finishReason === "MAX_TOKENS") throw new Error("Gemini cortó la respuesta");
    return texto;
  }, ms);
}

const INTENTOS_GEMINI_PRIMARIO = 2;

/**
 * Groq abre porque responde en segundos. Si falla (cuota, timeout, red), pasa a Gemini: primero el
 * modelo bueno (`LLM_FALLBACK`, hoy `gemini-4-hydrogen`), que se reintenta porque suele estar
 * saturado y el rechazo por demanda es pasajero; si tampoco contesta, el ligero (`LLM_FALLBACK_2`),
 * que es rápido y estable. `null` solo si fallan todos.
 */
export async function responder(sistema: string, usuario: string): Promise<string | null> {
  try {
    return await groq(sistema, usuario);
  } catch {
    /* sigue con Gemini */
  }

  const primario = process.env.LLM_FALLBACK || "gemini-4-hydrogen";
  const ligero = process.env.LLM_FALLBACK_2 || "gemini-3.5-flash-lite";
  for (let i = 0; i < INTENTOS_GEMINI_PRIMARIO; i++) {
    try {
      return await gemini(sistema, usuario, primario, TIMEOUT_REINTENTO_MS);
    } catch {
      /* saturado o lento: se reintenta y, si no, se baja al ligero */
    }
  }
  try {
    return await gemini(sistema, usuario, ligero);
  } catch {
    return null;
  }
}

/**
 * Como `responder`, pero con las imágenes de la pregunta. Groq con visión abre si caben (3); con más,
 * o si falla, Gemini con visión, que las admite todas; al final el ligero, más rápido pero que en la
 * prueba confundió el dibujo de una opción con el de otra.
 * `null` si ninguno pudo: quien llama decide si responde sin verlas.
 */
export async function responderConImagenes(
  sistema: string, usuario: string, imagenes: ImagenLLM[],
): Promise<string | null> {
  const vision = process.env.LLM_VISION_FALLBACK || "gemini-3.5-flash";
  const ligero = process.env.LLM_FALLBACK_2 || "gemini-3.5-flash-lite";
  const intentos = [
    ...(imagenes.length <= MAX_IMAGENES_GROQ ? [() => groq(sistema, usuario, imagenes)] : []),
    () => gemini(sistema, usuario, vision, TIMEOUT_VISION_MS, imagenes),
    () => gemini(sistema, usuario, ligero, TIMEOUT_VISION_MS, imagenes),
  ];
  for (const intento of intentos) {
    try {
      return await intento();
    } catch (e) {
      console.error("tutor con imágenes", e instanceof Error ? e.message : e);
    }
  }
  return null;
}
