import assert from "node:assert/strict";
import test from "node:test";
import { construirResumenEstado, modoMotor } from "./estadoDatos.ts";
import { NUNCA } from "./srs.ts";

test("modoMotor permanece en servidor por defecto y solo activa local con 1", () => {
  assert.equal(modoMotor(undefined), "servidor");
  assert.equal(modoMotor("0"), "servidor");
  assert.equal(modoMotor("true"), "servidor");
  assert.equal(modoMotor("1"), "local");
});

test("construirResumenEstado separa pendientes y quitadas y conserva la fecha más reciente por pregunta", () => {
  const ahora = new Date("2026-11-25T12:00:00Z");
  const { progreso, hechas } = construirResumenEstado(
    { id: "p1", name: "Ana" },
    [
      {
        id: "s1",
        started_at: "2026-11-20T10:00:00Z",
        finished_at: "2026-11-20T10:05:00Z",
        answers: [
          {
            is_correct: false,
            question_id: "q1",
            answered_at: "2026-11-20T10:01:00Z",
            questions: { prueba: "matematicas" },
          },
        ],
      },
      {
        id: "s2",
        started_at: "2026-11-24T10:00:00Z",
        finished_at: null,
        answers: [
          {
            is_correct: true,
            question_id: "q1",
            answered_at: "2026-11-24T10:02:00Z",
            questions: { prueba: "matematicas" },
          },
        ],
      },
    ],
    [
      { question_id: "q1", box: 1, due_at: "2026-11-25T08:00:00Z" },
      { question_id: "q2", box: 2, due_at: "2026-12-01T00:00:00Z" },
      { question_id: "q3", box: 1, due_at: NUNCA },
    ],
    ahora,
  );

  assert.equal(progreso.total, 2);
  assert.equal(progreso.aciertos, 1);
  assert.equal(progreso.pct, 50);
  assert.equal(progreso.para_repasar, 1);
  assert.equal(progreso.quitadas, 1);
  assert.equal(hechas.q1, "2026-11-24T10:02:00Z");
});
