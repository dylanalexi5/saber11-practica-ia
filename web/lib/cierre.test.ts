import assert from "node:assert/strict";
import test from "node:test";
import { cerrarSesion, type DepsCierre, type RestWriteFn } from "./cierre.ts";
import { DIAS_POR_CAJA } from "./srs.ts";

type FakeDb = {
  sesiones: Map<
    string,
    {
      id: string;
      profile_id: string;
      mode: string;
      question_ids: string[];
      finished_at: string | null;
      score: number | null;
    }
  >;
  respuestas: { session_id: string; question_id: string; selected: string; is_correct: boolean }[];
  repaso: Map<string, { profile_id: string; question_id: string; box: number; due_at: string }>;
  claves: Map<string, string>;
  escrituras: { tabla: string; metodo: string; filas: unknown[] }[];
};

function crearFakeDeps(db: FakeDb): DepsCierre {
  const parseEq = (path: string, campo: string) => {
    const m = path.match(new RegExp(`[?&]${campo}=eq\\.([^&]+)`));
    return m ? decodeURIComponent(m[1]) : null;
  };
  return {
    async rest<T>(path: string): Promise<T> {
      if (path.startsWith("sessions?")) {
        const sid = parseEq(path, "id");
        const pid = parseEq(path, "profile_id");
        if (sid) {
          const s = db.sesiones.get(sid);
          return (s && (!pid || s.profile_id === pid) ? [s] : []) as T;
        }
        if (pid) {
          const lista = [...db.sesiones.values()]
            .filter((s) => s.profile_id === pid && (!path.includes("finished_at=not.is.null") || s.finished_at !== null))
            .map((s) => ({
              ...s,
              answers: db.respuestas
                .filter((r) => r.session_id === s.id)
                .map((r) => ({ question_id: r.question_id, is_correct: r.is_correct })),
            }));
          return lista as T;
        }
        return [] as T;
      }
      if (path.startsWith("answers?")) {
        const sid = parseEq(path, "session_id");
        return db.respuestas.filter((r) => r.session_id === sid) as T;
      }
      if (path.startsWith("review_queue?")) {
        const pid = parseEq(path, "profile_id");
        return [...db.repaso.values()].filter((r) => r.profile_id === pid) as T;
      }
      if (path.startsWith("questions_live?")) {
        const m = path.match(/id=in\.\(([^)]*)\)/);
        const ids = m ? m[1].split(",").filter(Boolean) : [];
        return ids.flatMap((id) => (db.claves.has(id) ? [{ id, clave: db.claves.get(id)! }] : [])) as T;
      }
      return [] as T;
    },
    async restWrite<T>(tabla: string, filas: unknown[], opciones: Parameters<RestWriteFn>[2] = {}): Promise<T> {
      const metodo = opciones.metodo ?? "POST";
      db.escrituras.push({ tabla, metodo, filas });
      if (tabla === "review_queue" && metodo === "POST") {
        for (const f of filas as { profile_id: string; question_id: string; box: number; due_at: string }[]) {
          db.repaso.set(`${f.profile_id}:${f.question_id}`, { ...f });
        }
        return filas as T;
      }
      if (tabla === "sessions" && metodo === "PATCH") {
        const sid = parseEq(`?${opciones.filtro ?? ""}`, "id");
        const s = sid ? db.sesiones.get(sid) : undefined;
        if (s && filas[0]) Object.assign(s, filas[0]);
        return (s ? [s] : []) as T;
      }
      return filas as T;
    },
  };
}

test("cerrarSesion en práctica califica solo respondidas, actualiza repaso y es idempotente", async () => {
  const db: FakeDb = {
    sesiones: new Map([
      [
        "s1",
        {
          id: "s1",
          profile_id: "p1",
          mode: "practica",
          question_ids: ["q1", "q2", "q3"],
          finished_at: null,
          score: null,
        },
      ],
    ]),
    respuestas: [
      { session_id: "s1", question_id: "q1", selected: "B", is_correct: true },
      { session_id: "s1", question_id: "q2", selected: "A", is_correct: false },
    ],
    repaso: new Map([["p1:q1", { profile_id: "p1", question_id: "q1", box: 2, due_at: "2026-11-20T00:00:00Z" }]]),
    claves: new Map([
      ["q1", "B"],
      ["q2", "C"],
      ["q3", "D"],
    ]),
    escrituras: [],
  };
  const deps = crearFakeDeps(db);

  const r1 = await cerrarSesion(deps, "p1", "s1");
  assert.equal(r1.estado, "ok");
  if (r1.estado !== "ok") return;
  assert.equal(r1.cierre.score, 1);
  assert.equal(r1.cierre.total, 2);
  assert.equal(r1.cierre.porcentaje, 50);
  assert.equal(r1.cierre.sin_responder, 0);
  assert.deepEqual(r1.cierre.detalle, [
    { question_id: "q1", selected: "B", correcta: "B", acerto: true },
    { question_id: "q2", selected: "A", correcta: "C", acerto: false },
  ]);
  assert.equal(db.repaso.get("p1:q1")?.box, 3);
  assert.equal(db.repaso.get("p1:q2")?.box, 1);
  assert.equal(db.repaso.has("p1:q3"), false);
  assert.equal(db.escrituras.length, 2);

  // Repetir el cierre es idempotente: no vuelve a escribir en review_queue ni sessions.
  const r2 = await cerrarSesion(deps, "p1", "s1");
  assert.deepEqual(r2, r1);
  assert.equal(db.escrituras.length, 2);
});

