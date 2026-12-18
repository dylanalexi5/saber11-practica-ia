import { strict as assert } from "node:assert";
import { test } from "node:test";
import { claveDelIcfes, clavesValidas, esOpcionCorrecta, formatearClave } from "./clave.ts";

test("solo la clave de los cuadernillos se presenta como oficial del ICFES", () => {
  assert.ok(claveDelIcfes("ICFES, Saber 11 2026, cuadernillo de preguntas de Matemáticas, pregunta 3"));
  assert.ok(!claveDelIcfes("Banco de preguntas de Matemáticas (procedencia sin confirmar), página 99, pregunta 2"));
  assert.ok(!claveDelIcfes("ICFES, banco de preguntas de Matemáticas, página 87, pregunta 1")); // antes de resembrar
});

test("clavesValidas extrae letras individuales y múltiples", () => {
  assert.deepEqual(clavesValidas("A"), ["A"]);
  assert.deepEqual(clavesValidas("A, B"), ["A", "B"]);
  assert.deepEqual(clavesValidas("A,C"), ["A", "C"]);
  assert.deepEqual(clavesValidas("B - C"), ["B", "C"]);
  assert.deepEqual(clavesValidas("D, A"), ["D", "A"]);
  assert.deepEqual(clavesValidas(""), []);
  assert.deepEqual(clavesValidas(null), []);
});

test("esOpcionCorrecta evalúa respuestas frente a clave simple o múltiple", () => {
  // Clave única
  assert.equal(esOpcionCorrecta("C", "C"), true);
  assert.equal(esOpcionCorrecta("C", "A"), false);

  // Clave doble (ej: Banco de Matemáticas 1 -> A, B)
  assert.equal(esOpcionCorrecta("A, B", "A"), true);
  assert.equal(esOpcionCorrecta("A, B", "B"), true);
  assert.equal(esOpcionCorrecta("A, B", "C"), false);
  assert.equal(esOpcionCorrecta("B - C", "B"), true);
  assert.equal(esOpcionCorrecta("B - C", "C"), true);
  assert.equal(esOpcionCorrecta("B - C", "D"), false);
});

test("formatearClave entrega texto legible para la estudiante", () => {
  assert.equal(formatearClave("A"), "A");
  assert.equal(formatearClave("A, B"), "A o B");
  assert.equal(formatearClave("B - C"), "B o C");
  assert.equal(formatearClave(""), "—");
});
