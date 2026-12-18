import assert from "node:assert/strict";
import test from "node:test";
import type { RestWriteFn } from "./cierre.ts";
import { MAX_BYTES_SYNC, procesarSync, validarCuerpoSync, type DepsSync } from "./syncServidor.ts";
import { NUNCA } from "./srs.ts";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const S1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const S2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const Q1 = "10000000-0000-4000-8000-000000000001";
const Q2 = "20000000-0000-4000-8000-000000000002";
const Q3 = "30000000-0000-4000-8000-000000000003";
const Q_SELLADA = "90000000-0000-4000-8000-000000000009";

const opId = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;

function crearMemoriaSync(ahoraIso = "2026-11-25T12:00:00.000Z") {
  const sesiones = new Map<
    string,
    {
      id: string;
      profile_id: string;
      mode: string;
      filters: unknown;
      question_ids: string[];
      time_limit_s: number | null;
      started_at: string;
      finished_at: string | null;
      score: number | null;
    }
  >();
  const respuestas: {
    session_id: string;
    question_id: string;
    selected: string;
    is_correct: boolean;
    seconds_taken: number | null;
    answered_at: string;
  }[] = [];
  const repaso = new Map<string, { profile_id: string; question_id: string; box: number; due_at: string }>();
  const vivas = new Map<string, { id: string; clave: string; sealed: boolean }>([
    [Q1, { id: Q1, clave: "B", sealed: false }],
    [Q2, { id: Q2, clave: "A", sealed: false }],
    [Q3, { id: Q3, clave: "C", sealed: false }],
    [Q_SELLADA, { id: Q_SELLADA, clave: "D", sealed: true }],
  ]);

  let falloEnTabla: string | null = null;
  const parseEq = (q: string, campo: string) => {
    const m = q.match(new RegExp(`[?&]${campo}=eq\\.([^&]+)`));
    return m ? decodeURIComponent(m[1]) : null;
  };

  const deps: DepsSync = {
    ahora: () => new Date(ahoraIso),
    async rest<T>(path: string): Promise<T> {
      if (path.startsWith("sessions?")) {
        const sid = parseEq(path, "id");
        const pid = parseEq(path, "profile_id");
        if (sid) {
          const s = sesiones.get(sid);
          return (s && (!pid || s.profile_id === pid) ? [s] : []) as T;
        }
        if (pid) {
          return [...sesiones.values()]
            .filter((s) => s.profile_id === pid && (!path.includes("finished_at=not.is.null") || s.finished_at !== null))
            .map((s) => ({
              ...s,
              answers: respuestas
                .filter((r) => r.session_id === s.id)
                .map((r) => ({ question_id: r.question_id, is_correct: r.is_correct })),
            })) as T;
        }
      }
      if (path.startsWith("answers?")) {
        const sid = parseEq(path, "session_id");
        const qid = parseEq(path, "question_id");
        return respuestas.filter((r) => r.session_id === sid && (!qid || r.question_id === qid)) as T;
      }
      if (path.startsWith("review_queue?")) {
        const pid = parseEq(path, "profile_id");
        return [...repaso.values()].filter((r) => r.profile_id === pid) as T;
      }
      if (path.startsWith("questions_live?")) {
        const soloNoSelladas = path.includes("sealed=eq.false");
        const idEq = parseEq(path, "id");
        if (idEq) {
          const q = vivas.get(idEq);
          return (q && (!soloNoSelladas || !q.sealed) ? [q] : []) as T;
        }
        const m = path.match(/id=in\.\(([^)]*)\)/);
        const ids = m ? m[1].split(",").filter(Boolean) : [];
        return ids.flatMap((id) => {
          const q = vivas.get(id);
          return q && (!soloNoSelladas || !q.sealed) ? [q] : [];
        }) as T;
      }
      return [] as T;
    },
    async restWrite<T>(tabla: string, filas: unknown[], opts: Parameters<RestWriteFn>[2] = {}): Promise<T> {
      if (falloEnTabla === tabla) {
        falloEnTabla = null;
        throw new Error("Error 503 simulado");
      }
      const metodo = opts.metodo ?? "POST";
      if (tabla === "sessions" && metodo === "POST") {
        const creadas = [];
        for (const f of filas as {
          id: string;
          profile_id: string;
          mode: string;
          filters: unknown;
          question_ids: string[];
          time_limit_s: number | null;
          started_at: string;
        }[]) {
          if (opts.resolucion === "ignore-duplicates" && sesiones.has(f.id)) continue;
          const row = { ...f, finished_at: null, score: null };
          sesiones.set(f.id, row);
          creadas.push(row);
        }
        return creadas as T;
      }
      if (tabla === "sessions" && metodo === "PATCH") {
        const sid = parseEq(`?${opts.filtro ?? ""}`, "id");
        const s = sid ? sesiones.get(sid) : undefined;
        if (s && filas[0]) Object.assign(s, filas[0]);
        return (s ? [s] : []) as T;
      }
      if (tabla === "answers" && metodo === "POST") {
        const creadas = [];
        for (const f of filas as (typeof respuestas)[number][]) {
          const idx = respuestas.findIndex((r) => r.session_id === f.session_id && r.question_id === f.question_id);
          if (idx >= 0) {
            if (opts.resolucion === "ignore-duplicates") continue;
            respuestas[idx] = { ...f };
          } else {
            respuestas.push({ ...f });
          }
          creadas.push({ ...f });
        }
        return creadas as T;
      }
      if (tabla === "review_queue" && metodo === "POST") {
        for (const f of filas as { profile_id: string; question_id: string; box: number; due_at: string }[]) {
          repaso.set(`${f.profile_id}:${f.question_id}`, { ...f });
        }
        return filas as T;
      }
      if (tabla === "review_queue" && metodo === "PATCH") {
        const pid = parseEq(`?${opts.filtro ?? ""}`, "profile_id");
        const due = parseEq(`?${opts.filtro ?? ""}`, "due_at");
        for (const r of repaso.values()) {
          if (r.profile_id === pid && (!due || r.due_at === due)) Object.assign(r, filas[0]);
        }
        return filas as T;
      }
      return filas as T;
    },
  };

  return {
    deps,
    sesiones,
    respuestas,
    repaso,
    vivas,
    forzarFallo(tabla: string) {
      falloEnTabla = tabla;
    },
  };
}

