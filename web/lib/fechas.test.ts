import test from "node:test";
import assert from "node:assert/strict";
import { CALENDARIOS, diasHasta, enReloj, enSemanas, esFecha } from "./fechas.ts";

test("cuenta días de calendario, también en cambio de año y año bisiesto", () => {
  assert.equal(diasHasta("2027-04-18", "2026-11-24"), 145);
  assert.equal(diasHasta("2027-04-18", "2027-04-18"), 0);
  assert.equal(diasHasta("2027-04-18", "2027-04-19"), -1);
  assert.equal(diasHasta("2028-03-01", "2028-02-28"), 2);
});

test("semanas legibles", () => {
  assert.equal(enSemanas(145), "20 semanas y 5 días");
  assert.equal(enSemanas(14), "2 semanas");
  assert.equal(enSemanas(15), "2 semanas y 1 día");
  assert.equal(enSemanas(13), "");
});

test("solo fechas que existen", () => {
  assert.equal(esFecha("2027-04-18"), true);
  for (const x of ["2027-02-30", "18/04/2027", "", null, undefined, 5, "2027-13-01"]) assert.equal(esFecha(x), false, String(x));
});

test("los calendarios: examen en domingo y con la misma fecha en su lista de etapas", () => {
  for (const c of CALENDARIOS) {
    assert.ok(esFecha(c.examen));
    const d = new Date(`${c.examen}T00:00:00Z`);
    assert.equal(d.getUTCDay(), 0, c.id);
    assert.match(c.etapas.find((e) => e.nombre === "Examen")!.fecha, new RegExp(`domingo ${d.getUTCDate()} de .* de ${d.getUTCFullYear()}`));
  }
});

test("reloj", () => {
  assert.equal(enReloj(750), "12:30");
  assert.equal(enReloj(9), "00:09");
});
