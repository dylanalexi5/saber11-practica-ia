import test from "node:test";
import assert from "node:assert/strict";
import { calificar } from "./calificacion.ts";

test("simulacro: 40 preguntas, 5 bien, 35 en blanco -> 5/40 = 13 %", () => {
  const ids = Array.from({ length: 40 }, (_, i) => `q-${i + 1}`);
  const respuestas = Array.from({ length: 5 }, (_, i) => ({
    question_id: `q-${i + 1}`,
    selected: "A",
    is_correct: true,
  }));

  const res = calificar(ids, respuestas, "simulacro");
  assert.equal(res.score, 5);
  assert.equal(res.total, 40);
  assert.equal(res.sinResponder, 35);
  assert.equal(res.porcentaje, 13);
  assert.equal(res.detalle.length, 40);

  // Las primeras 5 son correctas
  for (let i = 0; i < 5; i++) {
    assert.equal(res.detalle[i].acerto, true);
    assert.equal(res.detalle[i].selected, "A");
  }
  // Las restantes 35 son sin responder
  for (let i = 5; i < 40; i++) {
    assert.equal(res.detalle[i].acerto, false);
    assert.equal(res.detalle[i].selected, null);
  }
});

test("practica: cuenta solo lo respondido", () => {
  const ids = Array.from({ length: 40 }, (_, i) => `q-${i + 1}`);
  const respuestas = [
    { question_id: "q-1", selected: "A", is_correct: true },
    { question_id: "q-2", selected: "B", is_correct: false },
    { question_id: "q-3", selected: "C", is_correct: true },
  ];

  const res = calificar(ids, respuestas, "practica");
  assert.equal(res.score, 2);
  assert.equal(res.total, 3);
  assert.equal(res.sinResponder, 0);
  assert.equal(res.porcentaje, 67); // 2/3 = 66.66% -> 67%
  assert.equal(res.detalle.length, 3);
});

test("simulacro: 0 respondidas da 0% sin romper", () => {
  const ids = ["q-1", "q-2"];
  const res = calificar(ids, [], "simulacro");
  assert.equal(res.score, 0);
  assert.equal(res.total, 2);
  assert.equal(res.sinResponder, 2);
  assert.equal(res.porcentaje, 0);
});