test("validarCuerpoSync rechaza 51 operaciones con 413 y valida campos", () => {
  const ops51 = Array.from({ length: 51 }, (_, k) => ({ op_id: opId(k + 1), tipo: "marca", datos: {} }));
  const r51 = validarCuerpoSync({ v: 1, enviada_el: "2026-11-25T12:00:00Z", ops: ops51 });
  assert.equal(r51.ok, false);
  if (!r51.ok) assert.equal(r51.status, 413);
  assert.equal(MAX_BYTES_SYNC, 200 * 1024);

  const rBad = validarCuerpoSync({ v: 2, enviada_el: "2026-11-25T12:00:00Z", ops: [] });
  assert.equal(rBad.ok, false);
  if (!rBad.ok) assert.equal(rBad.status, 400);
});

test("procesarSync: ignora is_correct falso, gana primera respuesta en práctica y lote repetido 3 veces no duplica", async () => {
  const mem = crearMemoriaSync();
  const body = validarCuerpoSync({
    v: 1,
    enviada_el: "2026-11-25T12:00:00.000Z",
    ops: [
      {
        op_id: opId(1),
        tipo: "sesion",
        datos: { id: S1, modo: "practica", filtros: { prueba: "matematicas", eje: null, modo: "libre" }, question_ids: [Q1, Q2], creada_el: "2026-11-25T11:55:00.000Z" },
      },
      {
        op_id: opId(2),
        tipo: "respuesta",
        // Envía B (correcta para Q1) con is_correct: false manipulado -> servidor debe poner true.
        datos: { sesion_id: S1, question_id: Q1, selected: "B", is_correct: false, segundos: 7, respondida_el: "2026-11-25T11:56:00.000Z" },
      },
      {
        op_id: opId(3),
        tipo: "respuesta",
        // Intento de cambiar Q1 en práctica -> gana la primera ("B", true).
        datos: { sesion_id: S1, question_id: Q1, selected: "C", is_correct: true, segundos: 9, respondida_el: "2026-11-25T11:57:00.000Z" },
      },
    ],
  });
  assert.equal(body.ok, true);
  if (!body.ok) return;

  const r1 = await procesarSync(mem.deps, P1, body);
  const r2 = await procesarSync(mem.deps, P1, body);
  const r3 = await procesarSync(mem.deps, P1, body);

  assert.deepEqual(r1.resultados.map((x) => x.estado), ["ok", "ok", "ok"]);
  assert.deepEqual(r2.resultados.map((x) => x.estado), ["ok", "ok", "ok"]);
  assert.deepEqual(r3.resultados.map((x) => x.estado), ["ok", "ok", "ok"]);
  assert.equal(mem.respuestas.length, 1);
  assert.equal(mem.respuestas[0].selected, "B");
  assert.equal(mem.respuestas[0].is_correct, true);
  assert.equal(r1.correcciones?.[opId(2)].correcta, true);
  assert.equal(r1.correcciones?.[opId(3)].selected, "B");
});

