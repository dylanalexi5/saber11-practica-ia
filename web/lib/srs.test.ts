import { strict as assert } from "node:assert";
import { test } from "node:test";
import { CAJA_MAX, porcentaje, siguienteRepaso, toca } from "./srs.ts";

const AHORA = new Date("2027-03-01T10:00:00Z");

test("fallar devuelve la pregunta a la caja 1 y la repite mañana", () => {
  const r = siguienteRepaso(4, false, AHORA);
  assert.equal(r.box, 1);
  assert.equal(r.due_at.slice(0, 10), "2027-03-02");
});

test("acertar sube de caja y aleja la fecha", () => {
  assert.equal(siguienteRepaso(1, true, AHORA).box, 2);
  assert.equal(siguienteRepaso(1, true, AHORA).due_at.slice(0, 10), "2027-03-04"); // +3 días
  assert.equal(siguienteRepaso(4, true, AHORA).due_at.slice(0, 10), "2027-03-31"); // +30 días
});

test("la caja no pasa del máximo ni baja del mínimo", () => {
  assert.equal(siguienteRepaso(CAJA_MAX, true, AHORA).box, CAJA_MAX);
  assert.equal(siguienteRepaso(0, true, AHORA).box, 2);
  assert.equal(siguienteRepaso(null, false, AHORA).box, 1);
});

test("una pregunta toca cuando su fecha ya pasó", () => {
  assert.equal(toca({ box: 1, due_at: "2027-02-28T00:00:00Z" }, AHORA), true);
  assert.equal(toca({ box: 1, due_at: "2027-03-05T00:00:00Z" }, AHORA), false);
});

test("porcentaje redondea y no divide por cero", () => {
  assert.equal(porcentaje(2, 5), 40);
  assert.equal(porcentaje(1, 3), 33);
  assert.equal(porcentaje(0, 0), 0);
});
