// Único módulo autorizado para abrir y leer el almacén `claves` de IndexedDB (CONTRATOS §1 y §4).
// En simulacro abierto se niega a corregir o leer claves.

import { enTransaccion, exigirBD, req, type ClaveAlmacenada, type NombreAlmacen } from "./bd.ts";
import type { RespuestaCalificada } from "./calificacion.ts";
import { esOpcionCorrecta } from "./clave.ts";

export type ResultadoCorreccion = {
  correcta: boolean;
  clave: string;
  explicacion: string | null;
};

type SesionMinima = {
  id: string;
  perfil_id: string;
  modo: string;
  question_ids: string[];
  estado: string;
};

type RespuestaPorCalificar = {
  question_id: string;
  selected: string;
  segundos: number | null;
};

async function leerPerfilActivo(tx: IDBTransaction): Promise<string> {
  const fila = (await req(tx.objectStore("meta").get("perfil"))) as { v?: { id?: unknown } } | undefined;
  const id = fila?.v?.id;
  if (typeof id !== "string" || !id) throw new Error("No hay perfil activo en el teléfono.");
  return id;
}

async function leerSesionDelPerfil(tx: IDBTransaction, sesionId: string, perfilId: string): Promise<SesionMinima> {
  const s = (await req(tx.objectStore("sesiones").get(sesionId))) as SesionMinima | undefined;
  if (!s) throw new Error("La sesión no existe.");
  if (s.perfil_id !== perfilId) throw new Error("La sesión pertenece a otro perfil.");
  return s;
}

/**
 * Corrige una pregunta de una sesión del perfil activo.
 * En simulacro abierto se niega siempre; si la clave fue retirada devuelve `null`.
 */
export async function corregirPregunta(
  sesionId: string,
  questionId: string,
  selected: string,
  entorno: { idb?: IDBFactory } = {},
): Promise<ResultadoCorreccion | null> {
  const db = await exigirBD(entorno.idb);
  try {
    return await enTransaccion(db, ["meta", "sesiones", "claves"], "readonly", async (tx) => {
      const perfilId = await leerPerfilActivo(tx);
      const s = await leerSesionDelPerfil(tx, sesionId, perfilId);
      if (!Array.isArray(s.question_ids) || !s.question_ids.includes(questionId)) {
        throw new Error("La pregunta no pertenece a esta sesión.");
      }
      if (s.modo === "simulacro" && s.estado !== "cerrada") {
        throw new Error("No se puede corregir un simulacro mientras la sesión esté abierta.");
      }

      const fila = (await req(tx.objectStore("claves").get(questionId))) as ClaveAlmacenada | undefined;
      if (!fila || typeof fila.clave !== "string" || !fila.clave) return null;

      return {
        correcta: esOpcionCorrecta(fila.clave, selected),
        clave: fila.clave,
        explicacion: fila.explicacion ?? null,
      };
    });
  } finally {
    db.close();
  }
}

export type CalificadorCierre = (
  sesionId: string,
  respuestas: RespuestaPorCalificar[],
) => Promise<{
  clavesPorId: Map<string, string>;
  calificadas: RespuestaCalificada[];
  sinClaveIds: Set<string>;
}>;

/**
 * Ejecuta una transacción atómica de cierre incluyendo `claves` bajo control de `corrector.ts`.
 * Exige que la sesión ya esté marcada como `cerrada` dentro de la misma transacción antes de leer claves.
 */
export async function enTransaccionCierreConClaves<T>(
  idb: IDBFactory | undefined,
  almacenes: Exclude<NombreAlmacen, "claves">[],
  fn: (tx: IDBTransaction, calificarEnCierre: CalificadorCierre) => Promise<T>,
): Promise<T> {
  const db = await exigirBD(idb);
  try {
    return await enTransaccion(db, [...almacenes, "claves"], "readwrite", async (tx) => {
      const calificarEnCierre: CalificadorCierre = async (sesionId, respuestas) => {
        const perfilId = await leerPerfilActivo(tx);
        const s = await leerSesionDelPerfil(tx, sesionId, perfilId);
        if (s.estado !== "cerrada") {
          throw new Error("No se puede corregir un simulacro o cierre mientras la sesión siga abierta.");
        }

        const idsRequeridos = new Set<string>(
          s.modo === "simulacro" ? (s.question_ids ?? []) : respuestas.map((r) => r.question_id),
        );
        const stClaves = tx.objectStore("claves");
        const clavesPorId = new Map<string, string>();
        for (const id of idsRequeridos) {
          const fila = (await req(stClaves.get(id))) as ClaveAlmacenada | undefined;
          if (fila && typeof fila.clave === "string" && fila.clave) {
            clavesPorId.set(id, fila.clave);
          }
        }

        const sinClaveIds = new Set<string>();
        const calificadas: RespuestaCalificada[] = [];
        for (const r of respuestas) {
          const clave = clavesPorId.get(r.question_id);
          if (!clave) {
            sinClaveIds.add(r.question_id);
            continue;
          }
          calificadas.push({
            question_id: r.question_id,
            selected: r.selected,
            is_correct: esOpcionCorrecta(clave, r.selected),
            seconds_taken: r.segundos,
          });
        }
        return { clavesPorId, calificadas, sinClaveIds };
      };
      return fn(tx, calificarEnCierre);
    });
  } finally {
    db.close();
  }
}
