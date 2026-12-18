// Cola offline de respuestas y guardado de sesión local (docs/08 Bloque D, regla 8 de web/CLAUDE.md).
// Lógica pura y probada: serialización, validación, deduplicación y almacenamiento en localStorage
// para que la estudiante nunca pierda respuestas ni su sesión activa por caídas de red.

import { olvidarMarcas } from "./marcas.ts";

export type RespuestaPendiente = {
  id: string; // question_id
  selected: string; // "A".."H"
  session_id: string | null;
  seconds: number | null;
  enqueued_at: number;
};

const UUID = /^[0-9a-f-]{36}$/;
const MAX_COLA = 200; // límite sano para no sobrecargar localStorage

export const CLAVE_STORAGE_COLA = "icfes_cola_respuestas";
export const CLAVE_STORAGE_SESION = "icfes_sesion_activa";

/**
 * Valida un objeto suelto de respuesta antes de meterlo a la cola.
 */
export function validarRespuesta(r: unknown): RespuestaPendiente | null {
  if (!r || typeof r !== "object") return null;
  const { id, selected, session_id, seconds, enqueued_at } = r as Record<string, unknown>;
  if (typeof id !== "string" || !UUID.test(id)) return null;
  if (typeof selected !== "string" || !/^[A-H]$/.test(selected)) return null;
  const sess = typeof session_id === "string" && UUID.test(session_id) ? session_id : null;
  const sec = typeof seconds === "number" && Number.isFinite(seconds) ? Math.max(0, Math.round(seconds)) : null;
  const enq = typeof enqueued_at === "number" && Number.isFinite(enqueued_at) ? Math.round(enqueued_at) : Date.now();
  return { id, selected, session_id: sess, seconds: sec, enqueued_at: enq };
}

/**
 * Agrega o actualiza una respuesta en la cola (idempotente por question_id + session_id).
 */
export function encolarRespuesta(cola: RespuestaPendiente[], raw: unknown): RespuestaPendiente[] {
  const item = validarRespuesta(raw);
  if (!item) return cola;
  // Si ya existía para la misma sesión y pregunta, se reemplaza con los datos más recientes
  const filtrada = cola.filter((r) => !(r.id === item.id && r.session_id === item.session_id));
  return [...filtrada, item].slice(-MAX_COLA);
}

/**
 * ¿Es exactamente la misma respuesta? Si cambió de opción mientras viajaba la anterior, la nueva es
 * otra: la confirmación de la vieja no puede quitarla de la cola.
 */
function mismaRespuesta(a: RespuestaPendiente, b: RespuestaPendiente): boolean {
  return a.id === b.id && a.session_id === b.session_id
    && a.selected === b.selected && a.enqueued_at === b.enqueued_at;
}

/**
 * Remueve de la cola una respuesta una vez confirmada por el servidor.
 */
export function desencolarRespuesta(
  cola: RespuestaPendiente[],
  item: RespuestaPendiente,
): RespuestaPendiente[] {
  return cola.filter((r) => !mismaRespuesta(r, item));
}

/**
 * Deserializa la cola desde localStorage con control total de errores y descartes de basura.
 */
export function deserializarCola(raw: string | null): RespuestaPendiente[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      const v = validarRespuesta(item);
      return v ? [v] : [];
    });
  } catch {
    return [];
  }
}

export function serializarCola(cola: RespuestaPendiente[]): string {
  return JSON.stringify(cola);
}

export type SesionLocal = {
  sessionId: string | null;
  modo: string; // "practica" | "simulacro" | "pendientes" | "fallos"
  questions: unknown[];
  indice: number;
  hechas: unknown[];
  restante: number | null; // segundos si es simulacro
  termina_en?: number | null; // timestamp ms cuando vence el simulacro
  guardadaEn: number;
};

const MAX_EDAD_SESION_MS = 7 * 24 * 3600_000; // una semana para seguir lo que quedó en pausa

/**
 * Deserializa y valida una sesión guardada localmente para reanudarla.
 */
export function deserializarSesion(raw: string | null, ahora: number = Date.now()): SesionLocal | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Partial<SesionLocal>;
    if (!s || typeof s !== "object") return null;
    if (!Array.isArray(s.questions) || s.questions.length === 0) return null;
    // J-4: permitir indice === s.questions.length (para llevar directo al cierre si era la última)
    if (typeof s.indice !== "number" || s.indice < 0 || s.indice > s.questions.length) return null;
    const guardadaEn = typeof s.guardadaEn === "number" ? s.guardadaEn : 0;
    if (ahora - guardadaEn > MAX_EDAD_SESION_MS) return null; // sesión caducada

    return {
      sessionId: typeof s.sessionId === "string" && UUID.test(s.sessionId) ? s.sessionId : null,
      modo: typeof s.modo === "string" ? s.modo : "practica",
      questions: s.questions,
      indice: s.indice,
      hechas: Array.isArray(s.hechas) ? s.hechas : [],
      restante: typeof s.restante === "number" && s.restante >= 0 ? Math.round(s.restante) : null,
      termina_en: typeof s.termina_en === "number" && s.termina_en > 0 ? s.termina_en : null,
      guardadaEn,
    };
  } catch {
    return null;
  }
}

export function serializarSesion(s: SesionLocal): string {
  return JSON.stringify(s);
}

// ---- Helpers de localStorage en navegador (seguros ante SSR) ----