test("procesarSync: exige sesión abierta, rechaza sesión ajena y pregunta retirada, y acota reloj desfasado", async () => {
  const mem = crearMemoriaSync("2026-11-25T12:00:00.000Z");
  // Sesión S2 pertenece a otro perfil (P2).
  mem.sesiones.set(S2, {
    id: S2,
    profile_id: P2,
    mode: "practica",
    filters: {},
    question_ids: [Q1],
    time_limit_s: null,
    started_at: "2026-11-25T10:00:00.000Z",
    finished_at: null,
    score: null,
  });

  // Reloj del teléfono adelantado +2 días respecto al servidor.
  const body = validarCuerpoSync({
    v: 1,
    enviada_el: "2026-11-27T12:00:00.000Z",
    ops: [
      {
        op_id: opId(1),
        tipo: "sesion",
        datos: { id: S1, modo: "practica", filtros: {}, question_ids: [Q1, Q2], creada_el: "2026-11-27T11:50:00.000Z" },
      },
      {
        op_id: opId(2),
        tipo: "respuesta",
        // respondida_el = 2026-11-27T11:55 -> corregida por desfase (-2d) = 2026-11-25T11:55.
        datos: { sesion_id: S1, question_id: Q1, selected: "B", segundos: 5, respondida_el: "2026-11-27T11:55:00.000Z" },
      },
      {
        op_id: opId(3),
        tipo: "respuesta",
        // 200 días atrás -> acotada a hace 90 días.
        datos: { sesion_id: S1, question_id: Q2, selected: "A", segundos: 5, respondida_el: "2026-05-01T12:00:00.000Z" },
      },
      {
        op_id: opId(4),
        tipo: "cierre",
        datos: { sesion_id: S1, terminada_el: "2026-11-27T11:59:00.000Z" },
      },
      {
        op_id: opId(5),
        tipo: "respuesta",
        // Sesión ya cerrada -> rechazada con motivo cerrada.
        datos: { sesion_id: S1, question_id: Q1, selected: "A", segundos: 5, respondida_el: "2026-11-27T12:00:00.000Z" },
      },
      {
        op_id: opId(6),
        tipo: "respuesta",
        // Sesión de otro perfil -> ajena.
        datos: { sesion_id: S2, question_id: Q1, selected: "B", segundos: 5, respondida_el: "2026-11-27T12:00:00.000Z" },
      },
    ],
  });
  assert.equal(body.ok, true);
  if (!body.ok) return;

  const r = await procesarSync(mem.deps, P1, body);
  assert.deepEqual(r.resultados, [
    { op_id: opId(1), estado: "ok" },
    { op_id: opId(2), estado: "ok" },
    { op_id: opId(3), estado: "ok" },
    { op_id: opId(4), estado: "ok" },
    { op_id: opId(5), estado: "rechazada", motivo: "cerrada" },
    { op_id: opId(6), estado: "rechazada", motivo: "ajena" },
  ]);
  assert.equal(mem.respuestas[0].answered_at, "2026-11-25T11:55:00.000Z");
  const minEsperado = new Date(Date.parse("2026-11-25T12:00:00.000Z") - 90 * 86_400_000).toISOString();
  assert.equal(mem.respuestas[1].answered_at, minEsperado);
  assert.equal(r.cierres[S1].score, 2);

  // Pregunta retirada entre descarga y envío.
  mem.vivas.delete(Q3);
  const bodyRet = validarCuerpoSync({
    v: 1,
    enviada_el: "2026-11-25T12:05:00.000Z",
    ops: [
      {
        op_id: opId(10),
        tipo: "sesion",
        datos: { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", modo: "practica", filtros: {}, question_ids: [Q1, Q3], creada_el: "2026-11-25T12:01:00.000Z" },
      },
      {
        op_id: opId(11),
        tipo: "respuesta",
        datos: { sesion_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", question_id: Q3, selected: "C", segundos: 4, respondida_el: "2026-11-25T12:02:00.000Z" },
      },
    ],
  });
  assert.equal(bodyRet.ok, true);
  if (!bodyRet.ok) return;
  const rRet = await procesarSync(mem.deps, P1, bodyRet);
  assert.deepEqual(rRet.resultados, [
    { op_id: opId(10), estado: "ok" },
    { op_id: opId(11), estado: "rechazada", motivo: "retirada" },
  ]);
});

test("procesarSync: fallo a mitad deja continuar las demás salvo dependientes y simulacro abierto nunca filtra clave", async () => {
  const mem = crearMemoriaSync();
  mem.forzarFallo("answers");
  const body = validarCuerpoSync({
    v: 1,
    enviada_el: "2026-11-25T12:00:00.000Z",
    ops: [
      {
        op_id: opId(1),
        tipo: "sesion",
        datos: { id: S1, modo: "simulacro", filtros: {}, question_ids: [Q1], creada_el: "2026-11-25T11:50:00.000Z" },
      },
      {
        op_id: opId(2),
        tipo: "respuesta",
        // Falla answers -> reintentar.
        datos: { sesion_id: S1, question_id: Q1, selected: "A", segundos: 5, respondida_el: "2026-11-25T11:51:00.000Z" },
      },
      {
        op_id: opId(3),
        tipo: "cierre",
        // Depende de S1 cuya respuesta quedó en reintentar -> también reintentar.
        datos: { sesion_id: S1, terminada_el: "2026-11-25T11:52:00.000Z" },
      },
      {
        op_id: opId(4),
        tipo: "marca",
        // Independiente -> debe continuar y tener éxito.
        datos: { question_id: Q2, marca: "quitar", hecha_el: "2026-11-25T11:53:00.000Z" },
      },
    ],
  });
  assert.equal(body.ok, true);
  if (!body.ok) return;

  const res = await procesarSync(mem.deps, P1, body);
  assert.deepEqual(res.resultados, [
    { op_id: opId(1), estado: "ok" },
    { op_id: opId(2), estado: "reintentar" },
    { op_id: opId(3), estado: "reintentar" },
    { op_id: opId(4), estado: "ok" },
  ]);
  assert.equal(res.correcciones, undefined);
  assert.equal(mem.repaso.get(`${P1}:${Q2}`)?.due_at, NUNCA);

  // Al reintentar respuesta + cierre de simulacro, ya cierra y permite cambiar respuesta antes de cerrar.
  const body2 = validarCuerpoSync({
    v: 1,
    enviada_el: "2026-11-25T12:01:00.000Z",
    ops: [
      { op_id: opId(2), tipo: "respuesta", datos: { sesion_id: S1, question_id: Q1, selected: "B", segundos: 8, respondida_el: "2026-11-25T11:51:00.000Z" } },
      { op_id: opId(3), tipo: "cierre", datos: { sesion_id: S1, terminada_el: "2026-11-25T11:52:00.000Z" } },
    ],
  });
  assert.equal(body2.ok, true);
  if (!body2.ok) return;
  const res2 = await procesarSync(mem.deps, P1, body2);
  assert.deepEqual(res2.resultados, [
    { op_id: opId(2), estado: "ok" },
    { op_id: opId(3), estado: "ok" },
  ]);
  assert.equal(res2.cierres[S1].score, 1);
  assert.equal(res2.correcciones, undefined);
});

test("procesarSync: cambio valida respondidas y marca incluir deshace quitadas", async () => {
  const mem = crearMemoriaSync();
  const body = validarCuerpoSync({
    v: 1,
    enviada_el: "2026-11-25T12:00:00.000Z",
    ops: [
      { op_id: opId(1), tipo: "sesion", datos: { id: S1, modo: "practica", filtros: {}, question_ids: [Q1, Q2], creada_el: "2026-11-25T11:50:00.000Z" } },
      { op_id: opId(2), tipo: "respuesta", datos: { sesion_id: S1, question_id: Q1, selected: "B", segundos: 5, respondida_el: "2026-11-25T11:51:00.000Z" } },
      // Intentar sacar Q1 ya respondida -> invalida.
      { op_id: opId(3), tipo: "cambio", datos: { sesion_id: S1, question_ids: [Q2, Q3] } },
      // Cambiar Q2 (sin responder) por Q3 -> ok.
      { op_id: opId(4), tipo: "cambio", datos: { sesion_id: S1, question_ids: [Q1, Q3] } },
      { op_id: opId(5), tipo: "marca", datos: { question_id: Q2, marca: "quitar", hecha_el: "2026-11-25T11:52:00.000Z" } },
      { op_id: opId(6), tipo: "marca", datos: { question_id: null, marca: "incluir", hecha_el: "2026-11-25T11:53:00.000Z" } },
    ],
  });
  assert.equal(body.ok, true);
  if (!body.ok) return;

  const r = await procesarSync(mem.deps, P1, body);
  assert.deepEqual(r.resultados, [
    { op_id: opId(1), estado: "ok" },
    { op_id: opId(2), estado: "ok" },
    { op_id: opId(3), estado: "rechazada", motivo: "invalida" },
    { op_id: opId(4), estado: "ok" },
    { op_id: opId(5), estado: "ok" },
    { op_id: opId(6), estado: "ok" },
  ]);
  assert.deepEqual(mem.sesiones.get(S1)?.question_ids, [Q1, Q3]);
  assert.equal(mem.repaso.get(`${P1}:${Q2}`)?.box, 5);
  assert.notEqual(mem.repaso.get(`${P1}:${Q2}`)?.due_at, NUNCA);
});