test("cerrarSesion en simulacro califica todas las preguntas y solo programa repaso de las respondidas", async () => {
  const db: FakeDb = {
    sesiones: new Map([
      [
        "sim1",
        {
          id: "sim1",
          profile_id: "p1",
          mode: "simulacro",
          question_ids: ["q1", "q2"],
          finished_at: null,
          score: null,
        },
      ],
    ]),
    respuestas: [{ session_id: "sim1", question_id: "q1", selected: "A", is_correct: true }],
    repaso: new Map(),
    claves: new Map([
      ["q1", "A"],
      ["q2", "D"],
    ]),
    escrituras: [],
  };
  const deps = crearFakeDeps(db);

  const r = await cerrarSesion(deps, "p1", "sim1", { terminadaEl: "2026-11-25T15:00:00.000Z" });
  assert.equal(r.estado, "ok");
  if (r.estado !== "ok") return;
  assert.equal(r.cierre.score, 1);
  assert.equal(r.cierre.total, 2);
  assert.equal(r.cierre.sin_responder, 1);
  assert.deepEqual(r.cierre.detalle, [
    { question_id: "q1", selected: "A", correcta: "A", acerto: true },
    { question_id: "q2", selected: null, correcta: "D", acerto: false },
  ]);
  assert.equal(db.repaso.has("p1:q1"), true);
  assert.equal(db.repaso.has("p1:q2"), false);
});

test("cerrarSesion detecta sesión inexistente o ajena y recalcula repaso por orden de terminada_el", async () => {
  const db: FakeDb = {
    sesiones: new Map([
      [
        "s-tarde",
        {
          id: "s-tarde",
          profile_id: "p1",
          mode: "practica",
          question_ids: ["q1"],
          finished_at: "2026-11-25T14:00:00.000Z",
          score: 1,
        },
      ],
      [
        "s-temprano",
        {
          id: "s-temprano",
          profile_id: "p1",
          mode: "practica",
          question_ids: ["q1"],
          finished_at: null,
          score: null,
        },
      ],
    ]),
    respuestas: [
      { session_id: "s-tarde", question_id: "q1", selected: "A", is_correct: true },
      { session_id: "s-temprano", question_id: "q1", selected: "B", is_correct: false },
    ],
    // s-tarde ya había cerrado primero dejando q1 en caja 2.
    repaso: new Map([["p1:q1", { profile_id: "p1", question_id: "q1", box: 2, due_at: "2026-11-28T14:00:00.000Z" }]]),
    claves: new Map([["q1", "A"]]),
    escrituras: [],
  };
  const deps = crearFakeDeps(db);

  assert.equal((await cerrarSesion(deps, "p1", "no-existe")).estado, "no_encontrada");
  assert.equal((await cerrarSesion(deps, "otro-perfil", "s-temprano")).estado, "ajena");

  // Al sincronizar s-temprano (10:00) después de s-tarde (14:00):
  // orden cronológico: s-temprano (falla -> caja 1) luego s-tarde (acierta -> caja 2 desde 14:00).
  const res = await cerrarSesion(deps, "p1", "s-temprano", {
    terminadaEl: "2026-11-25T10:00:00.000Z",
    recalcularPorOrden: true,
  });
  assert.equal(res.estado, "ok");
  const rep = db.repaso.get("p1:q1")!;
  assert.equal(rep.box, 2);
  const esperado = new Date("2026-11-25T14:00:00.000Z");
  esperado.setDate(esperado.getDate() + DIAS_POR_CAJA[1]);
  assert.equal(rep.due_at, esperado.toISOString());
});