export function guardarEnColaLocal(item: unknown): RespuestaPendiente[] {
  if (typeof window === "undefined") return [];
  const actual = deserializarCola(localStorage.getItem(CLAVE_STORAGE_COLA));
  const nueva = encolarRespuesta(actual, item);
  try {
    localStorage.setItem(CLAVE_STORAGE_COLA, serializarCola(nueva));
  } catch {}
  return nueva;
}

export function desencolarDeColaLocal(item: RespuestaPendiente): RespuestaPendiente[] {
  if (typeof window === "undefined") return [];
  const actual = deserializarCola(localStorage.getItem(CLAVE_STORAGE_COLA));
  const nueva = desencolarRespuesta(actual, item);
  try {
    localStorage.setItem(CLAVE_STORAGE_COLA, serializarCola(nueva));
  } catch {}
  return nueva;
}

export function obtenerColaLocal(): RespuestaPendiente[] {
  if (typeof window === "undefined") return [];
  return deserializarCola(localStorage.getItem(CLAVE_STORAGE_COLA));
}

export type Destino = "quitar" | "conservar" | "detener";

/**
 * Qué hacer con una respuesta de la cola según lo que dijo el servidor.
 * Función pura y exhaustivamente probada (docs/09 §H-3).
 */
export function destino(status: number, persistida: boolean | undefined): Destino {
  if (status >= 200 && status < 300) return persistida === true ? "quitar" : "detener";
  if (status === 400 || status === 404) return "quitar"; // no hay reintento que valga
  if (status === 403) return "conservar";                // de otro perfil: no estorba a las demás
  return "detener";                                      // 401, 429, 5xx: reintentar después
}

/** Envía una respuesta. Con tope de tiempo: una red colgada no puede dejar la cola esperando para siempre. */
export async function enviarRespuesta(item: RespuestaPendiente): Promise<{ status: number; data: unknown }> {
  const r = await fetch("/api/answers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(item),
    signal: AbortSignal.timeout?.(20_000), // los teléfonos viejos no lo traen: sin tope, como antes
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

let ultimaPasadaDetenida = false;

/** Recorre la cola una vez, leyéndola de nuevo en cada paso para enviar siempre la última opción marcada. */
async function unaPasada(): Promise<number> {
  const intentadas: RespuestaPendiente[] = [];
  let enviadas = 0;
  ultimaPasadaDetenida = false;
  for (;;) {
    const item = obtenerColaLocal().find((r) => !intentadas.some((x) => mismaRespuesta(x, r)));
    if (!item) return enviadas;
    intentadas.push(item);
    try {
      const { status, data } = await enviarRespuesta(item);
      const persistida = (data as { persistida?: boolean }).persistida;
      const accion = destino(status, persistida);
      if (accion === "detener") {
        ultimaPasadaDetenida = true;
        return enviadas;
      }
      if (accion === "quitar") {
        desencolarDeColaLocal(item);
        if (persistida === true) enviadas++;
      }
    } catch {
      ultimaPasadaDetenida = true;
      return enviadas; // sin red
    }
  }
}

export function colaViejaDetenida(): boolean {
  return ultimaPasadaDetenida;
}

// Una sola pasada a la vez: dos envíos en paralelo de la misma pregunta pueden llegar en desorden y
// dejar guardada la opción vieja. Quien llama durante una pasada espera la siguiente (compartida).
let activa: Promise<number> | null = null;
let proxima: Promise<number> | null = null;

function vaciarCola(): Promise<number> {
  if (!activa) {
    activa = unaPasada().finally(() => { activa = null; });
    return activa;
  }
  proxima ??= activa.catch(() => 0).then(() => {
    proxima = null;
    return vaciarCola();
  });
  return proxima;
}

export async function sincronizarColaLocal(
  sessionId?: string | null,
): Promise<{ enviadas: number; pendientes: number }> {
  if (typeof window === "undefined" || !obtenerColaLocal().length) return { enviadas: 0, pendientes: 0 };
  const enviadas = await vaciarCola();
  const restantes = obtenerColaLocal();
  const pendientes = sessionId
    ? restantes.filter((r) => r.session_id === sessionId).length
    : restantes.length;
  return { enviadas, pendientes };
}

export function guardarSesionLocal(s: SesionLocal): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(CLAVE_STORAGE_SESION, serializarSesion(s));
  } catch {}
}

/**
 * Pone en pausa la sesión guardada. En simulacro congela el reloj: sin `termina_en`, al seguir se cuenta
 * otra vez desde `restante`. El avance ya estaba guardado y no se toca.
 */
export function pausada(s: SesionLocal, restante: number | null, ahora: number = Date.now()): SesionLocal {
  const simulacro = s.modo === "simulacro" && restante !== null;
  return { ...s, ...(simulacro ? { restante, termina_en: null } : {}), guardadaEn: ahora };
}

/** ¿Es un simulacro con el reloj detenido? */
export function relojDetenido(s: SesionLocal): boolean {
  return s.modo === "simulacro" && !s.termina_en && s.restante !== null;
}

export function obtenerSesionLocal(): SesionLocal | null {
  if (typeof window === "undefined") return null;
  return deserializarSesion(localStorage.getItem(CLAVE_STORAGE_SESION));
}

/** Al empezar de cero: lo que quede en este teléfono es del perfil archivado y ya no se podría enviar. */
export function olvidarTodoLocal(): void {
  limpiarSesionLocal();
  olvidarMarcas();
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(CLAVE_STORAGE_COLA);
  } catch {}
}

export function limpiarSesionLocal(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(CLAVE_STORAGE_SESION);
  } catch {}
}
