import { strict as assert } from "node:assert";
import { test } from "node:test";
import { diaColombia, TOPE_POR_DEFECTO, topeDiario } from "./cupo.ts";

test("el día cambia a medianoche de Colombia, no de UTC", () => {
  assert.equal(diaColombia(new Date("2027-03-02T04:59:00Z")), "2027-03-01"); // 11:59 p. m. en Bogotá
  assert.equal(diaColombia(new Date("2027-03-02T05:00:00Z")), "2027-03-02"); // medianoche en Bogotá
});

test("un tope mal escrito no deja al tutor sin límite", () => {
  assert.equal(topeDiario("50"), 50);
  for (const raro of [undefined, "", "abc", "0", "-3", "2.5"]) assert.equal(topeDiario(raro), TOPE_POR_DEFECTO);
});
